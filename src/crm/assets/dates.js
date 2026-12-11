// Days, as the app uses them: a day is a "YYYY-MM-DD" string in the person's own time zone.

export const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
export const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

// How often a task comes back once completed: the value the app stores, and how it reads.
export const REPEATS = [
  ["daily", "Every day"],
  ["weekdays", "Every weekday"],
  ["weekly", "Every week"],
  ["monthly", "Every month"],
  ["yearly", "Every year"],
];
export const repeatLabel = (repeat) => (REPEATS.find(([value]) => value === repeat) || [])[1] || "";

/** A Date as the day it falls on here. */
export function localDay(date = new Date()) {
  return new Date(date.getTime() - date.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
}

/** A day as a Date at noon, which no daylight-saving change can push onto a neighbouring day. */
export const atNoon = (day) => new Date(day + "T12:00:00");

/** The day `count` days after `from` (today by default). */
export function addDays(count, from = new Date()) {
  const date = new Date(from);
  date.setDate(date.getDate() + count);
  return localDay(date);
}

/** How many days from today `day` is: 0 today, 1 tomorrow, negative in the past. */
export function dayDiff(day) {
  return Math.round((atNoon(day) - atNoon(localDay())) / 86400000);
}

export function formatDay(day, long) {
  const options = long ? { weekday: "long", month: "short", day: "numeric" } : { month: "short", day: "numeric" };
  return atNoon(day).toLocaleDateString(undefined, options);
}

/** How a due day reads on a task, and its tone: "today", "late" or none. */
export function dueLabel(day) {
  const days = dayDiff(day);
  if (days === 0) return ["Today", "today"];
  if (days === 1) return ["Tomorrow", ""];
  if (days === -1) return ["Yesterday", "late"];
  if (days < 0) return [formatDay(day), "late"];
  if (days < 7) return [atNoon(day).toLocaleDateString(undefined, { weekday: "long" }), ""];
  return [formatDay(day), ""];
}

/** How long ago a moment was, in a word or two. */
export function ago(moment) {
  const seconds = (Date.now() - new Date(moment)) / 1000;
  if (seconds < 60) return "just now";
  if (seconds < 3600) return Math.round(seconds / 60) + "m ago";
  if (seconds < 86400) return Math.round(seconds / 3600) + "h ago";
  return new Date(moment).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}
