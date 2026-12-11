// CRM: one shared list of deals, seen through saved views (a board by stage, or tables), each deal opening as a
// page of its own. Everything saves to the app's server; the page asks it for changes every couple of seconds, so
// other people's edits, and who is looking at what, show up on their own.
import {
  $,
  el,
  icon,
  mountIcons,
  openPop,
  closePop,
  openPopover,
  actionMenu,
  dropdown,
  datePicker,
  dialog,
  toast,
  note,
} from "/assets/kit.js";
import { dayDiff, formatDay, localDay, ago } from "/assets/dates.js";

// ---------- the shared state, as the server last sent it ----------
const S = { me: "owner", people: [], here: [], fields: [], deals: [], views: [], sources: [], suggestions: [], revision: "" };
// Who a change a connected source brought in is recorded as.
const MAGIC = "magic";
let current = new URLSearchParams(location.search).get("view") || "";
let openId = new URLSearchParams(location.search).get("deal") || null;
const CLIENT = Math.random().toString(36).slice(2, 12);
// A screen too narrow for a table: tables become a list of rows, and the board gets a strip of stages.
const NARROW = matchMedia("(max-width: 600px)");

const STAGE_COLORS = ["gray", "yellow", "orange", "purple", "green", "red", "blue"];
const TYPES = {
  title: { label: "Name", icon: "text" },
  text: { label: "Text", icon: "text" },
  number: { label: "Number", icon: "dollar" },
  money: { label: "Money", icon: "dollar" },
  select: { label: "Select", icon: "tag" },
  person: { label: "Person", icon: "user" },
  date: { label: "Date", icon: "calendar" },
  email: { label: "Email", icon: "mail" },
  phone: { label: "Phone", icon: "phone" },
  url: { label: "Link", icon: "link" },
  created: { label: "Created", icon: "clock" },
};

const field = (id) => S.fields.find((f) => f.id === id);
const stageField = () => field("stage") || { options: [] };
const view = () => S.views.find((v) => v.id === current) || S.views[0];
const dealById = (id) => S.deals.find((d) => d.id === id);
const val = (deal, id) => (id === "added" ? deal.created : deal.values[id]);
const nameOf = (deal) => deal.values.name || "Untitled deal";

