---
name: crm-magic-crm-sync
description: "Keep the Magic CRM app up to date from the person's connected sources (Gmail, Google Calendar, Slack, and any other they added): read what is new since the last check, send it to the app, which notes it on the matching deals and suggests new leads. Run by the app's crm-sync routine every 30 minutes and by its Check now button; also when the person asks to update or sync their CRM."
metadata:
  author: workspace
---

# Magic CRM check

Read each source the Magic CRM has switched on, and send the app what is new.
The app does the matching, the deal history and the duplicate skipping; this
check reads the sources and judges what each item is about.

This runs in a chat of its own with nobody watching. Never ask the person
anything and never send, change or delete anything in their accounts: read
only. If a source cannot be read, say so to the app and move on.

## Steps

1. **Find the app and its state.**

   ```bash
   CRM=$(uv run --no-sync python -c 'from imbue.app_sdk.apps import resolve_app_url; print(resolve_app_url("crm"))')
   curl -s "$CRM/api/state" > /tmp/crm-state.json
   ```

   From it you need `sources` (each with `id`, `kind`, `label`, `enabled`,
   `cursor`), the `deals` (each deal's `id` and `values`: `name`, `company`,
   `email`), and `people` (the workspace's own people). The app's whole API is
   at `$CRM/api/schema`, and its code (with this skill) is in `system/apps/crm`.

2. **Note the time now** (UTC, ISO 8601). It becomes each source's new
   cursor. A source whose `cursor` is null has never been read: read its last
   7 days.

3. **Read each enabled source** through the person's connected accounts with
   `latchkey curl` (the `connect-external-service` skill). `latchkey services
   info <service>` shows whether one is connected; if not, or a read answers
   401 or 403, post `{"source": "<id>", "needs_connection": true}` to
   `$CRM/api/sync` and go on to the next source. Any other failure: post
   `{"source": "<id>", "error": "<one plain sentence>"}`.
   - **Gmail** (`google-gmail`): list
     `https://gmail.googleapis.com/gmail/v1/users/me/messages?q=after:<cursor as epoch seconds> -category:promotions -category:social -category:forums`
     (follow `nextPageToken`, at most 200 messages), then fetch each with
     `?format=full`. Skip anything automated: a `List-Unsubscribe` header, or a
     sender like `noreply@`, `notifications@`, a calendar invitation.
     The link to the original is
     `https://mail.google.com/mail/u/0/#all/<threadId>`.
   - **Google Calendar** (`google-calendar`): events on the primary calendar
     with `updatedMin=<cursor>`, `singleEvents=true`, from 7 days back to 30
     days ahead. Each event with an attendee from outside the workspace is a
     `meeting` at its start time; the link is its `htmlLink`.
   - **Slack** (`slack`): `search.messages` with `query=after:<cursor's day, minus one>`
     and `sort=timestamp`, keeping messages newer than the cursor. Each is a
     `message`; the link is its `permalink`. Slack rarely shows email
     addresses, so match deals by the names and companies people mention.
   - **Any other source**: read it the same way through its connected
     account, if there is one.

4. **Judge each item.** Leave out everything only among the workspace's own
   people and colleagues at the person's own company (their email domain).
   For each remaining item send:
   - `external_id` (its id in the source), `kind` (`email`, `message` or
     `meeting`), `at`, `title` (the subject or meeting name), `excerpt` (one or
     two plain lines of what it says, not quoted history or signatures), `url`;
   - `people`: the others on it, with `name` and `email`;
   - `raw`: the original record exactly as the source returned it;
   - `deal_ids`: deals it is about that their email addresses would not
     match (a name or company in a Slack message, a colleague of the deal's
     person writing in);
   - `updates`, only when the item says so plainly: `{"Stage": "Closed"}` for
     a signed contract, `{"Stage": "Lost"}` for a clear no, `{"Expected close":
     "YYYY-MM-DD"}` for a stated date. Use the stage names in the state's
     Stage field. When in doubt, send no update;
   - `lead`, only for an item matching no deal from someone who looks like a
     real prospect: asking about buying, pricing, a demo or a trial, or an
     introduction for a sale. Not newsletters, recruiters, vendors selling to
     the person, support requests, or friends. Give `name`, `email`,
     `company` and a one-line `reason`.

   Skip items that are about none of the deals and are not leads.

5. **Send each source's batch** (at most 50 items a request):

   ```bash
   curl -s -X POST "$CRM/api/sync" -H 'Content-Type: application/json' -d @/tmp/crm-batch.json
   ```

   with `{"source": "<id>", "cursor": "<the time from step 2>", "items": [...]}`.
   Send one batch even when nothing is new, so the app shows the source was
   checked. The app skips items it has seen, so a repeat is harmless.

6. **Finish** with one plain sentence, which is the run's summary: what each
   source's answer `note` said, like "Gmail: updated 2 deals, suggested 1 new
   lead. Google Calendar isn't connected yet."
