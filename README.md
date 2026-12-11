# Magic CRM

A shared sales CRM for your team that keeps itself up to date from your email, calendar and Slack.

<p align="center">
  <a href="https://studio.imbue.com/open?kind=app&amp;git_url=https://github.com/lauren-dash/magic-crm"><img alt="Open in Imbue Studio" height="64" src="https://img.shields.io/badge/Open%20in%20Imbue%20Studio-D8D1C0?style=for-the-badge"></a>
</p>

Or paste this into a workspace's chat:

    /install-app https://github.com/lauren-dash/magic-crm

<p align="center">
  <a href="media/magic-crm-demo.mp4"><img alt="Watch the demo" src="media/1-board-updates-itself.png" width="100%"></a>
  <br>
  <a href="media/magic-crm-demo.mp4">Watch the 24-second demo</a>
</p>

<p align="center">
  <img alt="The board by stage: each deal's Last contact moves forward on its own" src="media/1-board-updates-itself.png" width="49%">
  <img alt="A deal's history: an email from Gmail, with links to the original, moved the deal to Negotiation" src="media/2-every-change-has-a-source.png" width="49%">
</p>
<p align="center">
  <img alt="Suggested leads from new prospects, ready to add or dismiss" src="media/3-suggested-leads.png" width="49%">
  <img alt="All deals on a phone" src="media/4-on-your-phone.png" width="49%">
</p>

## Why you would want it

A CRM is only as good as the last time someone updated it. Magic CRM reads your inbox, calendar and Slack every
30 minutes, notes each conversation on the right deal and spots new prospects for you, so the list stays current
without anyone typing it in.

## How to use it

- **Board and tables.** The Pipeline board shows every deal by stage; drag a card to move it. Saved table views
  (All deals, My deals, High priority, Over $100k) sit beside it, and anyone can add their own with filters and
  sorting. Everyone sees the same list.
- **A page for each deal.** Open a deal to edit its fields, keep notes, leave comments and see a history of who
  changed what. Owners are picked from the people in your workspace.
- **Live together.** Edits from teammates appear within a couple of seconds, and you can see who else is looking
  at a deal.
- **Make it fit.** Add, rename or hide fields, and change the stages, from the app itself.
- **It keeps itself up to date.** Every 30 minutes (or when you press Check now) your agent reads what is new in
  each connected source and sends it to the app. When an email, meeting or message involves a deal's contact, it
  appears in that deal's history with a link to the original and a saved copy of it, and Last contact moves
  forward. Someone new asking about pricing or a demo shows up as a suggested lead you can accept or dismiss.
- **Choose your sources.** The Sources panel lists where the CRM looks. Gmail and Google Calendar are there to
  start; one that isn't connected yet shows "Not connected yet" with a Connect button, which has your agent walk
  you through signing in. Add Slack or another place from the same panel.
- **Bring in what you have.** Ask your agent to import deals once from Gmail, your calendar, a spreadsheet or
  another CRM.

For example: a prospect at a company on your board emails asking for a revised quote. On the next check, the
email appears in that deal's history with a one-line summary, Last contact changes to today, and you can open
the original from there.

The first time it runs, Magic CRM fills in ten made-up example deals so you can try it out. Clear example deals
removes them.

## What it needs

- **Runs inside an Imbue Studio workspace.** It uses the workspace's people, agent and scheduled checks.
- **Your connected accounts:** Gmail (read email) and Google Calendar (read events) to start, and Slack (search
  messages) if you add it. Your agent only reads them; it never sends, changes or deletes anything. Each one asks
  for your permission the first time.
- **A little AI usage.** The check runs every 30 minutes from the moment you install it. Each one is a short
  agent run that reads what is new and decides what it is about, so it uses a little AI. You can pause it in the
  Routines app.
- No API keys.

## Ideas for making it yours

- Rename the stages to match how your team sells, and add fields such as Region or Product.
- Add the other places you talk to customers, like Outlook, Zoom or HubSpot, from the Sources panel.
- Change how often the check runs, or teach it what counts as a lead for your business.
- Ask your agent for a weekly summary of deals that have gone quiet, built from Last contact.
- Add a saved view for deals expected to close this month.

## License

MIT
