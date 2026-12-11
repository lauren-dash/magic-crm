// Copied from the To-do app (same family, same look), with the CRM's extra icons added.
// The app's building blocks, drawn from the design system: icons, a dropdown, a calendar, dialogs, menus,
// tooltips, the toast and the error banner. Nothing here knows about tasks, so any page can reuse it.
//
// The browser's own select, date picker, prompt and tooltip all draw in the operating system's look, which is
// why each is built here instead.

import { addDays, atNoon, formatDay, localDay } from "/assets/dates.js";

// ---------- icons (one stroke set, drawn inline) ----------
const ICONS = {
  board: '<rect x="3" y="4" width="5" height="16" rx="1.5"/><rect x="10" y="4" width="5" height="11" rx="1.5"/><rect x="17" y="4" width="4" height="7" rx="1.5"/>',
  table: '<rect x="3" y="4" width="18" height="16" rx="2"/><path d="M3 10h18M3 15h18M9 4v16"/>',
  filter: '<path d="M4 6h16M7 12h10M10 18h4"/>',
  sort: '<path d="M7 4v16M4 17l3 3 3-3M17 20V4M14 7l3-3 3 3"/>',
  fields: '<path d="M4 6h10M4 12h16M4 18h7"/><circle cx="18" cy="6" r="2"/><circle cx="15" cy="18" r="2"/>',
  user: '<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
  phone: '<path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
  dollar: '<path d="M12 3v18M16 7.5C16 6 14.2 5 12 5S8 6 8 8s2 2.7 4 3.2 4 1.3 4 3.3-1.8 3-4 3-4-1-4-2.5"/>',
  text: '<path d="M5 6h14M12 6v13"/>',
  tag: '<path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-9 9z"/><circle cx="8" cy="8" r="1.5"/>',
  eye: '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>',
  eyeoff: '<path d="M3 3l18 18M10.6 5.1A10 10 0 0 1 12 5c6.5 0 10 7 10 7a17 17 0 0 1-3.2 4M6.6 6.6A17 17 0 0 0 2 12s3.5 7 10 7a10 10 0 0 0 5.4-1.6"/>',
  link: '<path d="M10 14a5 5 0 0 0 7 0l3-3a5 5 0 0 0-7-7l-1 1"/><path d="M14 10a5 5 0 0 0-7 0l-3 3a5 5 0 0 0 7 7l1-1"/>',
  grip: '<path stroke-width="3" d="M9 6h.01M15 6h.01M9 12h.01M15 12h.01M9 18h.01M15 18h.01"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
  expand: '<path d="M15 3h6v6M9 21H3v-6M21 3l-7 7M3 21l7-7"/>',
  check: '<path d="M20 6 9 17l-5-5"/>',
  chevron: '<path d="m6 9 6 6 6-6"/>',
  left: '<path d="m15 18-6-6 6-6"/>',
  right: '<path d="m9 18 6-6-6-6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  search: '<circle cx="11" cy="11" r="7"/><path d="m20 20-3.5-3.5"/>',
  sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.9 4.9l1.4 1.4M17.7 17.7l1.4 1.4M2 12h2M20 12h2M4.9 19.1l1.4-1.4M17.7 6.3l1.4-1.4"/>',
  calendar: '<rect x="3" y="5" width="18" height="16" rx="2"/><path d="M16 3v4M8 3v4M3 10h18"/>',
  layers: '<path d="m12 3 9 5-9 5-9-5 9-5Z"/><path d="m3 13 9 5 9-5"/>',
  sparkles:
    '<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9L12 3Z"/><path d="M19 15l.8 2.2L22 18l-2.2.8L19 21l-.8-2.2L16 18l2.2-.8L19 15Z"/>',
  done: '<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
  x: '<path d="M18 6 6 18M6 6l12 12"/>',
  trash: '<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/>',
  menu: '<path d="M4 6h16M4 12h16M4 18h16"/>',
  note: '<path d="M4 4h16v12l-4 4H4z"/><path d="M8 9h8M8 13h5"/>',
  undo: '<path d="M9 14 4 9l5-5"/><path d="M4 9h11a5 5 0 0 1 0 10h-3"/>',
  alert: '<circle cx="12" cy="12" r="9"/><path d="M12 8v5M12 16h.01"/>',
  keyboard:
    '<rect x="2" y="6" width="20" height="12" rx="2"/><path d="M6 10h.01M10 10h.01M14 10h.01M18 10h.01M7 14h10"/>',
  repeat:
    '<path d="m17 2 4 4-4 4"/><path d="M3 11v-1a4 4 0 0 1 4-4h14"/><path d="m7 22-4-4 4-4"/><path d="M21 13v1a4 4 0 0 1-4 4H3"/>',
  chat: '<path d="M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z"/>',
  wand: '<path d="m3 21 9-9"/><path d="M15 4V2M15 16v-2M8 9h2M20 9h2M17.8 11.8 19 13M17.8 6.2 19 5M12.2 6.2 11 5"/>',
  more: '<path stroke-width="3" d="M5 12h.01M12 12h.01M19 12h.01"/>',
  arrowup: '<path d="M12 19V5M5 12l7-7 7 7"/>',
  inbox: '<path d="M12 3v11M7 9l5 5 5-5"/><path d="M4 15v3a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-3"/>',
  mail: '<rect x="3" y="5" width="18" height="14" rx="2"/><path d="m3 8 9 6 9-6"/>',
  external: '<path d="M14 4h6v6M20 4l-9 9"/><path d="M18 14v4a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h4"/>',
};

