"""The CRM's data and its rules: one shared file of fields, deals and views, plus who is looking right now.

Everything lives in ``DATA_DIR/crm.json``, read once and rewritten whole (to a temporary file, then renamed over) on
every change, under one lock, so two people saving at once never interleave. Each value of a deal is saved on its
own, so when two people change the same field the later save wins and both changes stay in the deal's history.
Who has the app open is kept in memory only: it is gone when the app restarts, and comes back with the next
heartbeat.
"""

import datetime
import hashlib
import json
import os
import secrets
import threading
import time
from pathlib import Path
from typing import Any, Final

from crm.models import (
    Activity,
    DataSource,
    NewSource,
    SourceEdit,
    Suggestion,
    SyncBatch,
    SyncItem,
    SyncResult,
    CrmField,
    Deal,
    DealEdit,
    FieldEdit,
    NewDeal,
    Source,
    NewField,
    NewView,
    Option,
    Person,
    StateResponse,
    Value,
    View,
    ViewEdit,
    Viewer,
)

DATA_DIR = Path(os.environ.get("CRM_DATA_DIR", "data/.apps/crm"))
STATE_FILE_NAME: Final[str] = "crm.json"
# A page that has not said where it is for this long has been closed.
PRESENCE_SECONDS: Final[float] = 25.0
# Changes to a field by one person within this long are one line in the history, not one per keystroke.
MERGE_SECONDS: Final[float] = 120.0
# Kept forever otherwise; a deleted deal stays restorable (and in the file) for this long.
DELETED_DAYS: Final[int] = 30


class NotFoundError(Exception):
    """A deal, field or view that is not there."""


class RefusedError(Exception):
    """A change the data's rules do not allow."""


class StoreDamagedError(Exception):
    """The saved file exists but cannot be read."""


# ---------- the first run: Notion's Sales CRM template, dated around today ----------

STAGES: Final[tuple[Option, ...]] = (
    Option(value="Lead", color="gray"),
    Option(value="Qualified", color="yellow"),
    Option(value="Proposal", color="orange"),
    Option(value="Negotiation", color="purple"),
    Option(value="Closed", color="green"),
    Option(value="Lost", color="red"),
)
SEED_FIELDS: Final[tuple[CrmField, ...]] = (
    CrmField(id="name", name="Name", type="title", builtin=True),
    CrmField(id="company", name="Company", type="text"),
    CrmField(id="stage", name="Stage", type="select", options=STAGES, builtin=True),
    CrmField(id="value", name="Value", type="money"),
    CrmField(
        id="priority",
        name="Priority",
        type="select",
        options=(Option(value="High", color="orange"), Option(value="Medium"), Option(value="Low")),
    ),
    CrmField(id="owner", name="Owner", type="person"),
    CrmField(id="last_contact", name="Last contact", type="date"),
    CrmField(id="expected_close", name="Expected close", type="date"),
    CrmField(id="email", name="Email", type="email"),
    CrmField(id="phone", name="Phone", type="phone"),
    CrmField(id="added", name="Added", type="created"),
)
SEED_VIEWS: Final[tuple[View, ...]] = (
    View.model_validate(
        {"id": "pipeline", "name": "Pipeline", "kind": "board", "hidden": ["email", "phone", "added", "expected_close"]}
    ),
    View.model_validate({"id": "all", "name": "All deals", "kind": "table", "sort": {"field": "added", "dir": -1}}),
    View.model_validate(
        {"id": "mine", "name": "My deals", "kind": "table", "filters": [{"field": "owner", "value": "@me"}], "hidden": ["owner"]}
    ),
    View.model_validate(
        {"id": "high", "name": "High priority", "kind": "table", "filters": [{"field": "priority", "value": "High"}]}
    ),
    View.model_validate(
        {
            "id": "big",
            "name": "Over $100k",
            "kind": "table",
            "filters": [{"field": "value", "op": "over", "value": 100000}],
            "sort": {"field": "value", "dir": -1},
        }
    ),
)
# name, company, stage, value, priority, owned by the owner, last contact, expected close, email, phone, added
# (days relative to today). The email addresses are made up.
SEED_DEALS: Final = (
    ("Mary Meek", "Bark", "Lead", 20000, "Low", False, -9, 54, "mary@bark.example", "415-928-2938", -30),
    ("Summer Ellis", "Boardly", "Lead", 30000, "Low", False, -6, 69, "summer@boardly.example", "218-928-2710", -21),
    ("Stan Alvarez", "Wondertrust", "Lead", 25000, "High", True, -3, 39, "stan@wondertrust.example", "402-263-8837", -12),
    ("Shri Ansari", "Mode", "Qualified", 125000, "High", True, -5, 56, "shri@mode.example", "203-998-0831", -40),
    ("Mitch Cohn", "Sales Wizard", "Proposal", 110000, "High", True, -4, 24, "mitch@saleswizard.example", "415-228-2938", -35),
    ("Kim Saunders", "Summly", "Proposal", 30000, "Medium", False, -12, 33, "kim@summly.example", "415-818-1238", -50),
    ("Mike Mendez", "Frontier Tech", "Negotiation", 30000, "Low", True, -2, 12, "mike@frontier.example", "415-273-0082", -60),
    ("Edwin Chan", "Tims", "Closed", 50000, "Medium", False, -19, -17, "edwin@tims.example", "415-928-6538", -80),
    ("Larry Kim", "Reach.io", "Closed", 250000, "High", True, -27, -23, "larry@reach.example", "774-937-2794", -90),
    ("Carrie Duke", "Future Labs", "Lost", 20000, "Medium", False, -48, -7, "carrie@futurelabs.example", "415-287-9273", -70),
)
OWNER_KEY: Final[str] = "owner"
# Who a change brought in by a connected source is recorded as.
MAGIC_KEY: Final[str] = "magic"
SEED_SOURCES: Final[tuple[DataSource, ...]] = (
    DataSource(id="gmail", kind="gmail", label="Gmail"),
    DataSource(id="google_calendar", kind="google_calendar", label="Google Calendar"),
)


