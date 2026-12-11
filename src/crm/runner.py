"""A shared sales CRM: track deals through stages on a board or table, with saved views, editable fields, notes, and a history of who changed what..

Services run from /home/user/workspace (the repo root). Conventions:

- Persistent state (anything written and read across runs -- cursors,
  caches, snapshots, user records): read and write it under ``DATA_DIR``
  (defined below), never a hardcoded ``data/.apps/crm/`` at the
  call site. ``DATA_DIR`` defaults to ``data/.apps/crm/`` but
  honors the ``CRM_DATA_DIR`` env var, so an editing agent can point a
  throwaway instance at a *copy* of the data instead of the live store
  (see the update-app skill). Do NOT use ``Path(__file__)``-based
  paths for state -- the bug to avoid is one process writing to
  ``/home/user/workspace/data/.apps/...`` while another reads from
  ``/home/user/workspace/system/apps/<pkg>/data/...``.
- Static assets shipped alongside this file (templates, default
  configs, bundled JSON): ``Path(__file__).parent / "assets/..."`` is
  fine and is the right pattern.
- Listen port: bind ``PORT`` (defined below), which defaults to this
  app's assigned port but honors the ``CRM_PORT`` env var, so
  an editing agent can boot a throwaway instance on a *spare* port
  alongside the live one (see the update-app skill). Never hardcode
  the port at the ``run_simple`` call.

This is a synchronous Flask app served by the threaded Werkzeug server.
The app owns its own browser origin (the forwarder routes
``http://crm.<workspace-host>/`` straight to this port), so it serves
at ``/`` and root-absolute URLs, cookies, and service workers all work
unmodified -- nothing rewrites anything. Use ``flask_sock`` if you need
WebSockets.
"""

import base64
import binascii
import datetime
import html
import subprocess
import hashlib
import json
import os
import threading
import time
from pathlib import Path

from imbue.app_sdk.api_schema import (
    DEFAULT_API_SCHEMA_PATH,
    RouteModels,
    RouteTable,
    SchemalessRoute,
    register_api_schema_route,
)
from imbue.app_sdk.routes import error_response, model_response, parse_request_body
from flask import Flask, Response, abort, request, send_file
from imbue.app_sdk.errors import ShellUnreachableError
from imbue.app_sdk.identity import IDENTITY_HEADER, is_owner_participant, parse_identity_header, participant_key_of
from imbue.app_sdk.request_guard import install_request_guard
from imbue.app_sdk.shell_client import fetch_from_shell
from imbue.imbue_common.logging import setup_logging
from loguru import logger
from werkzeug.serving import run_simple

from crm import store
from crm.models import (
    Comment,
    ContactLog,
    CrmField,
    Deal,
    DealEdit,
    FieldEdit,
    CheckStarted,
    DataSource,
    HealthResponse,
    NewSource,
    SourceEdit,
    SyncBatch,
    SyncResult,
    NewDeal,
    NewField,
    NewView,
    Person,
    Presence,
    Removed,
    SamplesCleared,
    StateResponse,
    View,
    ViewEdit,
)

# Persistent state lives under ``store.DATA_DIR`` (``data/.apps/crm/``, or the ``CRM_DATA_DIR`` env var).

# Listen port. Defaults to this app's assigned port but is overridable via
# the ``CRM_PORT`` env var so an editing agent can boot a throwaway
# instance on a spare port next to the live one (see the update-app skill).
# Never hardcode the port at the ``run_simple`` call, or the override is bypassed.
PORT = int(os.environ.get("CRM_PORT", "8080"))

# The browser-side modules the workspace shell builds and every app serves from
# its own origin: the app contract (how a page talks to the shell framing it) and
# the element context menu (the right-click menu whose last rows hand the
# clicked element to a chat). A module import is a fetch without cookies, which
# the forwarder refuses across origins, so they are served here rather than from
# the shell. Relative to the repo root the service runs from, like DATA_DIR.
SHELL_STATIC_MODULES_DIR = Path("system/apps/system_interface/imbue/system_interface/static/_static")
SHELL_STATIC_MODULE_NAMES = ('app_contract.js', 'context_menu.js')

