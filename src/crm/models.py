"""What the CRM stores and what its API exchanges, as pydantic models.

The CRM is a small shared database: a list of **fields** (its columns, which anyone can add, rename and delete), the
**deals** (one row each, holding a value per field), and saved **views** (a board or a table, with its own filters,
sort and hidden fields). Everything here is what ``crm.json`` holds, what the page draws and what the API document
publishes, so the three cannot drift apart. To give deals a new built-in property, add a field to ``SEED_FIELDS`` in
``store.py``; a property only some teams want is better added in the app, as a field.
"""

from typing import Any, Literal

from imbue.imbue_common.frozen_model import FrozenModel
from pydantic import Field

FieldType = Literal["title", "text", "number", "money", "select", "person", "date", "email", "phone", "url", "created"]
StageColor = Literal["gray", "yellow", "orange", "purple", "green", "red", "blue"]
# A deal's value for one field: text (also a date as YYYY-MM-DD, a person's key, a select's option), a number, or
# nothing.
Value = str | float | None


class Option(FrozenModel):
    """One choice of a select field, like a stage."""

    value: str = Field(description="The option's name, which is also what a deal stores")
    color: StageColor = Field(default="gray", description="The colour of the option's dot")


class CrmField(FrozenModel):
    """One column of the database."""

    id: str = Field(description="The field's id, which deals key their values by")
    name: str = Field(description="What the field is called")
    type: FieldType = Field(description="What kind of value it holds")
    options: tuple[Option, ...] = Field(default=(), description="A select field's choices, in order")
    builtin: bool = Field(default=False, description="True for Name and Stage, which the board needs and which can't be deleted")


class Source(FrozenModel):
    """Where a deal was brought in from, so it can be opened there and is not brought in twice."""

    label: str = Field(description="The place it came from, as the person knows it: Gmail, Google Calendar, a spreadsheet")
    url: str | None = Field(default=None, description="The address of the original (the email, the event, the row)")


class Activity(FrozenModel):
    """One line of a deal's history."""

    who: str = Field(description="The participant key of the person who did it ('owner' for the workspace's owner)")
    kind: Literal["created", "change", "comment", "contact", "imported", "signal"] = Field(
        description="What happened; signal is an email, message or meeting a connected source brought in"
    )
    at: str = Field(description="When, as an ISO 8601 time")
    field: str | None = Field(default=None, description="For a change: the field's name at the time")
    before: str | None = Field(default=None, description="For a change: the old value, as shown")
    after: str | None = Field(default=None, description="For a change: the new value, as shown")
    text: str | None = Field(default=None, description="For a comment: what was said; for a signal: a short excerpt")
    title: str | None = Field(default=None, description="For a signal: the email's subject, the meeting's name")
    source: str | None = Field(default=None, description="For a signal: the source's name, like Gmail")
    url: str | None = Field(default=None, description="For a signal: a link to the original")
    raw_id: str | None = Field(default=None, description="For a signal: the id of the saved original, shown at /raw/<id>")


class Deal(FrozenModel):
    """One deal."""

    id: str = Field(description="The deal's id, 'd-' and twelve hex digits")
    values: dict[str, Value] = Field(description="The deal's value for each field, keyed by field id")
    notes: str = Field(default="", description="Free-form notes")
    created: str = Field(description="When it was added, as an ISO 8601 time")
    updated: str = Field(description="When anything about it last changed, as an ISO 8601 time")
    activity: tuple[Activity, ...] = Field(default=(), description="Its history, newest first")
    source: Source | None = Field(default=None, description="Where it was brought in from; null for one added here")
    sample: bool = Field(default=False, description="True for an example deal from the first run")
    deleted_at: str | None = Field(default=None, description="When it was deleted; null while it is live")


class Filter(FrozenModel):
    """One condition a view's deals must meet."""

    field: str = Field(description="The field's id")
    op: Literal["is", "over"] = Field(default="is", description="is: equals the value; over: a number above it")
    value: Value = Field(description="The value to compare with; '@me' for a person field means whoever is looking")


class Sort(FrozenModel):
    """How a view orders its deals."""

    field: str = Field(description="The field's id")
    dir: Literal[1, -1] = Field(description="1 for low to high, -1 for high to low")


class View(FrozenModel):
    """A saved, shared way of looking at the deals."""

    id: str = Field(description="The view's id")
    name: str = Field(description="What the view is called")
    kind: Literal["board", "table"] = Field(description="A board of columns by stage, or a table")
    filters: tuple[Filter, ...] = Field(default=(), description="Conditions every deal shown meets")
    sort: Sort | None = Field(default=None, description="The order; null keeps the order deals were added in")
    hidden: tuple[str, ...] = Field(default=(), description="Ids of the fields this view leaves out")