// ---------- what kind of screen this is ----------
// A screen worked by finger: nothing there can depend on hovering or on a keyboard.
export const TOUCH = matchMedia("(pointer: coarse)");
// A phone, upright or on its side: a touch screen of the sizes app.css lays out as one column.
export const PHONE = matchMedia(
  "(pointer: coarse) and (max-width: 760px), (pointer: coarse) and (max-height: 500px) and (max-width: 1000px)",
);

/** One of the icons above, as an <svg> element. */
export function icon(name) {
  const holder = document.createElement("span");
  holder.innerHTML = `<svg class="icon" viewBox="0 0 24 24" aria-hidden="true">${ICONS[name]}</svg>`;
  return holder.firstChild;
}

/** Fill every element marked data-icon="name" with that icon (the page's static markup uses these). */
export function mountIcons(root = document) {
  root.querySelectorAll("[data-icon]").forEach((node) => node.prepend(icon(node.dataset.icon)));
}

// ---------- making elements ----------
export const $ = (id) => document.getElementById(id);

/**
 * Make an element: el("button", { class: "bare", onclick: go }, "Label", icon("plus")).
 * `class` sets the class; `title` becomes the design system's tooltip; `on...` adds a listener; false and null
 * attributes and children are skipped, so conditions can be written inline.
 */
export function el(tag, attrs, ...children) {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs || {})) {
    if (value == null || value === false) continue;
    if (key === "class") node.className = value;
    else if (key === "title") node.dataset.tip = value;
    else if (key.startsWith("on")) node.addEventListener(key.slice(2), value);
    else node.setAttribute(key, value === true ? "" : value);
  }
  children.flat().forEach((child) => child != null && child !== false && node.append(child));
  return node;
}

/** Text with its web addresses turned into links, as nodes to append. */
export function linkify(text) {
  return text
    .split(/(https?:\/\/[^\s<>"]+[^\s<>".,;:!?)\]])/g)
    .map((part, index) =>
      index % 2
        ? el("a", { href: part, target: "_blank", rel: "noopener", onclick: (e) => e.stopPropagation() }, part)
        : part,
    );
}

// ---------- popover: the one floating card open at a time ----------
let pop = null;

export const openPopover = () => pop;

export function closePop(refocus) {
  if (!pop) return;
  const closing = pop;
  pop = null;
  closing.box.remove();
  closing.scrim?.remove();
  document.removeEventListener("pointerdown", closing.onOutside, true);
  closing.anchor.setAttribute("aria-expanded", "false");
  if (refocus && closing.anchor.isConnected) closing.anchor.focus();
}

/**
 * Show `content` in a card under `anchor` (above it when there is no room below). On a phone the card is a
 * sheet that rises from the bottom edge instead, within reach of a thumb, with `title` as its heading.
 */