# The script every page serves (keep it on every page): it connects the page to
# the shell, reports where the page is on the handshake so the shell can reopen
# this app's window at the same place, and installs the element context menu.
# A page visited outside the shell runs it harmlessly: nothing arrives, and the
# menu's Explain and Modify rows grey out.
SHELL_PAGE_SCRIPT_BODY = """
  import { connectToShell } from "/_static/app_contract.js";
  import { installElementContextMenu } from "/_static/context_menu.js";
  let handshake = null;
  const connection = connectToShell({
    onHandshake: (received) => {
      handshake = received;
      connection.location(location.pathname + location.search, document.title);
    },
  });
  installElementContextMenu({ connection, handshake: () => handshake });
  window.shellConnection = connection;
"""
SHELL_PAGE_SCRIPT = f'<script type="module">{SHELL_PAGE_SCRIPT_BODY}</script>'


def inline_script_source(body: str) -> str:
    """The Content-Security-Policy source admitting one inline <script> whose body is exactly ``body``."""
    return "'sha256-" + base64.b64encode(hashlib.sha256(body.encode()).digest()).decode() + "'"


# Every HTML page is served under this policy (the app is reachable from the
# internet once the workspace is shared): scripts only from this origin plus the
# inline blocks listed here by hash, fetches, sockets and images only from this
# origin, inline styles, frames of any http(s) page, no plugins. Anything else a
# page pulls in (a CDN script, Google Fonts, an image hosted elsewhere, a
# third-party API called from the browser) is blocked until its origin is added
# to the matching directive; a new inline <script> needs its
# ``inline_script_source`` added.
# The browser posts every block to ``/_csp-report`` below, which logs it on
# stderr (the supervisor log), so a blocked resource is never silent; the
# ``'report-sample'`` makes the browser include where a blocked inline script
# is and how it starts, since the report otherwise names it only as "inline".
CONTENT_SECURITY_POLICY = (
    "default-src 'self'; "
    f"script-src 'self' 'report-sample' {inline_script_source(SHELL_PAGE_SCRIPT_BODY)}; "
    "style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; frame-src http: https:; "
    "object-src 'none'; base-uri 'self'; form-action 'self'; "
    "report-uri /_csp-report"
)
# The page and its files, read from disk on every request.
ASSETS_DIR = Path(__file__).parent / "assets"
ASSET_NAMES = {
    "tokens.css": "text/css",
    "kit.css": "text/css",
    "app.css": "text/css",
    "crm.css": "text/css",
    "kit.js": "text/javascript",
    "dates.js": "text/javascript",
    "app.js": "text/javascript",
    "raw.css": "text/css",
    "icon.svg": "image/svg+xml",
}
BROWSER_EXTENSION_SCHEMES = ("chrome-extension:", "moz-extension:", "safari-web-extension:")


# What every route exchanges, which the app's API document publishes and every parse and answer is checked against
# (build-app skill, "The app describes its own API"): a route that reads or answers JSON names its pydantic models
# here and uses ``parse_request_body`` and ``model_response``; a page or a file is declared schemaless with the reason.
ROUTE_TABLE: RouteTable = {
    ("GET", "/"): SchemalessRoute(reason="the app's page"),
    ("GET", "/_static/{basename}"): SchemalessRoute(reason="a browser-side module the shell builds"),
    ("GET", "/assets/{basename}"): SchemalessRoute(reason="one of the page's own files"),
    ("GET", "/health"): RouteModels(response_model=HealthResponse),
    ("POST", "/_csp-report"): SchemalessRoute(reason="the browser's report of what the page's policy blocked"),
    ("GET", "/api/state"): RouteModels(response_model=StateResponse),
    ("POST", "/api/presence"): RouteModels(request_model=Presence, response_model=StateResponse),
    ("POST", "/api/deals"): RouteModels(request_model=NewDeal, response_model=Deal, success_status=201),
    ("PATCH", "/api/deals/{deal_id}"): RouteModels(request_model=DealEdit, response_model=Deal),
    ("DELETE", "/api/deals/{deal_id}"): RouteModels(response_model=Removed),
    ("POST", "/api/deals/{deal_id}/restore"): RouteModels(response_model=Deal),
    ("POST", "/api/deals/{deal_id}/comments"): RouteModels(request_model=Comment, response_model=Deal),
    ("POST", "/api/deals/{deal_id}/contact"): RouteModels(request_model=ContactLog, response_model=Deal),
    ("POST", "/api/samples/clear"): RouteModels(response_model=SamplesCleared),
    ("POST", "/api/fields"): RouteModels(request_model=NewField, response_model=CrmField, success_status=201),
    ("PATCH", "/api/fields/{field_id}"): RouteModels(request_model=FieldEdit, response_model=CrmField),
    ("DELETE", "/api/fields/{field_id}"): RouteModels(response_model=Removed),
    ("POST", "/api/views"): RouteModels(request_model=NewView, response_model=View, success_status=201),
    ("PATCH", "/api/views/{view_id}"): RouteModels(request_model=ViewEdit, response_model=View),
    ("DELETE", "/api/views/{view_id}"): RouteModels(response_model=Removed),
    ("POST", "/api/sources"): RouteModels(request_model=NewSource, response_model=DataSource, success_status=201),
    ("PATCH", "/api/sources/{source_id}"): RouteModels(request_model=SourceEdit, response_model=DataSource),
    ("DELETE", "/api/sources/{source_id}"): RouteModels(response_model=Removed),
    ("POST", "/api/sources/check"): RouteModels(response_model=CheckStarted),
    ("POST", "/api/sync"): RouteModels(request_model=SyncBatch, response_model=SyncResult),
    ("POST", "/api/suggestions/{suggestion_id}/accept"): RouteModels(response_model=Deal),
    ("POST", "/api/suggestions/{suggestion_id}/dismiss"): RouteModels(response_model=Removed),
    ("GET", "/raw/{raw_id}"): SchemalessRoute(reason="a saved original email, message or meeting, shown as it was"),
    ("GET", "/raw/{raw_id}/body"): SchemalessRoute(reason="a saved email's own HTML, shown inside the original's page"),
}