// ---------- talking to the server ----------
async function api(method, path, body) {
  let response;
  try {
    response = await fetch(path, {
      method,
      headers: body === undefined ? {} : { "Content-Type": "application/json" },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch {
    note("Can't reach the Magic CRM right now. Your last change may not have saved.");
    throw new Error("offline");
  }
  const answer = await response.json().catch(() => ({}));
  if (!response.ok) {
    note(answer.detail || "That didn't save.");
    throw new Error(answer.detail || String(response.status));
  }
  return answer;
}

// Put a saved deal back in the list the page holds, and draw it.
function took(deal) {
  const index = S.deals.findIndex((d) => d.id === deal.id);
  if (deal.deleted_at) S.deals = S.deals.filter((d) => d.id !== deal.id);
  else if (index < 0) S.deals.push(deal);
  else S.deals[index] = deal;
  render();
  return deal;
}

// ---------- people ----------
const personOf = (key) => S.people.find((p) => p.key === key);
const personName = (key) => (key === S.me ? "You" : key === MAGIC ? "Magic CRM" : personOf(key)?.name || "Someone");
function avatar(key, small) {
  const p = personOf(key);
  if (!p) return el("span", { class: "faint" }, "No one");
  return el("span", { class: small ? "av sm" : "av", style: `--who:${p.color}`, title: p.name }, p.name[0].toUpperCase());
}
const person = (key) =>
  personOf(key) ? el("span", { class: "person" }, avatar(key, true), el("span", {}, personOf(key).name)) : el("span", { class: "faint" }, "No one");
// Who else has a deal open right now.
const viewersOf = (dealId) => S.here.filter((h) => h.deal === dealId && h.key !== S.me && personOf(h.key));

// ---------- formatting ----------
const money = (n) => (n == null || n === "" ? "" : "$" + Number(n).toLocaleString("en-US", { maximumFractionDigits: 2 }));
const short = (n) =>
  n >= 1000000 ? "$" + +(n / 1000000).toFixed(1) + "M" : n >= 1000 ? "$" + Math.round(n / 1000) + "k" : money(n);
const dotColor = (option) => `var(--stage-${option?.color || "gray"})`;
const createdDay = (deal) => localDay(new Date(deal.created));
function stageTag(value) {
  const option = stageField().options.find((o) => o.value === value);
  return el("span", { class: "stage" }, el("span", { class: "dot", style: `background:${dotColor(option)}` }), value || "None");
}
function contacted(day) {
  if (!day) return "Not contacted yet";
  const n = -dayDiff(day);
  return n <= 0 ? "Contacted today" : n === 1 ? "Contacted yesterday" : `Contacted ${n} days ago`;
}
function cell(f, deal) {
  const v = val(deal, f.id);
  if (f.id === "stage") return stageTag(v);
  if (f.type === "select") return v ? el("span", { class: v === "High" ? "badge high" : "badge" }, v) : "";
  if (f.type === "person") return v ? person(v) : "";
  if (f.type === "money") return money(v);
  if (f.type === "number") return v == null ? "" : String(v);
  if (f.type === "created") return formatDay(createdDay(deal));
  if (f.type === "date") return v ? formatDay(v) : "";
  if (f.type === "url" && v) return el("a", { href: v, target: "_blank", rel: "noopener", onclick: (e) => e.stopPropagation() }, v.replace(/^https?:\/\//, ""));
  return v || "";
}

// ---------- which deals a view shows, in what order ----------
function matches(deal, flt) {
  const f = field(flt.field);
  if (!f) return true;
  const v = val(deal, flt.field);
  if (flt.op === "over") return Number(v) > Number(flt.value);
  return v === (flt.value === "@me" ? S.me : flt.value);
}
function sortKey(f, deal) {
  const v = val(deal, f.id);
  if (v == null || v === "") return null;
  if (f.type === "select") return f.options.findIndex((o) => o.value === v);
  if (f.type === "person") return personOf(v)?.name.toLowerCase() || "";
  if (typeof v === "string") return v.toLowerCase();
  return v;
}
function shown(v) {
  let list = S.deals.filter((deal) => v.filters.every((flt) => matches(deal, flt)));
  const f = v.sort && field(v.sort.field);
  if (f) {
    const dir = v.sort.dir;
    list = [...list].sort((a, b) => {
      const x = sortKey(f, a);
      const y = sortKey(f, b);
      if (x === y) return 0;
      if (x === null) return 1; // empties last, whichever way
      if (y === null) return -1;
      return x > y ? dir : -dir;
    });
  }
  return list;
}

// ---------- the URL: which view and deal are showing, so a reload or a shared link lands in the same place ----------
const shell = () => (window.shellConnection && window.shellConnection.hasShell() ? window.shellConnection : null);
function syncUrl() {
  const params = new URLSearchParams();
  if (view() && view().id !== S.views[0]?.id) params.set("view", view().id);
  if (openId) params.set("deal", openId);
  const url = location.pathname + (params.size ? "?" + params : "");
  if (url !== location.pathname + location.search) history.replaceState(null, "", url);
  shell()?.location(url, document.title);
}

// ---------- header ----------
function renderHere() {
  const keys = [...new Set([S.me, ...S.here.map((h) => h.key)])].filter((key) => personOf(key));
  $("here").replaceChildren(...keys.map((key) => avatar(key)));
  $("here").title = "Here now: " + keys.map(personName).join(", ");
}

function renderTabs() {
  const tabs = S.views.map((v) =>
    el(
      "button",
      {
        class: "bare tab",
        type: "button",
        "data-view": v.id,
        "aria-current": v.id === view().id ? "page" : null,
        onclick: (e) => (v.id === view().id ? viewMenu(e.currentTarget, v) : go(v.id)),
      },
      icon(v.kind === "board" ? "board" : "table"),
      v.name,
    ),
  );
  const add = el(
    "button",
    { class: "bare tab add", type: "button", "aria-label": "New view", title: "New view", onclick: (e) => newView(e.currentTarget) },
    icon("plus"),
  );
  $("tabs").replaceChildren(...tabs, add);
  $("tabs").querySelector('[aria-current="page"]')?.scrollIntoView({ block: "nearest", inline: "nearest" });
}

function go(id) {
  current = id;
  closePop();
  render();
}

const saveView = (v, change) => {
  Object.assign(v, change);
  render();
  return api("PATCH", `/api/views/${v.id}`, change).catch(() => {});
};

function viewMenu(anchor, v) {
  actionMenu(anchor, {
    heading: v.name,
    items: [
      { label: "Rename", icon: "text", run: () => renameView(v) },
      { label: "Duplicate", icon: "layers", run: () => duplicateView(v) },
      S.views.length > 1 && { label: "Delete view", icon: "trash", run: () => removeView(v) },
    ].filter(Boolean),
  });
}
async function renameView(v) {
  const answer = await dialog({ title: "Rename view", input: v.name, confirmLabel: "Rename" });
  if (answer && answer.text.trim()) saveView(v, { name: answer.text.trim() });
}
async function duplicateView(v) {
  const { filters, sort, hidden, kind } = v;
  const made = await api("POST", "/api/views", { name: v.name + " copy", kind, filters, sort, hidden, after: v.id });
  S.views.splice(S.views.indexOf(v) + 1, 0, made);
  go(made.id);
}
async function removeView(v) {
  const answer = await dialog({ title: `Delete “${v.name}”?`, body: "Everyone loses this view. The deals stay.", confirmLabel: "Delete view", danger: true });
  if (!answer) return;
  S.views = S.views.filter((x) => x !== v);
  go(S.views[0].id);
  api("DELETE", `/api/views/${v.id}`).catch(() => {});
}
function newView(anchor) {
  actionMenu(anchor, {
    heading: "New view",
    items: [
      { label: "Board", icon: "board", run: () => addView("board") },
      { label: "Table", icon: "table", run: () => addView("table") },
    ],
  });
}
async function addView(kind) {
  const answer = await dialog({ title: "Name the view", input: kind === "board" ? "Board" : "Table", confirmLabel: "Add view" });
  if (!answer || !answer.text.trim()) return;
  const made = await api("POST", "/api/views", { name: answer.text.trim(), kind });
  S.views.push(made);
  go(made.id);
}

// ---------- filter and sort chips under the view bar ----------
function filterLabel(flt) {
  const f = field(flt.field);
  if (flt.op === "over") return `${f.name} over ${f.type === "money" ? short(flt.value) : flt.value}`;
  const what = f.type === "person" ? (flt.value === "@me" ? "me" : personOf(flt.value)?.name || "someone") : flt.value;
  return `${f.name} is ${what}`;
}
function renderFilters() {
  const v = view();
  const chips = v.filters
    .filter((flt) => field(flt.field))
    .map((flt) => {
      const label = filterLabel(flt);
      return el(
        "button",
        { class: "bare chipbtn", type: "button", "aria-label": `Remove filter: ${label}`, onclick: () => saveView(v, { filters: v.filters.filter((x) => x !== flt) }) },
        label,
        el("span", { class: "x" }, icon("x")),
      );
    });
  const by = v.sort && field(v.sort.field);
  if (by) {
    chips.push(
      el(
        "button",
        { class: "bare chipbtn", type: "button", "aria-label": "Remove sort", onclick: () => saveView(v, { sort: null }) },
        icon("sort"),
        `${by.name}, ${v.sort.dir < 0 ? "high to low" : "low to high"}`,
        el("span", { class: "x" }, icon("x")),
      ),
    );
  }
  if (S.suggestions.length)
    chips.unshift(
      el(
        "button",
        { class: "bare chipbtn suggested", type: "button", id: "suggestedbtn", onclick: (e) => reviewSuggestions(e.currentTarget) },
        icon("sparkles"),
        `${S.suggestions.length} suggested ${S.suggestions.length === 1 ? "lead" : "leads"}`,
      ),
    );
  if (S.deals.some((d) => d.sample))
    chips.push(el("button", { class: "bare chipbtn samples", type: "button", onclick: clearSamples }, "Clear example deals", el("span", { class: "x" }, icon("x"))));
  $("filters").replaceChildren(...chips);
}

async function clearSamples() {
  const answer = await dialog({
    title: "Clear the example deals?",
    body: "The ten deals the app came with go for everyone. Deals you added stay.",
    confirmLabel: "Clear them",
    danger: true,
  });
  if (!answer) return;
  const { ids } = await api("POST", "/api/samples/clear");
  S.deals = S.deals.filter((d) => !ids.includes(d.id));
  if (openId && ids.includes(openId)) openId = null;
  render();
}

function filterMenu(anchor) {
  const v = view();
  const pickable = S.fields.filter((f) => ["select", "person", "money", "number"].includes(f.type));
  actionMenu(anchor, {
    heading: "Show only deals where",
    items: pickable.map((f) => ({
      label: f.name,
      icon: TYPES[f.type].icon,
      run: () => (f.type === "money" || f.type === "number" ? overFilter(f) : valueMenu(f)),
    })),
  });
  async function overFilter(f) {
    const answer = await dialog({ title: `${f.name} over`, input: "50000", confirmLabel: "Add filter" });
    if (!answer) return;
    saveView(v, { filters: [...v.filters, { field: f.id, op: "over", value: Number(answer.text.replace(/[^0-9.]/g, "")) || 0 }] });
  }
  function valueMenu(f) {
    const options =
      f.type === "person"
        ? [{ value: "@me", label: "Me" }, ...S.people.filter((p) => p.key !== S.me).map((p) => ({ value: p.key, label: p.name }))]
        : f.options.map((o) => ({ value: o.value, label: o.value }));
    actionMenu(anchor, {
      heading: `${f.name} is`,
      items: options.map((o) => ({ label: o.label, run: () => saveView(v, { filters: [...v.filters, { field: f.id, op: "is", value: o.value }] }) })),
    });
  }
}

function sortMenu(anchor) {
  const v = view();
  actionMenu(anchor, {
    heading: "Sort by",
    items: S.fields.map((f) => ({
      label: f.name,
      icon: TYPES[f.type].icon,
      run: () => saveView(v, { sort: { field: f.id, dir: ["money", "number", "created"].includes(f.type) ? -1 : 1 } }),
    })),
  });
}

// The Fields menu stays open while you switch fields on and off, so you can see the view change behind it.
function fieldsMenu(anchor) {
  const v = view();
  const build = () =>
    el(
      "div",
      { class: "menu", role: "menu" },
      el("div", { class: "menu-label menu-heading" }, "Fields in this view"),
      S.fields
        .filter((f) => f.id !== "name" && !(v.kind === "board" && f.id === "stage"))
        .map((f) => {
          const on = !v.hidden.includes(f.id);
          return el(
            "button",
            {
              class: "bare menu-item",
              type: "button",
              role: "menuitemcheckbox",
              "aria-checked": String(on),
              onclick: () => {
                saveView(v, { hidden: on ? [...v.hidden, f.id] : v.hidden.filter((x) => x !== f.id) });
                box.replaceChildren(...(box.querySelector(".sheet-head") ? [box.querySelector(".sheet-head")] : []), build());
              },
            },
            icon(TYPES[f.type].icon),
            el("span", {}, f.name),
            el("span", { class: on ? "eye" : "eye faint" }, icon(on ? "eye" : "eyeoff")),
          );
        }),
      el("div", { class: "menu-sep" }),
      el("button", { class: "bare menu-item", type: "button", onclick: () => (closePop(), newField(anchor)) }, icon("plus"), el("span", {}, "New field")),
    );
  const box = openPop(anchor, build(), { title: "Fields" });
}

function newField(anchor, then) {
  const kinds = ["text", "number", "money", "select", "person", "date", "email", "phone", "url"];
  actionMenu(anchor, {
    heading: "New field",
    items: kinds.map((k) => ({
      label: TYPES[k].label,
      icon: TYPES[k].icon,
      run: async () => {
        const answer = await dialog({ title: `Name the ${TYPES[k].label.toLowerCase()} field`, input: "", confirmLabel: "Add field" });
        if (!answer || !answer.text.trim()) return;
        const made = await api("POST", "/api/fields", { name: answer.text.trim(), type: k });
        S.fields.push(made);
        toast(`Added “${made.name}” for everyone`);
        render();
        if (k === "select") optionsEditor(made);
        if (then) then();
      },
    })),
  });
}

// One field's menu, from a table's column header or a deal's property name.
function fieldMenu(anchor, f, { inTable } = {}) {
  const v = view();
  actionMenu(anchor, {
    heading: f.name,
    items: [
      inTable && { label: "Sort low to high", icon: "sort", run: () => saveView(v, { sort: { field: f.id, dir: 1 } }) },
      inTable && { label: "Sort high to low", icon: "sort", run: () => saveView(v, { sort: { field: f.id, dir: -1 } }) },
      { label: "Rename", icon: "text", run: () => renameField(f) },
      f.type === "select" && { label: f.id === "stage" ? "Edit stages" : "Edit options", icon: "tag", run: () => optionsEditor(f) },
      inTable && f.id !== "name" && { label: "Hide in this view", icon: "eyeoff", run: () => saveView(v, { hidden: [...v.hidden, f.id] }) },
      !f.builtin && { label: "Delete field", icon: "trash", run: () => deleteField(f) },
    ].filter(Boolean),
  });
}
async function renameField(f) {
  const answer = await dialog({ title: "Rename field", input: f.name, confirmLabel: "Rename" });
  if (!answer || !answer.text.trim()) return;
  f.name = answer.text.trim();
  render();
  api("PATCH", `/api/fields/${f.id}`, { name: f.name }).catch(() => {});
}
async function deleteField(f) {
  const answer = await dialog({ title: `Delete “${f.name}”?`, body: "It goes from every deal, for everyone.", confirmLabel: "Delete field", danger: true });
  if (!answer) return;
  S.fields = S.fields.filter((x) => x !== f);
  render();
  api("DELETE", `/api/fields/${f.id}`).catch(() => {});
}

// A select field's choices (the stages, for one): rename, recolour, reorder by deleting and adding, add.
function optionsEditor(f) {
  const rows = f.options.map((o) => ({ was: o.value, value: o.value, color: o.color }));
  const list = el("div", { class: "options" });
  const draw = () => {
    list.replaceChildren(
      ...rows.map((row, i) => {
        const swatch = el("button", {
          class: "bare swatch",
          type: "button",
          "aria-label": "Change colour",
          title: "Change colour",
          style: `background:var(--stage-${row.color})`,
          onclick: () => {
            row.color = STAGE_COLORS[(STAGE_COLORS.indexOf(row.color) + 1) % STAGE_COLORS.length];
            swatch.style.background = `var(--stage-${row.color})`;
          },
        });
        const input = el("input", { class: "field", type: "text", "aria-label": "Option name", value: row.value });
        input.addEventListener("input", () => (row.value = input.value));
        return el(
          "div",
          { class: "option-row" },
          swatch,
          input,
          el("button", { class: "bare iconbtn", type: "button", "aria-label": "Remove", title: "Remove", onclick: () => (rows.splice(i, 1), draw()) }, icon("x")),
        );
      }),
    );
  };
  draw();
  const add = el("button", { type: "button", "data-variant": "ghost", "data-size": "small", onclick: () => (rows.push({ was: null, value: "", color: "gray" }), draw(), list.lastChild.querySelector("input").focus()) }, icon("plus"), "Add option");
  const save = el("button", { type: "button", "data-variant": "primary", "data-size": "small", onclick: () => submit() }, "Save");
  const box = el("div", { class: "menu options-editor" }, el("div", { class: "menu-label menu-heading" }, f.id === "stage" ? "Stages" : f.name), list, el("div", { class: "options-foot" }, add, save));
  openPop(document.querySelector(`[data-field-anchor="${f.id}"]`) || $("fieldsbtn"), box, { title: f.id === "stage" ? "Stages" : f.name });
  async function submit() {
    const kept = rows.filter((row) => row.value.trim());
    const renamed = Object.fromEntries(kept.filter((row) => row.was && row.was !== row.value.trim()).map((row) => [row.was, row.value.trim()]));
    const saved = await api("PATCH", `/api/fields/${f.id}`, { options: kept.map((row) => ({ value: row.value.trim(), color: row.color })), renamed });
    closePop();
    Object.assign(f, saved);
    for (const deal of S.deals) if (renamed[deal.values[f.id]]) deal.values[f.id] = renamed[deal.values[f.id]];
    render();
  }
}

// ---------- the board ----------
let dragId = null;
function renderBoard(v) {
  const list = shown(v);
  const visible = (id) => !v.hidden.includes(id);
  const stages = stageField().options;
  const columns = stages.map((s) => {
    const inCol = list.filter((deal) => deal.values.stage === s.value);
    const total = inCol.reduce((sum, deal) => sum + (Number(deal.values.value) || 0), 0);
    const col = el(
      "section",
      { class: "col", "aria-label": s.value, "data-stage": s.value },
      el(
        "button",
        { class: "bare col-head", type: "button", "data-field-anchor": "stage", onclick: (e) => stageMenu(e.currentTarget, s) },
        el("span", { class: "dot", style: `background:${dotColor(s)}` }),
        s.value,
        el("span", { class: "n" }, String(inCol.length)),
        total ? el("span", { class: "sum" }, short(total)) : null,
      ),
      inCol.map((deal) => card(deal, visible)),
      el("button", { class: "addcard", type: "button", "data-variant": "ghost", "data-size": "small", "data-icon": "plus", onclick: () => newDeal(s.value) }, "New"),
    );
    col.addEventListener("dragover", (e) => {
      e.preventDefault();
      col.classList.add("over");
    });
    col.addEventListener("dragleave", () => col.classList.remove("over"));
    col.addEventListener("drop", (e) => {
      e.preventDefault();
      col.classList.remove("over");
      const deal = dealById(dragId);
      if (deal && deal.values.stage !== s.value) setValue(deal, "stage", s.value);
    });
    return col;
  });
  // Deals in no stage (or a stage someone deleted) still show, so nothing goes missing.
  const known = new Set(stages.map((s) => s.value));
  const stray = list.filter((deal) => !known.has(deal.values.stage));
  if (stray.length)
    columns.push(el("section", { class: "col" }, el("div", { class: "col-head" }, el("span", { class: "dot" }), "No stage", el("span", { class: "n" }, String(stray.length))), stray.map((deal) => card(deal, visible))));
  const board = el("div", { class: "board" }, columns);
  mountIcons(board);
  if (!NARROW.matches) return board;
  // On a phone the columns are a swipe apart: a strip of the stages, with counts, jumps to one.
  const strip = el(
    "div",
    { class: "stagebar" },
    stages.map((s) =>
      el(
        "button",
        {
          class: "bare stagepill",
          type: "button",
          "data-stage": s.value,
          onclick: () => {
            const col = board.querySelector(`.col[data-stage="${CSS.escape(s.value)}"]`);
            if (col) $("view").scrollTo({ left: col.offsetLeft - 12, behavior: "smooth" });
          },
        },
        el("span", { class: "dot", style: `background:${dotColor(s)}` }),
        s.value,
        el("span", { class: "n" }, String(list.filter((deal) => deal.values.stage === s.value).length)),
      ),
    ),
  );
  return el("div", { class: "boardwrap" }, strip, board);
}

function stageMenu(anchor, s) {
  actionMenu(anchor, {
    heading: s.value,
    items: [
      { label: "New deal here", icon: "plus", run: () => newDeal(s.value) },
      { label: "Edit stages", icon: "tag", run: () => optionsEditor(stageField()) },
    ],
  });
}

function card(deal, visible) {
  const viewer = viewersOf(deal.id)[0];
  const who = viewer && personOf(viewer.key);
  const node = el(
    "article",
    {
      class: "card",
      tabindex: "0",
      draggable: "true",
      "data-deal": deal.id,
      "aria-current": deal.id === openId ? "true" : null,
      "data-viewer": who ? who.name : null,
      style: who ? `--viewer:${who.color}` : null,
      onclick: () => openDeal(deal.id),
      onkeydown: (e) => e.key === "Enter" && openDeal(deal.id),
      ondragstart: () => ((dragId = deal.id), node.classList.add("dragging")),
      ondragend: () => node.classList.remove("dragging"),
    },
    el("div", { class: "card-title" }, nameOf(deal)),
    visible("company") && deal.values.company && el("div", { class: "card-sub" }, deal.values.company),
    el(
      "div",
      { class: "card-meta" },
      visible("value") && deal.values.value ? el("span", { class: "num" }, money(deal.values.value)) : null,
      visible("priority") && deal.values.priority ? el("span", { class: deal.values.priority === "High" ? "badge high" : "badge" }, deal.values.priority) : null,
      visible("owner") && deal.values.owner ? el("span", { class: "owner" }, avatar(deal.values.owner, true)) : null,
    ),
    visible("last_contact") && field("last_contact") && el("div", { class: "card-foot" }, contacted(deal.values.last_contact)),
    S.fields
      .filter((f) => !["name", "company", "stage", "value", "priority", "owner", "last_contact"].includes(f.id) && visible(f.id) && (val(deal, f.id) || f.type === "created"))
      .map((f) => el("div", { class: "card-foot" }, cell(f, deal))),
  );
  if (arrived.has(deal.id)) node.classList.add("arrived");
  return node;
}

// ---------- the table, and its phone form: a list ----------
function renderTable(v) {
  const list = shown(v);
  if (!list.length) return empty(v);
  if (NARROW.matches) return renderList(v, list);
  const cols = S.fields.filter((f) => f.id === "name" || !v.hidden.includes(f.id));
  const head = el(
    "tr",
    {},
    cols.map((f) =>
      el(
        "th",
        { class: f.type === "money" ? "money" : null },
        el("button", { class: "bare th", type: "button", "data-field-anchor": f.id, onclick: (e) => fieldMenu(e.currentTarget, f, { inTable: true }) }, icon(TYPES[f.type].icon), f.name),
      ),
    ),
    el("th", { class: "addcol" }, el("button", { class: "bare th", type: "button", "aria-label": "New field", title: "New field", onclick: (e) => newField(e.currentTarget) }, icon("plus"))),
  );
  const rows = list.map((deal) => {
    const viewer = viewersOf(deal.id)[0];
    return el(
      "tr",
      {
        tabindex: "0",
        "data-deal": deal.id,
        class: arrived.has(deal.id) ? "arrived" : null,
        "aria-current": deal.id === openId ? "true" : null,
        "data-viewer": viewer ? personOf(viewer.key).name : null,
        style: viewer ? `--viewer:${personOf(viewer.key).color}` : null,
        onkeydown: (e) => e.key === "Enter" && openDeal(deal.id),
      },
      cols.map((f) =>
        el(
          "td",
          {
            class: f.type === "money" ? "money" : null,
            onclick: (e) => (f.type === "select" || f.type === "person" ? (e.stopPropagation(), quickPick(e.currentTarget, deal, f)) : openDeal(deal.id)),
          },
          cell(f, deal),
        ),
      ),
      el("td", { class: "addcol" }),
    );
  });
  const total = list.reduce((sum, deal) => sum + (Number(deal.values.value) || 0), 0);
  const foot = el(
    "tr",
    {},
    cols.map((f, i) => el("td", { class: f.type === "money" ? "money" : null }, i === 0 ? `${list.length} ${list.length === 1 ? "deal" : "deals"}` : f.id === "value" ? money(total) : "")),
    el("td", { class: "addcol" }),
  );
  const add = el(
    "tr",
    { class: "newrow", onclick: () => newDeal() },
    el("td", {}, el("span", { class: "person" }, icon("plus"), "New deal")),
    cols.slice(1).map(() => el("td")),
    el("td", { class: "addcol" }),
  );
  return el("div", { class: "tablewrap" }, el("table", {}, el("thead", {}, head), el("tbody", {}, rows, add), el("tfoot", {}, foot)));
}

function renderList(v, list) {
  const visible = (id) => !v.hidden.includes(id);
  const total = list.reduce((sum, deal) => sum + (Number(deal.values.value) || 0), 0);
  const rows = list.map((deal) => {
    const viewer = viewersOf(deal.id)[0];
    const extra = S.fields.filter((f) => !["name", "company", "value", "stage", "owner"].includes(f.id) && visible(f.id) && val(deal, f.id) && f.type !== "created");
    return el(
      "button",
      {
        class: "bare row" + (arrived.has(deal.id) ? " arrived" : ""),
        type: "button",
        "data-deal": deal.id,
        "data-viewer": viewer ? personOf(viewer.key).name : null,
        style: viewer ? `--viewer:${personOf(viewer.key).color}` : null,
        onclick: () => openDeal(deal.id),
      },
      el(
        "span",
        { class: "row-top" },
        el("span", { class: "row-title" }, nameOf(deal)),
        visible("value") && deal.values.value ? el("span", { class: "num" }, money(deal.values.value)) : null,
      ),
      el(
        "span",
        { class: "row-meta" },
        visible("stage") ? stageTag(deal.values.stage) : null,
        visible("company") && deal.values.company ? el("span", {}, deal.values.company) : null,
        ...extra.slice(0, 2).map((f) => el("span", {}, f.id === "last_contact" ? contacted(val(deal, f.id)) : cell(f, deal))),
        visible("owner") && deal.values.owner ? el("span", { class: "row-owner" }, avatar(deal.values.owner, true)) : null,
      ),
    );
  });
  return el(
    "div",
    { class: "list" },
    el("div", { class: "list-sum" }, `${list.length} ${list.length === 1 ? "deal" : "deals"}`, total ? " · " + money(total) : ""),
    rows,
  );
}

function empty(v) {
  return el(
    "div",
    { class: "empty" },
    el("p", {}, v.filters.length ? "No deals match this view." : "No deals yet."),
    el("button", { type: "button", "data-size": "small", onclick: () => newDeal() }, icon("plus"), "New deal"),
  );
}

// Change a stage, priority or owner straight from its cell, as in a spreadsheet.
function quickPick(anchor, deal, f) {
  const options = f.type === "person" ? S.people.map((p) => ({ value: p.key, label: p.name })) : f.options.map((o) => ({ value: o.value, label: o.value }));
  actionMenu(anchor, { heading: f.name, items: options.map((o) => ({ label: o.label, run: () => setValue(deal, f.id, o.value) })) });
}

// ---------- drawing ----------
// A redraw from someone else's change waits while you have a menu or dialog open, and the deal page is not redrawn
// while you are typing in it, so nothing is pulled out from under you; both catch up as soon as you are done.
let waiting = false;
let panelStale = false;
const busy = () => !!openPopover() || !!document.querySelector(".dialog-scrim");
const typingInPanel = () => {
  const at = document.activeElement;
  return !!at && $("panel").contains(at) && at.matches("input, textarea, [contenteditable]");
};

function render() {
  if (!S.views.length) return;
  if (!S.views.some((v) => v.id === current)) current = S.views[0].id;
  if (openId && !dealById(openId)) closeDeal(true);
  document.body.classList.toggle("panel-open", !!openId);
  renderHere();
  renderTabs();
  renderFilters();
  renderView();
  if (openId && typingInPanel()) panelStale = true;
  else if (openId) redrawPanel();
  syncUrl();
  waiting = false;
}
function renderView() {
  const v = view();
  const scroller = $("view");
  const keep = [scroller.scrollLeft, scroller.scrollTop, scroller.querySelector(".board")?.scrollLeft];
  scroller.replaceChildren(v.kind === "board" ? renderBoard(v) : renderTable(v));
  [scroller.scrollLeft, scroller.scrollTop] = keep;
  const board = scroller.querySelector(".board");
  if (board && keep[2] != null) board.scrollLeft = keep[2];
  markStage();
}
// On a phone, the stage strip marks the column in view as you swipe.
function markStage() {
  const pills = [...document.querySelectorAll(".stagepill")];
  if (!pills.length) return;
  const cols = [...document.querySelectorAll(".board .col[data-stage]")];
  const left = $("view").scrollLeft + 40;
  const at = cols.filter((col) => col.offsetLeft <= left).pop() || cols[0];
  const strip = pills[0].parentElement;
  for (const pill of pills) {
    const on = at && pill.dataset.stage === at.dataset.stage;
    pill.toggleAttribute("aria-current", on);
    // Scroll the strip alone: scrollIntoView would also drag the board back under it.
    if (on && (pill.offsetLeft < strip.scrollLeft || pill.offsetLeft + pill.offsetWidth > strip.scrollLeft + strip.clientWidth))
      strip.scrollLeft = pill.offsetLeft - 12;
  }
}
$("view").addEventListener("scroll", () => requestAnimationFrame(markStage), { passive: true });
NARROW.addEventListener("change", () => render());

// ---------- changing a deal: saved at once, in its history, and pushed to everyone ----------
function setValue(deal, id, value, { quiet } = {}) {
  const f = field(id);
  const before = deal.values[id] ?? null;
  if (before === value) return;
  deal.values = { ...deal.values, [id]: value };
  render();
  api("PATCH", `/api/deals/${deal.id}`, { values: { [id]: value } }).then(took, () => {});
  if (quiet || !(id === "stage" || id === "owner")) return;
  const shownValue = f.type === "person" ? personOf(value)?.name || "no one" : value;
  toast(`Moved ${nameOf(deal)} to ${shownValue}`, () => setValue(deal, id, before, { quiet: true }));
}

async function newDeal(stage) {
  const v = view();
  // A deal added in a filtered view starts out matching it, so it doesn't vanish the moment it's made.
  const values = {};
  for (const flt of v.filters) if (flt.op === "is") values[flt.field] = flt.value === "@me" ? S.me : flt.value;
  if (stage) values.stage = stage;
  if (!("owner" in values) && field("owner")) values.owner = S.me;
  values.name = "";
  const deal = took(await api("POST", "/api/deals", { values }));
  openDeal(deal.id);
  const title = $("panel").querySelector(".deal-title");
  title.textContent = "";
  title.focus();
}

// ---------- the deal page ----------
function openDeal(id) {
  if ($("panel").contains(document.activeElement)) document.activeElement.blur();
  openId = id;
  render();
  $("panel").querySelector(".panel-body").scrollTop = 0;
  beat();
}
function closeDeal(quiet) {
  const was = openId;
  openId = null;
  document.body.classList.remove("panel-open");
  if (quiet) return;
  render();
  document.querySelector(`[data-deal="${was}"]`)?.focus({ preventScroll: true });
  beat();
}

function input(deal, f, attrs = {}) {
  const value = deal.values[f.id];
  const node = el("input", { class: "field", type: attrs.type || "text", "aria-label": f.name, placeholder: "Empty", ...attrs });
  node.value = f.type === "money" ? (value != null ? money(value) : "") : value ?? "";
  node.addEventListener("change", () => {
    const raw = node.value.trim();
    const next = f.type === "money" || f.type === "number" ? (raw ? Number(raw.replace(/[^0-9.-]/g, "")) || 0 : null) : raw || null;
    setValue(deal, f.id, next);
  });
  node.addEventListener("keydown", (e) => e.key === "Enter" && node.blur());
  return node;
}

function control(deal, f) {
  const value = deal.values[f.id] ?? null;
  if (f.type === "select")
    return dropdown({
      label: f.name,
      options: [...f.options.map((o) => ({ value: o.value, label: o.value, dot: dotColor(o) })), ...(f.builtin ? [] : [{ value: null, label: "None" }])],
      value,
      onChange: (next) => setValue(deal, f.id, next),
    });
  if (f.type === "person")
    return dropdown({
      label: f.name,
      options: [...S.people.map((p) => ({ value: p.key, label: p.key === S.me ? `${p.name} (you)` : p.name, dot: p.color })), { value: null, label: "No one" }],
      value,
      onChange: (next) => setValue(deal, f.id, next),
    });
  if (f.type === "date") return datePicker({ value, label: value ? formatDay(value) : "", onChange: (next) => setValue(deal, f.id, next) });
  if (f.type === "created") return el("div", { class: "readonly" }, formatDay(createdDay(deal)));
  if (f.type === "email") return input(deal, f, { type: "email", inputmode: "email", autocomplete: "off" });
  if (f.type === "phone") return input(deal, f, { type: "tel", inputmode: "tel", autocomplete: "off" });
  if (f.type === "url") return input(deal, f, { type: "url", inputmode: "url", autocomplete: "off" });
  if (f.type === "money" || f.type === "number") return input(deal, f, { inputmode: "decimal" });
  return input(deal, f);
}

const SOURCE_ICONS = { gmail: "mail", google_calendar: "calendar", slack: "chat", other: "inbox" };
const KIND_WORDS = { email: "Email", message: "Message", meeting: "Meeting" };
const glyphFor = (label) => SOURCE_ICONS[S.sources.find((src) => src.label === label)?.kind] || (label === "Google Calendar" ? "calendar" : label === "Gmail" ? "mail" : "inbox");
const magicMark = (label) => el("span", { class: "av magic", title: label || "Magic CRM" }, icon(label ? glyphFor(label) : "wand"));

// An email, message or meeting a connected source brought in: what it was, a line of it, and links to the original.
function signalItem(item) {
  const links = el(
    "div",
    { class: "when" },
    `${item.source} · ${ago(item.at)}`,
    item.url && el("a", { href: item.url, target: "_blank", rel: "noopener" }, "Open"),
    item.raw_id && el("a", { href: `/raw/${item.raw_id}`, target: "_blank", rel: "noopener" }, "Original"),
  );
  return el(
    "li",
    { class: "signal" },
    magicMark(item.source),
    el(
      "div",
      {},
      el("div", {}, el("b", {}, `${KIND_WORDS[item.field] || "From " + item.source}`), item.title ? `: ${item.title}` : ""),
      item.text && el("div", { class: "said excerpt" }, item.text),
      links,
    ),
  );
}

function activityItem(item) {
  if (item.kind === "signal") return signalItem(item);
  const name = personName(item.who);
  const when = el("div", { class: "when", title: new Date(item.at).toLocaleString() }, ago(item.at));
  const line =
    item.kind === "comment"
      ? [el("div", {}, el("b", {}, name)), el("div", { class: "said" }, item.text)]
      : item.kind === "created"
        ? [el("div", { class: "change" }, el("b", {}, name), " added this deal")]
        : item.kind === "imported"
          ? [el("div", { class: "change" }, el("b", {}, name), ` brought this in from ${item.text || "elsewhere"}`)]
          : item.kind === "contact"
            ? [el("div", { class: "change" }, el("b", {}, name), " logged a contact")]
            : [el("div", { class: "change" }, el("b", {}, name), ` changed ${item.field} from ${item.before} to `, el("b", {}, item.after))];
  const mark = item.who === MAGIC ? magicMark() : personOf(item.who) ? avatar(item.who) : el("span", { class: "av", style: "--who:var(--neutral-8)" }, "?");
  return el("li", {}, mark, el("div", {}, ...line, when));
}

// Redraw the deal page, keeping focus (and the scroll) where it was.
function redrawPanel() {
  const at = document.activeElement?.closest?.("#panel [data-field]")?.dataset.field;
  const body = $("panel").querySelector(".panel-body");
  const scroll = body && body.dataset.deal === openId ? body.scrollTop : 0;
  renderPanel();
  const fresh = $("panel").querySelector(".panel-body");
  if (fresh) fresh.scrollTop = scroll;
  if (at) $("panel").querySelector(`[data-field="${at}"] input, [data-field="${at}"] button`)?.focus({ preventScroll: true });
}

let notesTimer = null;
function renderPanel() {
  const deal = dealById(openId);
  if (!deal) return closeDeal();
  const others = viewersOf(deal.id);
  const title = el("div", { class: "deal-title", contenteditable: "plaintext-only", role: "textbox", "aria-label": "Deal name", "data-placeholder": "Untitled deal", spellcheck: "false" });
  title.textContent = deal.values.name || "";
  title.addEventListener("keydown", (e) => e.key === "Enter" && (e.preventDefault(), title.blur()));
  title.addEventListener("blur", () => {
    const name = title.textContent.trim() || "Untitled deal";
    if (name !== deal.values.name) setValue(deal, "name", name);
  });

  const notes = el("textarea", { "aria-label": "Notes", placeholder: "Add notes", rows: "3" });
  notes.value = deal.notes;
  const saveNotes = () => {
    clearTimeout(notesTimer);
    if (notes.value === deal.notes) return;
    deal.notes = notes.value;
    api("PATCH", `/api/deals/${deal.id}`, { notes: notes.value }).catch(() => {});
  };
  notes.addEventListener("input", () => {
    clearTimeout(notesTimer);
    notesTimer = setTimeout(saveNotes, 800);
  });
  notes.addEventListener("blur", saveNotes);

  const comment = el("input", { class: "field", type: "text", placeholder: "Add a comment", "aria-label": "Add a comment", enterkeyhint: "send" });
  const post = async () => {
    const text = comment.value.trim();
    if (!text) return;
    comment.value = "";
    comment.blur();
    took(await api("POST", `/api/deals/${deal.id}/comments`, { text }));
  };
  comment.addEventListener("keydown", (e) => e.key === "Enter" && post());

  const editing = (fieldId) => others.find((h) => h.field === fieldId);
  const props = S.fields
    .filter((f) => f.id !== "name")
    .flatMap((f) => {
      const who = editing(f.id);
      return [
        el("button", { class: "bare k", type: "button", "data-field-anchor": f.id, onclick: (e) => fieldMenu(e.currentTarget, f) }, icon(TYPES[f.type].icon), el("span", {}, f.name)),
        el(
          "div",
          { class: "v", "data-field": f.id, "data-editor": who ? personOf(who.key).name : null, style: who ? `--viewer:${personOf(who.key).color}` : null },
          control(deal, f),
        ),
      ];
    });

  const source = deal.source;
  const panel = $("panel");
  panel.replaceChildren(
    el(
      "div",
      { class: "panel-head" },
      el("button", { class: "bare back", type: "button", onclick: () => closeDeal() }, icon("left"), "Deals"),
      el(
        "div",
        { class: "here", title: others.length ? others.map((h) => personOf(h.key).name).join(", ") + " here too" : "Only you" },
        [S.me, ...others.map((h) => h.key)].filter(personOf).map((key) => avatar(key, true)),
      ),
      el(
        "button",
        {
          class: "bare iconbtn",
          type: "button",
          "aria-label": "More",
          title: "More",
          onclick: (e) =>
            actionMenu(e.currentTarget, {
              items: [
                { label: "Copy link", icon: "link", run: () => copyLink() },
                {
                  label: "Delete deal",
                  icon: "trash",
                  run: async () => {
                    S.deals = S.deals.filter((x) => x.id !== deal.id);
                    closeDeal();
                    await api("DELETE", `/api/deals/${deal.id}`);
                    toast(`Deleted ${nameOf(deal)}`, async () => took(await api("POST", `/api/deals/${deal.id}/restore`)));
                  },
                },
              ],
            }),
        },
        icon("more"),
      ),
      el("button", { class: "bare iconbtn close", type: "button", "aria-label": "Close", title: "Close", onclick: () => closeDeal() }, icon("x")),
    ),
    el(
      "div",
      { class: "panel-body", "data-deal": deal.id },
      title,
      el(
        "div",
        { class: "deal-actions" },
        el(
          "button",
          {
            type: "button",
            "data-size": "small",
            onclick: async () => {
              const before = deal.values.last_contact ?? null;
              const saved = took(await api("POST", `/api/deals/${deal.id}/contact`, { today: localDay() }));
              toast(`Logged a contact with ${nameOf(saved)}`, () => setValue(saved, "last_contact", before, { quiet: true }));
            },
          },
          icon("check"),
          "Log contact",
        ),
        deal.values.email && el("a", { class: "btn", "data-size": "small", href: "mailto:" + deal.values.email }, icon("mail"), "Email"),
        deal.values.phone && el("a", { class: "btn", "data-size": "small", href: "tel:" + deal.values.phone.replace(/[^0-9+]/g, "") }, icon("phone"), "Call"),
        source &&
          (source.url
            ? el("a", { class: "btn source", "data-size": "small", "data-variant": "ghost", href: source.url, target: "_blank", rel: "noopener" }, icon("external"), `From ${source.label}`)
            : el("span", { class: "source faint" }, `From ${source.label}`)),
      ),
      el("div", { class: "props" }, props, el("button", { class: "addfield", type: "button", "data-variant": "ghost", "data-size": "small", onclick: (e) => newField(e.currentTarget) }, icon("plus"), "Add a field")),
      el("div", { class: "sec" }, el("h2", {}, "Notes"), notes),
      el(
        "div",
        { class: "sec" },
        el("h2", {}, "Activity"),
        el("div", { class: "comment" }, comment, el("button", { type: "button", onclick: post }, "Comment")),
        el("ul", { class: "activity" }, deal.activity.map(activityItem)),
      ),
    ),
  );
  mountIcons(panel);
}

async function copyLink() {
  const url = location.href;
  try {
    await navigator.clipboard.writeText(url);
    toast("Link copied");
  } catch {
    await dialog({ title: "Link to this deal", input: url, confirmLabel: "Done" });
  }
}

// Say which field you are in, so others see you editing it.
let editingField = null;
$("panel").addEventListener("focusin", (e) => {
  const holder = e.target.closest("[data-field]");
  const next = holder ? holder.dataset.field : e.target.matches(".deal-title") ? "name" : null;
  if (next !== editingField) ((editingField = next), beat());
});
$("panel").addEventListener("focusout", () =>
  setTimeout(() => {
    if (!$("panel").contains(document.activeElement) && editingField) ((editingField = null), beat());
    // Done typing: catch the deal page up, keeping focus on the field you moved to.
    if (panelStale && openId && !typingInPanel()) {
      panelStale = false;
      redrawPanel();
    }
  }),
);

// ---------- the header buttons: the agent does the connecting ----------
const OUTSIDE_STUDIO = "Open this app inside Imbue Studio to use your agent.";
function draftForAgent(text) {
  if (!shell()) return note(OUTSIDE_STUDIO);
  shell().draftText(text);
  toast("It's in your chat box. Edit it if you like, then send.");
}
// Each import is a request for the agent, which finds the deals and adds them through this app's API with their
// source set, so the app itself holds no connection to any of them.
const importRequest = (find, from, original) =>
  `${find} Show me what you find, then add the ones I confirm as deals in my Magic CRM app, each marked as from ${from} with a link back to its ${original}. Fill in the name, company, email and anything else you can tell. Skip anyone already in the Magic CRM.`;
const SOURCES = [
  ["Gmail", "mail", importRequest("Look through my recent Gmail for people I'm talking to about buying from us: leads, prospects, customers.", "Gmail", "email thread")],
  ["Google Calendar", "calendar", importRequest("Look at my Google Calendar for the last month and the next two weeks for sales calls and meetings with people outside my company.", "Google Calendar", "event")],
  ["A spreadsheet", "table", "I want to bring deals into my Magic CRM app from a spreadsheet. Ask me for it (a file, or a Google Sheets link). Match its columns to the Magic CRM's fields, adding fields for any that don't fit, show me what you'll add, then add the rows I confirm, each marked as from that spreadsheet with a link back to it. Skip anyone already in the Magic CRM."],
  ["Notion", "note", importRequest("Find the deals, leads or contacts I keep in Notion.", "Notion", "page")],
  ["Somewhere else", "more", "I want to bring deals into my Magic CRM app from somewhere else. Ask me where they are now (another CRM like HubSpot, Salesforce or Pipedrive, a document, or a list I paste in). Then show me what you find and add the ones I confirm, each marked with where it came from and a link back if there is one. Skip anyone already in the Magic CRM."],
];
const IDEAS = [
  ["Get a weekly summary", "Every Monday morning, send me a summary of my Magic CRM: deals that moved last week, deals with no contact in two weeks, and what's expected to close this month."],
  ["Remind me to follow up", "Remind me when a deal I own in my Magic CRM app has had no contact for 10 days."],
  ["Track something else", "Change my Magic CRM app so it tracks "],
  ["Change how it looks", "Change how my Magic CRM app looks: "],
  ["Something else", "In my Magic CRM app, I'd like to "],
];
function importMenu(anchor) {
  actionMenu(anchor, { heading: "Ask your agent to bring in deals from", items: SOURCES.map(([label, glyph, request]) => ({ label, icon: glyph, run: () => draftForAgent(request) })) });
}
// ---------- Sources: where the CRM keeps itself up to date from ----------
// A regular check (every 30 minutes) has an agent read each source switched on and send what it finds here. The
// app holds no account of its own: connecting one is a request for the agent, which uses the person's connected
// accounts.
const connectRequest = (label) =>
  `Connect my ${label} to my Magic CRM app so it keeps itself up to date from it. Use my connected ${label} account, or ask me to sign in if there isn't one, then run the Magic CRM check once to confirm it works.`;
const MORE_SOURCES = [
  ["Slack", "slack", "chat"],
  ["Outlook", "other", "mail"],
  ["Zoom", "other", "inbox"],
  ["HubSpot", "other", "inbox"],
];
function checkedLine(src) {
  if (!src.enabled) return "Off";
  if (src.status === "needs_connection") return "Not connected yet";
  if (src.status === "new" || !src.last_checked) return "Not checked yet";
  return `Checked ${ago(src.last_checked)} · ${src.note || "Nothing new"}`;
}
function sourcesPanel(anchor) {
  const build = () =>
    el(
      "div",
      { class: "menu sources" },
      el("div", { class: "menu-label menu-heading" }, "Keeps itself up to date from"),
      S.sources.map((src) =>
        el(
          "div",
          { class: "source-row", "data-source": src.id },
          el("span", { class: "source-icon" }, icon(SOURCE_ICONS[src.kind] || "inbox")),
          el(
            "span",
            { class: "source-text" },
            el("span", { class: "source-name" }, src.label),
            el("span", { class: src.status === "needs_connection" || src.status === "error" ? "source-note warn" : "source-note" }, src.status === "error" ? src.note : checkedLine(src)),
          ),
          src.status === "needs_connection" || src.status === "error"
            ? el("button", { type: "button", "data-size": "small", onclick: () => (closePop(), draftForAgent(connectRequest(src.label))) }, "Connect")
            : null,
          el("button", {
            class: "bare switch",
            type: "button",
            role: "switch",
            "aria-checked": String(src.enabled),
            "aria-label": `Use ${src.label}`,
            onclick: async () => {
              src.enabled = !src.enabled;
              box.replaceChildren(...keepHead(), build());
              await api("PATCH", `/api/sources/${src.id}`, { enabled: src.enabled }).catch(() => {});
            },
          }),
        ),
      ),
      el("div", { class: "menu-sep" }),
      el(
        "div",
        { class: "sources-foot" },
        el("button", { type: "button", "data-size": "small", onclick: (e) => connectMenu(e.currentTarget) }, icon("plus"), "Connect another"),
        el("button", { type: "button", "data-size": "small", "data-variant": "ghost", onclick: checkNow }, icon("repeat"), "Check now"),
      ),
      el("button", { class: "bare menu-item", type: "button", onclick: (e) => importMenu(e.currentTarget) }, icon("inbox"), el("span", {}, "Import a list once")),
    );
  const keepHead = () => (box.querySelector(".sheet-head") ? [box.querySelector(".sheet-head")] : []);
  const box = openPop(anchor, build(), { title: "Sources" });
  sourcesOpen = () => box.isConnected && box.replaceChildren(...keepHead(), build());
}
let sourcesOpen = () => false;
function connectMenu(anchor) {
  const have = new Set(S.sources.map((src) => src.label));
  const choices = [
    ...[["Gmail", "gmail", "mail"], ["Google Calendar", "google_calendar", "calendar"], ...MORE_SOURCES].filter(([label]) => !have.has(label)),
  ];
  actionMenu(anchor, {
    heading: "Connect",
    items: [
      ...choices.map(([label, kind, glyph]) => ({ label, icon: glyph, run: () => connectSource(label, kind) })),
      {
        label: "Something else",
        icon: "more",
        run: () =>
          draftForAgent(
            "I want my Magic CRM app to keep itself up to date from another place I talk to customers. Ask me which one, connect it using my connected accounts, add it to the CRM's sources, and run the Magic CRM check once to confirm it works.",
          ),
      },
    ],
  });
}
async function connectSource(label, kind) {
  const made = await api("POST", "/api/sources", { kind, label });
  S.sources.push(made);
  render();
  draftForAgent(connectRequest(label));
}
async function checkNow() {
  const { started } = await api("POST", "/api/sources/check");
  closePop();
  toast(started ? "Checking your sources now. Updates show up here as they come in." : "A check is already running.");
}

// ---------- Suggested leads: new people a source found, for someone to add or dismiss ----------
function reviewSuggestions(anchor) {
  const build = () =>
    el(
      "div",
      { class: "menu suggestions" },
      el("div", { class: "menu-label menu-heading" }, "Suggested by your sources"),
      S.suggestions.length ? null : el("div", { class: "menu-label" }, "All reviewed."),
      S.suggestions.map((sug) =>
        el(
          "div",
          { class: "suggestion", "data-suggestion": sug.id },
          el("div", { class: "sug-name" }, sug.lead.name, sug.lead.company ? el("span", { class: "faint" }, ` · ${sug.lead.company}`) : null),
          sug.lead.reason && el("div", { class: "sug-reason" }, sug.lead.reason),
          el(
            "div",
            { class: "when" },
            `${sug.source}${sug.title ? ": " + sug.title : ""} · ${ago(sug.at)}`,
            sug.raw_id && el("a", { href: `/raw/${sug.raw_id}`, target: "_blank", rel: "noopener" }, "Original"),
          ),
          el(
            "div",
            { class: "sug-actions" },
            el("button", { type: "button", "data-size": "small", "data-variant": "primary", onclick: () => decide(sug, true) }, icon("plus"), "Add deal"),
            el("button", { type: "button", "data-size": "small", "data-variant": "ghost", onclick: () => decide(sug, false) }, "Dismiss"),
          ),
        ),
      ),
    );
  const keepHead = () => (box.querySelector(".sheet-head") ? [box.querySelector(".sheet-head")] : []);
  const box = openPop(anchor, build(), { title: "Suggested leads" });
  async function decide(sug, accept) {
    S.suggestions = S.suggestions.filter((x) => x.id !== sug.id);
    box.replaceChildren(...keepHead(), build());
    mountIcons(box);
    if (accept) {
      const deal = took(await api("POST", `/api/suggestions/${sug.id}/accept`));
      toast(`Added ${nameOf(deal)}`);
    } else {
      api("POST", `/api/suggestions/${sug.id}/dismiss`).catch(() => {});
      renderFilters();
    }
    if (!S.suggestions.length) closePop();
  }
}

function makeItYours(anchor) {
  actionMenu(anchor, { heading: "Ask your agent to change this app", items: IDEAS.map(([label, text]) => ({ label, run: () => draftForAgent(text) })) });
}
$("sourcesbtn").addEventListener("click", (e) => sourcesPanel(e.currentTarget));
$("makeityours").addEventListener("click", (e) => makeItYours(e.currentTarget));
$("morebtn").addEventListener("click", (e) =>
  actionMenu(e.currentTarget, {
    items: [
      { label: "Sources", icon: "inbox", run: () => sourcesPanel($("morebtn")) },
      S.suggestions.length && { label: `${S.suggestions.length} suggested ${S.suggestions.length === 1 ? "lead" : "leads"}`, icon: "sparkles", run: () => reviewSuggestions($("morebtn")) },
      { label: "Make it yours", icon: "wand", run: () => makeItYours($("morebtn")) },
      S.deals.some((d) => d.sample) && { label: "Clear example deals", icon: "trash", run: clearSamples },
    ].filter(Boolean),
  }),
);
$("filterbtn").addEventListener("click", (e) => filterMenu(e.currentTarget));
$("sortbtn").addEventListener("click", (e) => sortMenu(e.currentTarget));
$("fieldsbtn").addEventListener("click", (e) => fieldsMenu(e.currentTarget));
$("newdeal").addEventListener("click", () => newDeal());
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && openId && !openPopover() && !document.querySelector(".dialog-scrim")) closeDeal();
});

// ---------- staying current: changes and who is here, every couple of seconds ----------
const arrived = new Set();
function apply(fresh) {
  const before = new Map(S.deals.map((d) => [d.id, d.updated]));
  const hereChanged = JSON.stringify(fresh.here) !== JSON.stringify(S.here);
  S.here = fresh.here;
  S.me = fresh.me;
  if (fresh.unchanged) {
    if (hereChanged && !busy()) render();
    else if (hereChanged) waiting = true;
    return;
  }
  const first = !S.revision;
  const { revision, people, fields, deals, views, sources, suggestions } = fresh;
  Object.assign(S, { revision, people, fields, deals, views, sources, suggestions });
  // Someone else's change flashes the deal it touched.
  if (!first)
    for (const deal of S.deals)
      if (before.get(deal.id) !== deal.updated && deal.activity[0] && deal.activity[0].who !== S.me) {
        arrived.add(deal.id);
        setTimeout(() => arrived.delete(deal.id), 1600);
      }
  sourcesOpen();
  if (busy()) waiting = true;
  else render();
}

let polling = null;
let inFlight = false;
async function poll() {
  clearTimeout(polling);
  if (inFlight) return;
  inFlight = true;
  try {
    const response = await fetch(`/api/state?since=${encodeURIComponent(S.revision)}&today=${localDay()}`);
    if (response.ok) apply(await response.json());
  } catch {
    // Offline for a moment: the next poll catches up.
  }
  inFlight = false;
  if (waiting && !busy()) render();
  polling = setTimeout(poll, document.hidden ? 15000 : 2000);
}
let lastBeat = 0;
async function beat() {
  lastBeat = Date.now();
  try {
    const response = await fetch(`/api/presence?since=${encodeURIComponent(S.revision)}`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ client: CLIENT, deal: openId, field: editingField }),
    });
    if (response.ok) apply(await response.json());
  } catch {
    // The next heartbeat says it again.
  }
}
setInterval(() => !document.hidden && Date.now() - lastBeat > 8000 && beat(), 2000);
document.addEventListener("visibilitychange", () => !document.hidden && (beat(), poll()));

mountIcons();
await poll();
beat();