def _now() -> str:
    return datetime.datetime.now(datetime.timezone.utc).isoformat(timespec="seconds")


def _new_id(prefix: str) -> str:
    return f"{prefix}-{secrets.token_hex(6)}"


def _seed(today: datetime.date) -> dict[str, Any]:
    deals = []
    for name, company, stage, value, priority, mine, contact, close, email, phone, added in SEED_DEALS:
        day = lambda offset: (today + datetime.timedelta(days=offset)).isoformat()  # noqa: E731
        created = f"{day(added)}T16:00:00+00:00"
        deals.append(
            Deal(
                id=_new_id("d"),
                values={
                    "name": name,
                    "company": company,
                    "stage": stage,
                    "value": value,
                    "priority": priority,
                    "owner": OWNER_KEY if mine else None,
                    "last_contact": day(contact),
                    "expected_close": day(close),
                    "email": email,
                    "phone": phone,
                },
                created=created,
                updated=created,
                activity=(Activity(who=OWNER_KEY, kind="created", at=created),),
                sample=True,
            )
        )
    return {
        "fields": [field.model_dump() for field in SEED_FIELDS],
        "views": [view.model_dump() for view in SEED_VIEWS],
        "deals": [deal.model_dump() for deal in deals],
    }


# ---------- the file ----------

_lock = threading.RLock()
# source id -> the external ids already taken in from it, oldest first
_seen: dict[str, list[str]] = {}
SEEN_KEPT: Final[int] = 5000
_data: dict[str, Any] | None = None
_revision = ""
# client id -> (participant key, deal, field, last heartbeat)
_presence: dict[str, tuple[str, str | None, str | None, float]] = {}


def _path() -> Path:
    return DATA_DIR / STATE_FILE_NAME


def _loaded(today: datetime.date | None = None) -> dict[str, Any]:
    global _data, _revision
    if _data is not None:
        return _data
    path = _path()
    if path.exists():
        try:
            raw = json.loads(path.read_text())
            _data = {
                "fields": [CrmField.model_validate(item) for item in raw["fields"]],
                "views": [View.model_validate(item) for item in raw["views"]],
                "deals": [Deal.model_validate(item) for item in raw["deals"]],
                # Added with Magic CRM: a file from before it gets the default sources.
                "sources": [DataSource.model_validate(item) for item in raw.get("sources", [s.model_dump() for s in SEED_SOURCES])],
                "suggestions": [Suggestion.model_validate(item) for item in raw.get("suggestions", [])],
            }
            _seen.update({key: list(value) for key, value in raw.get("seen", {}).items()})
        except (ValueError, KeyError, TypeError) as error:
            raise StoreDamagedError(str(error)) from error
    else:
        seeded = _seed(today or datetime.date.today())
        _data = {
            "fields": [CrmField.model_validate(item) for item in seeded["fields"]],
            "views": [View.model_validate(item) for item in seeded["views"]],
            "deals": [Deal.model_validate(item) for item in seeded["deals"]],
            "sources": list(SEED_SOURCES),
            "suggestions": [],
        }
        _write()
    _revision = str(time.time_ns())
    return _data