app = Flask("crm", static_folder=None)
# Refuses a page of another origin and a request with no identity from outside the container, ahead of every route.
install_request_guard(app, exempt_rules=frozenset())
# The app describes its own API: an OpenAPI document of every route below, served at the manifest's
# api_schema_path. It is how an agent in any chat learns to add and update deals here (an import, for one).
register_api_schema_route(
    app,
    DEFAULT_API_SCHEMA_PATH,
    title="Magic CRM",
    # Must match app.toml's description; how to add deals is in each route's own docstring.
    description=(
        "A shared sales CRM that keeps itself up to date from your email, calendar and Slack: deals by stage on a "
        "board or table, with saved views, editable fields and a history."
    ),
    route_table=ROUTE_TABLE,
)


# ---------- who is asking, and who can own a deal ----------

ROSTER_SECONDS = 30.0
_roster: tuple[float, tuple[Person, ...]] = (0.0, ())
_roster_lock = threading.Lock()


def _me() -> str:
    """The participant key of whoever sent this request; the owner is always 'owner', shared workspace or not."""
    identity = parse_identity_header(request.headers.get(IDENTITY_HEADER))
    return store.OWNER_KEY if is_owner_participant(identity) else str(participant_key_of(identity))


def _people() -> tuple[Person, ...]:
    """The people on the workspace's roster, asked of the shell at most every 30 seconds."""
    global _roster
    with _roster_lock:
        fetched_at, people = _roster
        if people and time.monotonic() - fetched_at < ROSTER_SECONDS:
            return people
        try:
            roster = json.loads(fetch_from_shell("/api/roster")).get("participants", [])
            people = tuple(
                Person(
                    key=store.OWNER_KEY if entry.get("is_owner") else entry["key"],
                    name=entry.get("display_name") or entry.get("handle") or "Someone",
                    color=entry.get("color") or "#3b5ba9",
                )
                for entry in roster
                if entry.get("kind") == "person"
            )
        except (ShellUnreachableError, ValueError, KeyError) as error:
            logger.warning("Could not read the workspace roster: {}", error)
            people = people or ()
        if not any(person.key == store.OWNER_KEY for person in people):
            people = (Person(key=store.OWNER_KEY, name="Owner", color="#a3473b"), *people)
        _roster = (time.monotonic(), people)
        return people


def _names() -> dict[str, str]:
    return {person.key: person.name for person in _people()}


def _today() -> datetime.date | None:
    try:
        return datetime.date.fromisoformat(request.args.get("today", ""))
    except ValueError:
        return None


# ---------- answers every route shares ----------


@app.errorhandler(store.NotFoundError)
def answer_not_found(error: store.NotFoundError) -> Response:
    return error_response(str(error), 404)


@app.errorhandler(store.RefusedError)
def answer_refused(error: store.RefusedError) -> Response:
    return error_response(str(error), 400)


@app.errorhandler(store.StoreDamagedError)
def answer_damaged(error: store.StoreDamagedError) -> Response:
    logger.error("The CRM data under {} cannot be read: {}", store.DATA_DIR, error)
    return error_response(f"The saved deals can't be read ({error}). The file is in {store.DATA_DIR}.", 500)