export function openPop(anchor, content, { matchWidth, title } = {}) {
  closePop();
  const sheet = PHONE.matches;
  const close = el(
    "button",
    { class: "bare iconbtn", type: "button", "aria-label": "Close", onclick: () => closePop(true) },
    icon("x"),
  );
  const head = sheet && el("div", { class: "sheet-head" }, el("span", {}, title || ""), close);
  const box = el("div", { class: sheet ? "pop sheet" : "pop" }, head, content);
  let scrim = null;
  let onOutside = null;
  if (sheet) {
    // The dimmed page behind a sheet takes the tap that dismisses it, so nothing under it is pressed by accident.
    scrim = el("div", { class: "pop-scrim", onclick: () => closePop() });
    document.body.append(scrim, box);
  } else {
    const at = anchor.getBoundingClientRect();
    if (matchWidth) box.style.minWidth = at.width + "px";
    document.body.append(box);
    const width = box.offsetWidth;
    const height = box.offsetHeight;
    let top = at.bottom + 4;
    if (top + height > innerHeight - 8 && at.top - height - 4 > 8) top = at.top - height - 4;
    box.style.left = Math.max(8, Math.min(at.left, innerWidth - width - 8)) + "px";
    box.style.top = top + "px";
    onOutside = (e) => {
      if (!box.contains(e.target) && !anchor.contains(e.target)) closePop();
    };
    document.addEventListener("pointerdown", onOutside, true);
  }
  box.addEventListener("keydown", (e) => {
    if (e.key !== "Escape") return;
    e.preventDefault();
    e.stopPropagation();
    closePop(true);
  });
  anchor.setAttribute("aria-expanded", "true");
  pop = { box, anchor, onOutside, scrim };
  return box;
}

/** Arrow keys, Home, End and typing a first letter move through a menu's items. */
function menuKeys(menu, items, labels, startAt) {
  let at = startAt;
  const focus = (index) => {
    at = (index + items.length) % items.length;
    items[at].focus();
  };
  menu.addEventListener("keydown", (e) => {
    if (e.key === "ArrowDown") focus(at + 1);
    else if (e.key === "ArrowUp") focus(at - 1);
    else if (e.key === "Home") focus(0);
    else if (e.key === "End") focus(items.length - 1);
    else if (e.key === "Tab") return closePop();
    else if (e.key.length === 1 && !e.metaKey && !e.ctrlKey) {
      const starts = (label) => label.toLowerCase().startsWith(e.key.toLowerCase());
      const later = labels.findIndex((label, index) => index > at && starts(label));
      const found = later >= 0 ? later : labels.findIndex(starts);
      if (found >= 0) focus(found);
      return;
    } else return;
    e.preventDefault();
  });
  focus(at);
}

/**
 * A select: a button showing the current choice, opening a menu of options.
 * options: [{ value, label, dot? }] where dot is a CSS colour.
 */
export function dropdown({ label, options, value, onChange }) {
  const current = options.find((option) => option.value === value);
  const dot = (option) =>
    option && option.dot && el("span", { class: "dot", style: `margin:0;background:${option.dot}` });
  const button = el(
    "button",
    {
      class: "bare select-btn",
      type: "button",
      "data-k": "select:" + label,
      "aria-haspopup": "listbox",
      "aria-expanded": "false",
      "aria-label": `${label}: ${current ? current.label : "none"}`,
    },
    dot(current),
    el("span", { class: "select-val" }, current ? current.label : "Choose"),
    icon("chevron"),
  );
  const open = () => {
    if (pop && pop.anchor === button) return closePop();
    const items = options.map((option) =>
      el(
        "button",
        {
          class: "bare menu-item",
          type: "button",
          role: "option",
          tabindex: "-1",
          "aria-selected": String(option.value === value),
          onclick: () => {
            closePop(true);
            if (option.value !== value) onChange(option.value);
          },
        },
        dot(option),
        el("span", {}, option.label),
        option.value === value && icon("check"),
      ),
    );
    const menu = el("div", { class: "menu", role: "listbox", "aria-label": label }, items);
    openPop(button, menu, { matchWidth: true, title: label });
    menuKeys(
      menu,
      items,
      options.map((option) => option.label),
      Math.max(
        0,
        options.findIndex((option) => option.value === value),
      ),
    );
  };
  button.addEventListener("click", open);
  button.addEventListener("keydown", (e) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    open();
  });
  return button;
}