def _write() -> None:
    global _revision
    assert _data is not None
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    cutoff = datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=DELETED_DAYS)
    _data["deals"] = [
        deal
        for deal in _data["deals"]
        if deal.deleted_at is None or datetime.datetime.fromisoformat(deal.deleted_at) > cutoff
    ]
    body: dict[str, Any] = {key: [item.model_dump(mode="json") for item in items] for key, items in _data.items()}
    body["seen"] = {key: ids[-SEEN_KEPT:] for key, ids in _seen.items()}
    temporary = _path().with_suffix(".json.tmp")
    temporary.write_text(json.dumps(body, indent=1, ensure_ascii=False))
    os.replace(temporary, _path())
    _revision = str(time.time_ns())


def revision() -> str:
    with _lock:
        _loaded()
        return _revision


# ---------- reading ----------


def _here() -> tuple[Viewer, ...]:
    cutoff = time.monotonic() - PRESENCE_SECONDS
    for client in [client for client, entry in _presence.items() if entry[3] < cutoff]:
        del _presence[client]
    seen: dict[str, Viewer] = {}
    for key, deal, field, _ in sorted(_presence.values(), key=lambda entry: entry[3]):
        seen[key] = Viewer(key=key, deal=deal or (seen[key].deal if key in seen else None), field=field)
    return tuple(seen.values())


def snapshot(me: str, people: tuple[Person, ...], since: str | None, today: datetime.date | None) -> StateResponse:
    with _lock:
        data = _loaded(today)
        here = _here()
        if since and since == _revision:
            return StateResponse(revision=_revision, unchanged=True, me=me, here=here)
        return StateResponse(
            revision=_revision,
            me=me,
            people=people,
            here=here,
            fields=tuple(data["fields"]),
            deals=tuple(deal for deal in data["deals"] if deal.deleted_at is None),
            views=tuple(data["views"]),
            sources=tuple(data["sources"]),
            suggestions=tuple(data["suggestions"]),
        )


def _deal(deal_id: str, include_deleted: bool = False) -> tuple[int, Deal]:
    for index, deal in enumerate(_loaded()["deals"]):
        if deal.id == deal_id and (include_deleted or deal.deleted_at is None):
            return index, deal
    raise NotFoundError(f"no deal {deal_id}")


def _field(field_id: str) -> tuple[int, CrmField]:
    for index, field in enumerate(_loaded()["fields"]):
        if field.id == field_id:
            return index, field
    raise NotFoundError(f"no field {field_id}")


def _view(view_id: str) -> tuple[int, View]:
    for index, view in enumerate(_loaded()["views"]):
        if view.id == view_id:
            return index, view
    raise NotFoundError(f"no view {view_id}")


# ---------- values ----------


def _field_by_key(key: str) -> CrmField:
    """A field named by its id or, for an agent's convenience, by its name in any case."""
    fields = _loaded()["fields"]
    for field in fields:
        if field.id == key:
            return field
    for field in fields:
        if field.name.casefold() == key.strip().casefold():
            return field
    raise RefusedError(f"there is no field {key!r}; the fields are " + ", ".join(field.name for field in fields))


def _clean(field: CrmField, value: Value) -> Value:
    """The value as the field stores it, or a refusal saying what it takes."""
    if field.type == "created":
        raise RefusedError(f"{field.name} is set when a deal is added")
    if value is None or (isinstance(value, str) and not value.strip()):
        if field.type == "title":
            return "Untitled deal"
        return None
    if field.type in ("number", "money"):
        if isinstance(value, str):
            digits = "".join(character for character in value if character.isdigit() or character in ".-")
            try:
                return float(digits)
            except ValueError as error:
                raise RefusedError(f"{field.name} takes a number, not {value!r}") from error
        return float(value)
    text = str(value).strip()
    if field.type == "date":
        try:
            return datetime.date.fromisoformat(text[:10]).isoformat()
        except ValueError as error:
            raise RefusedError(f"{field.name} takes a date as YYYY-MM-DD, not {value!r}") from error
    if field.type == "select" and text not in {option.value for option in field.options}:
        # A new choice is added to the field, as typing one in Notion does.
        _add_option(field, text)
    return text