@app.after_request
def add_content_security_policy(response: Response) -> Response:
    if response.mimetype == "text/html":
        response.headers.setdefault("Content-Security-Policy", CONTENT_SECURITY_POLICY)
    return response


@app.route("/")
def index() -> Response:
    """The app's page."""
    page = (ASSETS_DIR / "page.html").read_text().replace("<!--SHELL-->", SHELL_PAGE_SCRIPT)
    return Response(page, mimetype="text/html")


@app.route("/assets/<basename>")
def asset(basename: str) -> Response:
    """One of the page's own files: its styles, scripts and icon."""
    if basename not in ASSET_NAMES:
        abort(404)
    response = send_file((ASSETS_DIR / basename).absolute(), mimetype=ASSET_NAMES[basename])
    response.headers["Cache-Control"] = "no-cache"
    return response


# ---------- the shared data ----------


@app.route("/api/state")
def state() -> Response:
    """Every field, deal and view, who can own a deal, and who has the app open.

    Pass ``?since=<revision>`` with the revision you already hold: when nothing has changed the answer is just
    ``unchanged: true`` and who is here, so asking every couple of seconds is cheap. ``?today=YYYY-MM-DD`` gives the
    person's own date, which dates the example deals on the very first run.
    """
    return model_response(store.snapshot(_me(), _people(), request.args.get("since"), _today()))


@app.route("/api/presence", methods=["POST"])
def presence() -> Response:
    """Say the app is open, and which deal and field you are on. Send it every few seconds; answers like /api/state."""
    body = parse_request_body(Presence)
    store.heartbeat(body.client, _me(), body.deal, body.field)
    return model_response(store.snapshot(_me(), _people(), request.args.get("since"), _today()))


@app.route("/api/deals", methods=["POST"])
def add_deal() -> Response:
    """Add a deal. Values are keyed by field id or name (``{"Name": "Ada", "Company": "Acme", "Value": 5000}``); a
    deal brought in from somewhere else carries ``source`` with a link back to the original."""
    return model_response(store.add_deal(parse_request_body(NewDeal), _me(), _names()), 201)


@app.route("/api/deals/<deal_id>", methods=["PATCH"])
def edit_deal(deal_id: str) -> Response:
    """Change a deal's values or notes. Send only what changes; each change goes in the deal's history."""
    return model_response(store.edit_deal(deal_id, parse_request_body(DealEdit), _me(), _names()))


@app.route("/api/deals/<deal_id>", methods=["DELETE"])
def delete_deal(deal_id: str) -> Response:
    """Delete a deal. It can be restored for 30 days."""
    return model_response(Removed(id=store.delete_deal(deal_id)))


@app.route("/api/deals/<deal_id>/restore", methods=["POST"])
def restore_deal(deal_id: str) -> Response:
    """Bring a deleted deal back."""
    return model_response(store.restore_deal(deal_id))


@app.route("/api/deals/<deal_id>/comments", methods=["POST"])
def comment(deal_id: str) -> Response:
    """Comment on a deal."""
    return model_response(store.comment(deal_id, parse_request_body(Comment).text, _me()))


@app.route("/api/deals/<deal_id>/contact", methods=["POST"])
def log_contact(deal_id: str) -> Response:
    """Log a contact with the deal's person: sets Last contact to today and notes it in the history."""
    return model_response(store.log_contact(deal_id, parse_request_body(ContactLog).today, _me()))


@app.route("/api/samples/clear", methods=["POST"])
def clear_samples() -> Response:
    """Delete the example deals from the first run."""
    return model_response(SamplesCleared(ids=tuple(store.clear_samples())))


@app.route("/api/fields", methods=["POST"])
def add_field() -> Response:
    """Add a field to every deal."""
    return model_response(store.add_field(parse_request_body(NewField)), 201)


@app.route("/api/fields/<field_id>", methods=["PATCH"])
def edit_field(field_id: str) -> Response:
    """Rename a field, or change a select field's options (like the stages)."""
    return model_response(store.edit_field(field_id, parse_request_body(FieldEdit)))


@app.route("/api/fields/<field_id>", methods=["DELETE"])
def delete_field(field_id: str) -> Response:
    """Delete a field and its value on every deal. Name and Stage can't be deleted."""
    return model_response(Removed(id=store.delete_field(field_id)))