class Person(FrozenModel):
    """Someone who can own a deal: a person on the workspace's roster."""

    key: str = Field(description="Their participant key ('owner' for the workspace's owner)")
    name: str = Field(description="What to call them")
    color: str = Field(description="Their colour, as a hex code")


class Viewer(FrozenModel):
    """Someone who has the app open right now, and the deal they are looking at."""

    key: str = Field(description="Their participant key")
    deal: str | None = Field(default=None, description="The id of the deal they have open, if any")
    field: str | None = Field(default=None, description="The id of the field they are editing, if any")


class StateResponse(FrozenModel):
    """Everything the page shows."""

    revision: str = Field(description="A stamp of this state: pass it back as ?since= to hear only of changes")
    unchanged: bool = Field(default=False, description="True when nothing changed since ?since=; the lists are then left out")
    me: str = Field(description="The participant key of whoever is asking")
    people: tuple[Person, ...] = Field(default=(), description="Everyone who can own a deal")
    here: tuple[Viewer, ...] = Field(default=(), description="Who has the app open now, always sent")
    fields: tuple[CrmField, ...] = Field(default=(), description="The columns, in order")
    deals: tuple[Deal, ...] = Field(default=(), description="Every live deal, oldest first")
    views: tuple[View, ...] = Field(default=(), description="The saved views, in order")
    sources: tuple["DataSource", ...] = Field(default=(), description="Where the CRM keeps itself up to date from")
    suggestions: tuple["Suggestion", ...] = Field(default=(), description="Suggested new deals waiting for review")


class NewDeal(FrozenModel):
    """A deal to add. Give values by field id or by field name; anything left out stays empty."""

    values: dict[str, Value] = Field(default_factory=dict, description="Values keyed by field id or field name")
    notes: str = Field(default="", description="Free-form notes")
    source: Source | None = Field(default=None, description="Where it came from, for a deal brought in from elsewhere")
    id: str | None = Field(default=None, description="An id of your own choosing; one is made up when left out")


class DealEdit(FrozenModel):
    """Changes to a deal. Send only what changes; each value is saved on its own, so the latest edit of a field wins."""

    values: dict[str, Value] = Field(default_factory=dict, description="New values keyed by field id or field name")
    notes: str | None = Field(default=None, description="New notes; leave out to keep them")


class Comment(FrozenModel):
    """A comment on a deal."""

    text: str = Field(min_length=1, description="What to say")


class ContactLog(FrozenModel):
    """A contact with the deal's person, which sets its Last contact to the day given."""

    today: str = Field(description="The person's own date, as YYYY-MM-DD")


class NewField(FrozenModel):
    """A field to add to every deal."""

    name: str = Field(min_length=1, description="What to call it")
    type: FieldType = Field(description="What kind of value it holds")
    options: tuple[Option, ...] = Field(default=(), description="A select field's choices")


class FieldEdit(FrozenModel):
    """Changes to a field: its name, or a select field's choices. A renamed option is renamed on every deal."""

    name: str | None = Field(default=None, description="The new name")
    options: tuple[Option, ...] | None = Field(default=None, description="The full new list of choices")
    renamed: dict[str, str] = Field(default_factory=dict, description="Options renamed in this edit, old name to new")


class NewView(FrozenModel):
    """A view to add."""

    name: str = Field(min_length=1, description="What to call it")
    kind: Literal["board", "table"] = Field(description="board or table")
    filters: tuple[Filter, ...] = Field(default=())
    sort: Sort | None = Field(default=None)
    hidden: tuple[str, ...] = Field(default=())
    after: str | None = Field(default=None, description="The id of the view to put it after; last when left out")


class ViewEdit(FrozenModel):
    """Changes to a view. Send only what changes; ``sort: null`` clears the sort."""

    name: str | None = Field(default=None)
    filters: tuple[Filter, ...] | None = Field(default=None)
    sort: Sort | None = Field(default=None)
    hidden: tuple[str, ...] | None = Field(default=None)


class Presence(FrozenModel):
    """Where the person is in the app, sent every few seconds while it is open."""

    deal: str | None = Field(default=None, description="The id of the deal they have open, if any")
    field: str | None = Field(default=None, description="The id of the field they are editing, if any")
    client: str = Field(description="The page's own id, so two windows of one person count once")


class Removed(FrozenModel):
    """What a delete took away."""

    id: str = Field(description="The id of what was deleted")