def _add_option(field: CrmField, value: str) -> None:
    index, current = _field(field.id)
    _loaded()["fields"][index] = current.model_copy(update={"options": (*current.options, Option(value=value))})


def _shown(field: CrmField, value: Value, people: dict[str, str]) -> str:
    """A value as the history line shows it."""
    if value is None or value == "":
        return "empty"
    if field.type == "money" and isinstance(value, float):
        return f"${value:,.0f}"
    if field.type == "number" and isinstance(value, float):
        return f"{value:g}"
    if field.type == "person":
        return people.get(str(value), "someone")
    if field.type == "date":
        day = datetime.date.fromisoformat(str(value))
        return f"{day:%b} {day.day}"
    return str(value)


def _change(deal: Deal, who: str, field: CrmField, before: Value, after: Value, people: dict[str, str]) -> Deal:
    """The deal with one value changed and a line in its history; a quick second edit by the same person updates
    that line rather than adding one."""
    now = _now()
    values = {**deal.values, field.id: after}
    activity = list(deal.activity)
    latest = activity[0] if activity else None
    if (
        latest is not None
        and latest.kind == "change"
        and latest.who == who
        and latest.field == field.name
        and (datetime.datetime.fromisoformat(now) - datetime.datetime.fromisoformat(latest.at)).total_seconds() < MERGE_SECONDS
    ):
        if latest.before == _shown(field, after, people):
            activity.pop(0)  # changed and changed back: nothing happened
        else:
            activity[0] = latest.model_copy(update={"after": _shown(field, after, people), "at": now})
    else:
        activity.insert(
            0,
            Activity(
                who=who, kind="change", at=now, field=field.name, before=_shown(field, before, people), after=_shown(field, after, people)
            ),
        )
    return deal.model_copy(update={"values": values, "activity": tuple(activity), "updated": now})


# ---------- deals ----------


def add_deal(body: NewDeal, who: str, people: dict[str, str]) -> Deal:
    with _lock:
        data = _loaded()
        if body.id and any(deal.id == body.id for deal in data["deals"]):
            raise RefusedError(f"a deal {body.id} already exists")
        stages = _stage_options()
        values: dict[str, Value] = {"stage": stages[0] if stages else None}
        for key, value in body.values.items():
            field = _field_by_key(key)
            values[field.id] = _clean(field, value)
        values.setdefault("name", "Untitled deal")
        now = _now()
        first = Activity(who=who, kind="imported" if body.source else "created", at=now, text=body.source.label if body.source else None)
        deal = Deal(
            id=body.id or _new_id("d"),
            values=values,
            notes=body.notes,
            created=now,
            updated=now,
            activity=(first,),
            source=body.source,
        )
        data["deals"].append(deal)
        _write()
        return deal


def _stage_options() -> list[str]:
    return [option.value for option in _field("stage")[1].options]


def edit_deal(deal_id: str, body: DealEdit, who: str, people: dict[str, str]) -> Deal:
    with _lock:
        index, deal = _deal(deal_id)
        for key, value in body.values.items():
            field = _field_by_key(key)
            after = _clean(field, value)
            before = deal.values.get(field.id)
            if after != before:
                deal = _change(deal, who, field, before, after, people)
                if deal.sample and field.id == "name":
                    deal = deal.model_copy(update={"sample": False})
        if body.notes is not None and body.notes != deal.notes:
            deal = deal.model_copy(update={"notes": body.notes, "updated": _now()})
        _loaded()["deals"][index] = deal
        _write()
        return deal


def comment(deal_id: str, text: str, who: str) -> Deal:
    with _lock:
        index, deal = _deal(deal_id)
        line = Activity(who=who, kind="comment", at=_now(), text=text.strip())
        deal = deal.model_copy(update={"activity": (line, *deal.activity), "updated": line.at})
        _loaded()["deals"][index] = deal
        _write()
        return deal