@app.route("/api/views", methods=["POST"])
def add_view() -> Response:
    """Add a saved view everyone sees."""
    return model_response(store.add_view(parse_request_body(NewView)), 201)


@app.route("/api/views/<view_id>", methods=["PATCH"])
def edit_view(view_id: str) -> Response:
    """Change a view's name, filters, sort or hidden fields. Send only what changes; ``sort: null`` clears it."""
    return model_response(store.edit_view(view_id, parse_request_body(ViewEdit)))


@app.route("/api/views/<view_id>", methods=["DELETE"])
def delete_view(view_id: str) -> Response:
    """Delete a view. The deals stay."""
    return model_response(Removed(id=store.delete_view(view_id)))


# ---------- keeping itself up to date: sources, the check, suggestions ----------

# The routine that reads every source (system/apps/crm/routines/crm-sync.toml) and posts what it finds to /api/sync.
SYNC_ROUTINE = "crm-sync"
CHECK_GAP_SECONDS = 60.0
_last_check = 0.0


@app.route("/api/sources", methods=["POST"])
def add_source() -> Response:
    """Add a place to keep the CRM up to date from. The next check reads it."""
    return model_response(store.add_source(parse_request_body(NewSource)), 201)


@app.route("/api/sources/<source_id>", methods=["PATCH"])
def edit_source(source_id: str) -> Response:
    """Switch a source on or off, or rename it."""
    return model_response(store.edit_source(source_id, parse_request_body(SourceEdit)))


@app.route("/api/sources/<source_id>", methods=["DELETE"])
def delete_source(source_id: str) -> Response:
    """Stop using a source. What it brought in stays."""
    return model_response(Removed(id=store.delete_source(source_id)))


@app.route("/api/sources/check", methods=["POST"])
def check_now() -> Response:
    """Check every source now rather than at the next scheduled time. At most once a minute."""
    global _last_check
    if time.monotonic() - _last_check < CHECK_GAP_SECONDS:
        return model_response(CheckStarted(started=False))
    _last_check = time.monotonic()
    subprocess.Popen(
        ["uv", "run", "--no-sync", "routines", "run", SYNC_ROUTINE],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        start_new_session=True,
    )
    return model_response(CheckStarted(started=True))


@app.route("/api/sync", methods=["POST"])
def sync() -> Response:
    """What one check of a source found. Each item is matched to deals by id or by email address; a match is noted
    in the deal's history (and sets Last contact), and an item that matches no deal but carries ``lead`` becomes a
    suggestion. Items already seen are skipped, so sending one twice is harmless. The original is kept as sent."""
    return model_response(store.sync(parse_request_body(SyncBatch), _names()))


@app.route("/api/suggestions/<suggestion_id>/accept", methods=["POST"])
def accept_suggestion(suggestion_id: str) -> Response:
    """Turn a suggested lead into a deal, owned by whoever accepts it."""
    return model_response(store.accept_suggestion(suggestion_id, _me(), _names()))


@app.route("/api/suggestions/<suggestion_id>/dismiss", methods=["POST"])
def dismiss_suggestion(suggestion_id: str) -> Response:
    """Dismiss a suggested lead. It is not suggested again."""
    return model_response(Removed(id=store.dismiss_suggestion(suggestion_id)))


def _raw_record(raw_id: str) -> dict:
    path = store.raw_path(raw_id)
    if path is None:
        abort(404)
    return json.loads(path.read_text())


def _decode_part(data: str) -> str:
    try:
        return base64.urlsafe_b64decode(data + "=" * (-len(data) % 4)).decode("utf-8", "replace")
    except (binascii.Error, ValueError):
        return ""


def _email_bodies(raw: object) -> tuple[str, str]:
    """The HTML and plain-text bodies in an email record, as Gmail's API returns one, or as plain fields."""
    found = {"text/html": "", "text/plain": ""}

    def walk(node: object) -> None:
        if isinstance(node, dict):
            mime = node.get("mimeType")
            body = node.get("body")
            if mime in found and not found[mime] and isinstance(body, dict) and isinstance(body.get("data"), str):
                found[mime] = _decode_part(body["data"])
            for value in node.values():
                walk(value)
        elif isinstance(node, list):
            for value in node:
                walk(value)

    walk(raw)
    if isinstance(raw, dict):
        found["text/html"] = found["text/html"] or str(raw.get("body_html") or raw.get("html") or "")
        found["text/plain"] = found["text/plain"] or str(raw.get("body_text") or raw.get("text") or raw.get("snippet") or "")
    return found["text/html"], found["text/plain"]