class SamplesCleared(FrozenModel):
    """The example deals that were deleted."""

    ids: tuple[str, ...] = Field(description="Their ids")


class HealthResponse(FrozenModel):
    """What the health probe answers."""

    status: str = Field(description="Always 'ok'")


SourceKind = Literal["gmail", "google_calendar", "slack", "other"]


class DataSource(FrozenModel):
    """A place the CRM keeps itself up to date from: an inbox, a calendar, a chat workspace."""

    id: str = Field(description="The source's id")
    kind: SourceKind = Field(description="gmail, google_calendar, slack or other")
    label: str = Field(description="Its name as people know it: Gmail, Google Calendar, Slack")
    enabled: bool = Field(default=True, description="Whether the regular check reads it")
    status: Literal["new", "ok", "needs_connection", "error"] = Field(
        default="new", description="new (never checked), ok, needs_connection (the account isn't connected) or error"
    )
    note: str = Field(default="", description="What the last check found, or what went wrong, in plain words")
    last_checked: str | None = Field(default=None, description="When it was last checked, as an ISO 8601 time")
    cursor: str | None = Field(default=None, description="Where the last check stopped (an ISO time or the source's own marker)")


class Lead(FrozenModel):
    """Someone new who looks like a sales lead, for a person to accept or dismiss."""

    name: str = Field(description="Their name")
    email: str | None = Field(default=None, description="Their email address")
    company: str | None = Field(default=None, description="Their company")
    reason: str = Field(default="", description="One line on why they look like a lead")


class Suggestion(FrozenModel):
    """A suggested new deal, waiting for someone to accept or dismiss it."""

    id: str = Field(description="The suggestion's id")
    lead: Lead
    source: str = Field(description="The source's name, like Gmail")
    title: str = Field(default="", description="The email's subject or the meeting's name it came from")
    url: str | None = Field(default=None, description="A link to the original")
    raw_id: str | None = Field(default=None, description="The id of the saved original, shown at /raw/<id>")
    at: str = Field(description="When the email, message or meeting was, as an ISO 8601 time")


class SyncPerson(FrozenModel):
    """Someone on an email, message or meeting."""

    name: str = Field(default="")
    email: str | None = Field(default=None)


class SyncItem(FrozenModel):
    """One email, message or meeting from a source."""

    external_id: str = Field(description="Its id in the source (a Gmail message id, an event id, a Slack ts); seen ids are skipped")
    kind: Literal["email", "message", "meeting"] = Field(description="email, message or meeting")
    at: str = Field(description="When it was sent or when the meeting is, as an ISO 8601 time")
    title: str = Field(default="", description="Subject, meeting name, or channel")
    excerpt: str = Field(default="", description="A line or two of what it says")
    url: str | None = Field(default=None, description="A link to the original")
    people: tuple[SyncPerson, ...] = Field(default=(), description="Everyone on it other than the workspace's people")
    raw: dict[str, Any] = Field(default_factory=dict, description="The original record as the source returned it, kept as is")
    deal_ids: tuple[str, ...] = Field(default=(), description="Deals it is about, if you know; deals are also matched by email address")
    updates: dict[str, Value] = Field(
        default_factory=dict, description="Values to set on those deals (by field id or name), only when it clearly says so"
    )
    lead: Lead | None = Field(default=None, description="When it matches no deal but looks like a new sales lead")


class SyncBatch(FrozenModel):
    """What one check of a source found."""

    source: str = Field(description="The source's id")
    items: tuple[SyncItem, ...] = Field(default=(), description="Everything new since the last check")
    cursor: str | None = Field(default=None, description="Where this check stopped, for the next one to start from")
    error: str | None = Field(default=None, description="Set instead of items when the check could not read the source")
    needs_connection: bool = Field(default=False, description="True when the account isn't connected")


class SyncResult(FrozenModel):
    """What a sync changed."""

    updated: tuple[str, ...] = Field(description="Ids of the deals it updated")
    suggested: int = Field(description="New suggestions")
    skipped: int = Field(description="Items already seen")
    note: str = Field(description="One plain line saying what happened")


class NewSource(FrozenModel):
    """A source to add."""

    kind: SourceKind
    label: str = Field(min_length=1)


class SourceEdit(FrozenModel):
    """Changes to a source."""

    enabled: bool | None = Field(default=None)
    label: str | None = Field(default=None)


class CheckStarted(FrozenModel):
    """Whether a check of the sources was started."""

    started: bool = Field(description="False when one ran in the last minute")


StateResponse.model_rebuild()