def log_contact(deal_id: str, today: str, who: str) -> Deal:
    with _lock:
        index, deal = _deal(deal_id)
        day = _clean(_field_by_key("last_contact"), today) if _has_field("last_contact") else None
        line = Activity(who=who, kind="contact", at=_now())
        values = {**deal.values, "last_contact": day} if day else deal.values
        deal = deal.model_copy(update={"values": values, "activity": (line, *deal.activity), "updated": line.at})
        _loaded()["deals"][index] = deal
        _write()
        return deal


def _has_field(field_id: str) -> bool:
    return any(field.id == field_id for field in _loaded()["fields"])


def delete_deal(deal_id: str) -> str:
    with _lock:
        index, deal = _deal(deal_id)
        _loaded()["deals"][index] = deal.model_copy(update={"deleted_at": _now()})
        _write()
        return deal_id


def restore_deal(deal_id: str) -> Deal:
    with _lock:
        index, deal = _deal(deal_id, include_deleted=True)
        deal = deal.model_copy(update={"deleted_at": None})
        _loaded()["deals"][index] = deal
        _write()
        return deal


def clear_samples() -> list[str]:
    with _lock:
        data = _loaded()
        now = _now()
        cleared = [deal.id for deal in data["deals"] if deal.sample and deal.deleted_at is None]
        data["deals"] = [
            deal.model_copy(update={"deleted_at": now}) if deal.id in cleared else deal for deal in data["deals"]
        ]
        _write()
        return cleared


# ---------- fields ----------


def add_field(body: NewField) -> CrmField:
    with _lock:
        if body.type in ("title", "created"):
            raise RefusedError("a deal has one name and one date it was added")
        field = CrmField(id=_new_id("f"), name=body.name.strip(), type=body.type, options=body.options)
        _loaded()["fields"].append(field)
        _write()
        return field


def edit_field(field_id: str, body: FieldEdit) -> CrmField:
    with _lock:
        index, field = _field(field_id)
        update: dict[str, Any] = {}
        if body.name is not None and body.name.strip():
            update["name"] = body.name.strip()
        if body.options is not None:
            if field.type != "select":
                raise RefusedError(f"{field.name} has no options")
            names = [option.value.strip() for option in body.options]
            if not all(names) or len(set(names)) != len(names):
                raise RefusedError("each option needs a name of its own")
            if field.id == "stage" and not names:
                raise RefusedError("the board needs at least one stage")
            update["options"] = tuple(option.model_copy(update={"value": option.value.strip()}) for option in body.options)
            data = _loaded()
            for deal_index, deal in enumerate(data["deals"]):
                old = deal.values.get(field.id)
                if isinstance(old, str) and old in body.renamed:
                    data["deals"][deal_index] = deal.model_copy(update={"values": {**deal.values, field.id: body.renamed[old]}})
        field = field.model_copy(update=update)
        _loaded()["fields"][index] = field
        _write()
        return field


def delete_field(field_id: str) -> str:
    with _lock:
        index, field = _field(field_id)
        if field.builtin:
            raise RefusedError(f"{field.name} can't be deleted: the board needs it")
        data = _loaded()
        del data["fields"][index]
        data["views"] = [
            view.model_copy(
                update={
                    "filters": tuple(flt for flt in view.filters if flt.field != field_id),
                    "sort": None if view.sort and view.sort.field == field_id else view.sort,
                    "hidden": tuple(hidden for hidden in view.hidden if hidden != field_id),
                }
            )
            for view in data["views"]
        ]
        _write()
        return field_id


# ---------- views ----------


def add_view(body: NewView) -> View:
    with _lock:
        view = View(id=_new_id("v"), name=body.name.strip(), kind=body.kind, filters=body.filters, sort=body.sort, hidden=body.hidden)
        views = _loaded()["views"]
        position = next((index + 1 for index, other in enumerate(views) if other.id == body.after), len(views))
        views.insert(position, view)
        _write()
        return view


def edit_view(view_id: str, body: ViewEdit) -> View:
    with _lock:
        index, view = _view(view_id)
        update = {key: getattr(body, key) for key in body.model_fields_set}
        if "name" in update and not (update["name"] or "").strip():
            del update["name"]
        view = View.model_validate({**view.model_dump(), **{key: value for key, value in update.items()}})
        _loaded()["views"][index] = view
        _write()
        return view


def delete_view(view_id: str) -> str:
    with _lock:
        index, _ = _view(view_id)
        views = _loaded()["views"]
        if len(views) == 1:
            raise RefusedError("there has to be at least one view")
        del views[index]
        _write()
        return view_id