@app.route("/raw/<raw_id>")
def raw_page(raw_id: str) -> Response:
    """A saved original as it was: an email rendered as the email, anything else as its text, and the full record."""
    record = _raw_record(raw_id)
    html_body, text_body = _email_bodies(record.get("raw"))
    title = html.escape(record.get("title") or record.get("kind", "Original").capitalize())
    link = f'<a href="{html.escape(record["url"])}" target="_blank" rel="noopener">Open in {html.escape(record.get("source", "the source"))}</a>' if record.get("url") else ""
    when = html.escape(str(record.get("at", "")))
    if html_body:
        body = f'<iframe src="/raw/{raw_id}/body" sandbox="" title="The email"></iframe>'
    elif text_body:
        body = f"<pre class=text>{html.escape(text_body)}</pre>"
    else:
        body = ""
    page = f"""<!doctype html><html lang=en><head><meta charset=utf-8><title>{title}</title>
<meta name=viewport content="width=device-width, initial-scale=1">
<link rel=stylesheet href="/assets/tokens.css"><link rel=stylesheet href="/assets/app.css"><link rel=stylesheet href="/assets/raw.css"></head>
<body class=raw><main><p class=meta>{html.escape(record.get("source", ""))} · {when} {link}</p><h1>{title}</h1>{body}
<details><summary>Full record</summary><pre>{html.escape(json.dumps(record, indent=2, ensure_ascii=False))}</pre></details>
</main>{SHELL_PAGE_SCRIPT}</body></html>"""
    return Response(page, mimetype="text/html")


@app.route("/raw/<raw_id>/body")
def raw_body(raw_id: str) -> Response:
    """A saved email's own HTML, under a policy that runs none of its scripts and loads only its images."""
    html_body, _ = _email_bodies(_raw_record(raw_id).get("raw"))
    response = Response(html_body or "", mimetype="text/html")
    response.headers["Content-Security-Policy"] = "default-src 'none'; img-src https: data:; style-src 'unsafe-inline'; font-src https: data:"
    return response


@app.route("/_csp-report", methods=["POST"])
def content_security_policy_report() -> Response:
    """Where the browser reports what the page's security policy blocked."""
    body = request.get_json(force=True, silent=True)
    report = body.get("csp-report") if isinstance(body, dict) else None
    if not isinstance(report, dict):
        return Response(status=204)
    blocked, page, source, directive, line, sample = (
        str(report.get(key, ""))[:500]
        for key in ("blocked-uri", "document-uri", "source-file", "effective-directive", "line-number", "script-sample")
    )
    # A block caused by a browser extension is the policy doing its job and is not logged.
    if blocked.startswith(BROWSER_EXTENSION_SCHEMES) or source.startswith(BROWSER_EXTENSION_SCHEMES):
        return Response(status=204)
    # An inline script or style is reported as "inline": say where it is and how it starts instead.
    where = f" at {source}:{line}" if source and line else ""
    starting = f" starting {sample!r}" if sample else ""
    remedy = (
        "add its inline_script_source to CONTENT_SECURITY_POLICY if the page needs it"
        if blocked == "inline"
        else "add its origin to CONTENT_SECURITY_POLICY if the page needs it"
    )
    logger.error(
        "Content-Security-Policy blocked {!r} on {!r} ({}){}{}; {}", blocked, page, directive, where, starting, remedy
    )
    return Response(status=204)


@app.route("/_static/<basename>")
def shell_module(basename: str) -> Response:
    """One of the two browser-side modules the workspace shell builds and every app serves from its own origin."""
    # The two shell-built modules and nothing else: a name that is not one of
    # them is a 404, so this route can never read outside that directory.
    if basename not in SHELL_STATIC_MODULE_NAMES:
        abort(404)
    module_path = SHELL_STATIC_MODULES_DIR / basename
    if not module_path.is_file():
        abort(404)
    # Flask resolves a relative path against the app's own directory, not the cwd.
    return send_file(module_path.absolute(), mimetype="text/javascript")


@app.route("/health")
def health() -> Response:
    """Whether the app is up."""
    return model_response(HealthResponse(status="ok"))


def main() -> None:
    setup_logging()
    run_simple(
        "127.0.0.1", PORT, app, threaded=True, use_reloader=False, use_debugger=False
    )


if __name__ == "__main__":
    main()