/** A menu of actions under a button. items: [{ label, icon?, run }]; `heading` is an optional label row. */
export function actionMenu(anchor, { heading, items }) {
  if (pop && pop.anchor === anchor) return closePop();
  const rows = items.map((item) =>
    el(
      "button",
      {
        class: "bare menu-item",
        type: "button",
        role: "menuitem",
        tabindex: "-1",
        onclick: () => {
          closePop();
          item.run();
        },
      },
      item.icon && icon(item.icon),
      el("span", {}, item.label),
    ),
  );
  const menu = el(
    "div",
    { class: "menu", role: "menu" },
    heading && el("div", { class: "menu-label menu-heading" }, heading),
    rows,
  );
  openPop(anchor, menu, { title: heading });
  menuKeys(
    menu,
    rows,
    items.map((item) => item.label),
    0,
  );
}

/** A date button opening a month calendar (Monday first); arrow keys move by day and week. */
export function datePicker({ value, label, onChange }) {
  const button = el(
    "button",
    {
      class: "bare chipbtn",
      type: "button",
      "data-k": "date-picker",
      "aria-haspopup": "dialog",
      "aria-expanded": "false",
      "aria-pressed": String(!!label),
    },
    icon("calendar"),
    label || "Pick a date",
  );
  button.addEventListener("click", () => {
    if (pop && pop.anchor === button) return closePop();
    let focusDay = value || localDay();
    let month = atNoon(focusDay);
    month.setDate(1);
    const box = el("div", { class: "cal", role: "dialog", "aria-label": "Choose a date" });
    const turn = (by) => {
      month.setMonth(month.getMonth() + by);
      draw();
    };
    const draw = (thenFocus) => {
      const year = month.getFullYear();
      const monthIndex = month.getMonth();
      const lead = (new Date(year, monthIndex, 1).getDay() + 6) % 7;
      let days = Array.from({ length: 42 }, (_, cell) => localDay(new Date(year, monthIndex, 1 - lead + cell)));
      if (days.slice(35).every((day) => atNoon(day).getMonth() !== monthIndex)) days = days.slice(0, 35);
      box.replaceChildren(
        el(
          "div",
          { class: "cal-head" },
          el(
            "button",
            { class: "bare iconbtn", type: "button", "aria-label": "Previous month", onclick: () => turn(-1) },
            icon("left"),
          ),
          el("span", { class: "cal-title" }, month.toLocaleDateString(undefined, { month: "long", year: "numeric" })),
          el(
            "button",
            { class: "bare iconbtn", type: "button", "aria-label": "Next month", onclick: () => turn(1) },
            icon("right"),
          ),
        ),
        el(
          "div",
          { class: "cal-grid" },
          ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"].map((weekday) =>
            el("span", { class: "cal-wd", "aria-hidden": "true" }, weekday),
          ),
          days.map((day) => {
            const tones = [
              atNoon(day).getMonth() !== monthIndex && "out",
              day === localDay() && "today",
              day < localDay() && "past",
            ];
            return el(
              "button",
              {
                class: ["bare cal-day", ...tones.filter(Boolean)].join(" "),
                type: "button",
                "data-day": day,
                tabindex: day === focusDay ? "0" : "-1",
                "aria-pressed": String(day === value),
                "aria-label": formatDay(day, true),
                onclick: () => {
                  closePop(true);
                  if (day !== value) onChange(day);
                },
              },
              String(atNoon(day).getDate()),
            );
          }),
        ),
      );
      if (thenFocus) box.querySelector(`[data-day="${focusDay}"]`)?.focus();
    };
    box.addEventListener("keydown", (e) => {
      const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
      if (!step || !e.target.dataset.day) return;
      e.preventDefault();
      focusDay = addDays(step, atNoon(e.target.dataset.day));
      if (atNoon(focusDay).getMonth() !== month.getMonth()) {
        month = atNoon(focusDay);
        month.setDate(1);
      }
      draw(true);
    });
    draw();
    openPop(button, box, { title: "Due date" });
    draw(true);
  });
  return button;
}

/**
 * A modal question. Resolves to null when cancelled, else { text, choice }.
 * `input` (a string) adds a text field holding it; `swatches: { value, options: [{ value, color, label }] }`
 * adds a row of colours to choose from; `danger` makes the confirm button the destructive one.
 */