# ---------- who is here ----------


def heartbeat(client: str, who: str, deal: str | None, field: str | None) -> tuple[Viewer, ...]:
    with _lock:
        _presence[client] = (who, deal, field, time.monotonic())
        return _here()


def leave(client: str) -> None:
    with _lock:
        _presence.pop(client, None)


# ---------- sources: where the CRM keeps itself up to date from ----------

RAW_DIR_NAME: Final[str] = "raw"


def _source(source_id: str) -> tuple[int, DataSource]:
    for index, source in enumerate(_loaded()["sources"]):
        if source.id == source_id:
            return index, source
    raise NotFoundError(f"no source {source_id}")


def add_source(body: NewSource) -> DataSource:
    with _lock:
        source = DataSource(id=_new_id("s"), kind=body.kind, label=body.label.strip())
        _loaded()["sources"].append(source)
        _write()
        return source


def edit_source(source_id: str, body: SourceEdit) -> DataSource:
    with _lock:
        index, source = _source(source_id)
        update: dict[str, Any] = {}
        if body.enabled is not None:
            update["enabled"] = body.enabled
        if body.label is not None and body.label.strip():
            update["label"] = body.label.strip()
        source = source.model_copy(update=update)
        _loaded()["sources"][index] = source
        _write()
        return source


def delete_source(source_id: str) -> str:
    with _lock:
        index, _ = _source(source_id)
        del _loaded()["sources"][index]
        _write()
        return source_id


def raw_path(raw_id: str) -> Path | None:
    """Where a saved original is, or None for an id that is not one."""
    if not raw_id.isalnum():
        return None
    path = DATA_DIR / RAW_DIR_NAME / f"{raw_id}.json"
    return path if path.is_file() else None


def _save_raw(source: DataSource, item: SyncItem) -> str:
    """Keep the original as the source sent it, so a change can always be checked against what it came from."""
    raw_id = hashlib.sha256(f"{source.id}/{item.external_id}".encode()).hexdigest()[:20]
    folder = DATA_DIR / RAW_DIR_NAME
    folder.mkdir(parents=True, exist_ok=True)
    record = {
        "source": source.label,
        "kind": item.kind,
        "external_id": item.external_id,
        "at": item.at,
        "title": item.title,
        "url": item.url,
        "people": [person.model_dump() for person in item.people],
        "raw": item.raw,
    }
    (folder / f"{raw_id}.json").write_text(json.dumps(record, indent=1, ensure_ascii=False, default=str))
    return raw_id


def _emails_of(deal: Deal) -> set[str]:
    email_fields = {field.id for field in _loaded()["fields"] if field.type == "email"}
    return {str(value).strip().casefold() for key, value in deal.values.items() if key in email_fields and value}


def _day_of(moment: str) -> str | None:
    try:
        return datetime.datetime.fromisoformat(moment.replace("Z", "+00:00")).date().isoformat()
    except ValueError:
        return None


def _sorted_activity(activity: list[Activity]) -> tuple[Activity, ...]:
    def key(line: Activity) -> float:
        try:
            return datetime.datetime.fromisoformat(line.at.replace("Z", "+00:00")).timestamp()
        except ValueError:
            return 0.0

    return tuple(sorted(activity, key=key, reverse=True))


def sync(batch: SyncBatch, people: dict[str, str]) -> SyncResult:
    """Take in what one check of a source found: update the deals it is about, suggest the new leads, skip the seen."""
    with _lock:
        data = _loaded()
        source_index, source = _source(batch.source)
        now = _now()
        if batch.error or batch.needs_connection:
            note = batch.error or f"{source.label} isn't connected yet"
            status = "needs_connection" if batch.needs_connection else "error"
            data["sources"][source_index] = source.model_copy(update={"status": status, "note": note, "last_checked": now})
            _write()
            return SyncResult(updated=(), suggested=0, skipped=0, note=note)
        seen = _seen.setdefault(source.id, [])
        seen_set = set(seen)
        today = datetime.date.today().isoformat()
        updated: list[str] = []
        suggested = skipped = 0
        for item in batch.items:
            if item.external_id in seen_set:
                skipped += 1
                continue
            seen.append(item.external_id)
            seen_set.add(item.external_id)
            raw_id = _save_raw(source, item)
            addresses = {person.email.strip().casefold() for person in item.people if person.email}
            targets = [
                index
                for index, deal in enumerate(data["deals"])
                if deal.deleted_at is None and (deal.id in item.deal_ids or _emails_of(deal) & addresses)
            ]
            for index in targets:
                deal = data["deals"][index]
                line = Activity(
                    who=MAGIC_KEY,
                    kind="signal",
                    at=item.at,
                    field=item.kind,
                    title=item.title or None,
                    text=item.excerpt[:400] or None,
                    source=source.label,
                    url=item.url,
                    raw_id=raw_id,
                )
                deal = deal.model_copy(update={"activity": _sorted_activity([line, *deal.activity]), "updated": now})
                day = _day_of(item.at)
                # An email or a meeting that has happened is a contact; one still to come is not yet.
                if day and day <= today and _has_field("last_contact") and (deal.values.get("last_contact") or "") < day:
                    deal = deal.model_copy(update={"values": {**deal.values, "last_contact": day}})
                for key, value in item.updates.items():
                    try:
                        field = _field_by_key(key)
                        after = _clean(field, value)
                    except RefusedError:
                        continue
                    before = deal.values.get(field.id)
                    if after != before:
                        deal = _change(deal, MAGIC_KEY, field, before, after, people)
                data["deals"][index] = deal
                updated.append(deal.id)
            if not targets and item.lead:
                lead_email = (item.lead.email or "").strip().casefold()
                known = lead_email and (
                    any(lead_email in _emails_of(deal) for deal in data["deals"] if deal.deleted_at is None)
                    or any((s.lead.email or "").casefold() == lead_email for s in data["suggestions"])
                )
                if not known:
                    data["suggestions"].append(
                        Suggestion(
                            id=_new_id("g"), lead=item.lead, source=source.label, title=item.title, url=item.url, raw_id=raw_id, at=item.at
                        )
                    )
                    suggested += 1
        unique = tuple(dict.fromkeys(updated))
        parts = []
        if unique:
            parts.append(f"updated {len(unique)} {'deal' if len(unique) == 1 else 'deals'}")
        if suggested:
            parts.append(f"suggested {suggested} new {'lead' if suggested == 1 else 'leads'}")
        note = ("Nothing new" if not parts else "; ".join(parts).capitalize())
        data["sources"][source_index] = source.model_copy(
            update={"status": "ok", "note": note, "last_checked": now, "cursor": batch.cursor or source.cursor}
        )
        _write()
        return SyncResult(updated=unique, suggested=suggested, skipped=skipped, note=note)


def accept_suggestion(suggestion_id: str, who: str, people: dict[str, str]) -> Deal:
    with _lock:
        data = _loaded()
        suggestion = next((s for s in data["suggestions"] if s.id == suggestion_id), None)
        if suggestion is None:
            raise NotFoundError(f"no suggestion {suggestion_id}")
        data["suggestions"] = [s for s in data["suggestions"] if s.id != suggestion_id]
        lead = suggestion.lead
        values: dict[str, Value] = {"name": lead.name}
        if lead.company and _has_field("company"):
            values["company"] = lead.company
        if lead.email and _has_field("email"):
            values["email"] = lead.email
        if _has_field("owner"):
            values["owner"] = who
        deal = add_deal(NewDeal(values=values, source=Source(label=suggestion.source, url=suggestion.url)), who, people)
        # The email or meeting it came from goes in its history, like any later one.
        index, deal = _deal(deal.id)
        line = Activity(
            who=MAGIC_KEY, kind="signal", at=suggestion.at, title=suggestion.title or None, source=suggestion.source,
            url=suggestion.url, raw_id=suggestion.raw_id, text=lead.reason or None,
        )
        deal = deal.model_copy(update={"activity": _sorted_activity([line, *deal.activity])})
        day = _day_of(suggestion.at)
        if day and _has_field("last_contact") and day <= datetime.date.today().isoformat():
            deal = deal.model_copy(update={"values": {**deal.values, "last_contact": day}})
        data["deals"][index] = deal
        _write()
        return deal


def dismiss_suggestion(suggestion_id: str) -> str:
    with _lock:
        data = _loaded()
        if not any(s.id == suggestion_id for s in data["suggestions"]):
            raise NotFoundError(f"no suggestion {suggestion_id}")
        data["suggestions"] = [s for s in data["suggestions"] if s.id != suggestion_id]
        _write()
        return suggestion_id