export function dialog({ title, body, input, swatches, confirmLabel, danger }) {
  return new Promise((resolve) => {
    closePop();
    const before = document.activeElement;
    const field =
      input != null &&
      el("input", { class: "field", type: "text", "aria-label": title, autocomplete: "off", enterkeyhint: "done" });
    if (field) field.value = input;
    let choice = swatches && swatches.value;
    const swatchRow =
      swatches &&
      el(
        "div",
        { class: "swatches", role: "radiogroup", "aria-label": "Colour" },
        swatches.options.map((option) =>
          el(
            "button",
            {
              class: "bare swatch",
              type: "button",
              role: "radio",
              "aria-checked": String(option.value === choice),
              "aria-label": option.label,
              style: `background:${option.color}`,
              onclick: (e) => {
                choice = option.value;
                swatchRow
                  .querySelectorAll(".swatch")
                  .forEach((other) => other.setAttribute("aria-checked", String(other === e.currentTarget)));
              },
            },
            icon("check"),
          ),
        ),
      );
    const finish = (answer) => {
      scrim.remove();
      resolve(answer);
      if (before && before.isConnected) before.focus();
    };
    const confirm = el(
      "button",
      {
        type: "button",
        "data-variant": danger ? "danger" : "primary",
        onclick: () => finish({ text: field ? field.value.trim() : "", choice }),
      },
      confirmLabel,
    );
    const sync = () => {
      if (field) confirm.disabled = !field.value.trim();
    };
    if (field) field.addEventListener("input", sync);
    const box = el(
      "div",
      { class: "dialog", role: "dialog", "aria-modal": "true", "aria-label": title },
      el("h2", {}, title),
      body && el("p", {}, body),
      field,
      swatchRow,
      el(
        "div",
        { class: "dialog-foot" },
        el("button", { type: "button", "data-variant": "ghost", onclick: () => finish(null) }, "Cancel"),
        confirm,
      ),
    );
    const scrim = el("div", { class: "dialog-scrim", onpointerdown: (e) => e.target === scrim && finish(null) }, box);
    box.addEventListener("keydown", (e) => {
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        finish(null);
      } else if (e.key === "Enter" && e.target === field && !confirm.disabled) {
        e.preventDefault();
        confirm.click();
      }
    });
    sync();
    document.body.append(scrim);
    if (field) {
      field.focus();
      field.select();
    } else confirm.focus();
  });
}

// ---------- tooltips: any element with data-tip (el() turns a title into one) ----------
const tip = el("div", { class: "tip", role: "tooltip" });
document.body.append(tip);
let tipTimer;
let tipFor = null;
function hideTip() {
  clearTimeout(tipTimer);
  tip.classList.remove("on");
}
document.addEventListener("pointerover", (e) => {
  const target = e.target.closest("[data-tip]");
  if (target === tipFor) return;
  tipFor = target;
  hideTip();
  if (!target || e.pointerType === "touch") return;
  tipTimer = setTimeout(() => {
    if (!target.isConnected) return;
    tip.textContent = target.dataset.tip;
    tip.classList.add("on");
    const at = target.getBoundingClientRect();
    let top = at.bottom + 6;
    if (top + tip.offsetHeight > innerHeight - 4) top = at.top - tip.offsetHeight - 6;
    tip.style.left =
      Math.max(4, Math.min(innerWidth - tip.offsetWidth - 4, at.left + at.width / 2 - tip.offsetWidth / 2)) + "px";
    tip.style.top = top + "px";
  }, 450);
});
document.addEventListener("pointerdown", hideTip, true);
document.addEventListener("keydown", hideTip, true);

// ---------- toast (with an optional Undo) and the error banner ----------
let undo = null;
let toastTimer;
let noteTimer;

/** Say something happened, at the bottom of the window; `onUndo` adds an Undo button for a few seconds. */
export function toast(text, onUndo) {
  $("toasttext").textContent = text;
  undo = onUndo || null;
  $("toastundo").hidden = !onUndo;
  $("toast").classList.add("on");
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    $("toast").classList.remove("on");
    undo = null;
  }, 6000);
}

/** Say something went wrong, at the top of the window. */
export function note(text) {
  $("note").textContent = text;
  $("note").classList.add("on");
  clearTimeout(noteTimer);
  noteTimer = setTimeout(() => $("note").classList.remove("on"), 5000);
}

$("toastundo").addEventListener("click", () => {
  const run = undo;
  $("toast").classList.remove("on");
  undo = null;
  if (run) run();
});
