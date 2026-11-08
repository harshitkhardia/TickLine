// GoToDate — TradingView's "Go to" (Alt+G): pick a date/time in the chart's timezone and the
// chart jumps there (ChartController.jumpTo loads that window when it isn't loaded yet).
// The picker is our own (not <input type=datetime-local>) so it wears the host's --tl-* theme;
// the browser's native popup can't be styled. Type a date/time, or use the calendar below.

import type { ChartController } from "../ChartController";
import { injectUiCss, h, iconBtn, ICONS } from "./dom";

export interface GoToDateOptions { theme?: "dark" | "light"; container?: HTMLElement; }

/** A calendar day; `m` is 0-based, as in Date. */
interface Ymd { y: number; m: number; d: number; }
type CalView = "days" | "months" | "years";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
const WEEKDAYS = ["Mo", "Tu", "We", "Th", "Fr", "Sa", "Su"];
const YEAR_PAGE = 12;
const DAY_MS = 86400000;

const pad = (n: number) => String(n).padStart(2, "0");
const isoDay = (a: Ymd) => `${a.y}-${pad(a.m + 1)}-${pad(a.d)}`;
const showDay = (a: Ymd) => `${pad(a.d)}-${pad(a.m + 1)}-${a.y}`;
const showTime = (mins: number) => `${pad(Math.floor(mins / 60))}:${pad(mins % 60)}`;
const sameDay = (a: Ymd, b: Ymd) => a.y === b.y && a.m === b.m && a.d === b.d;
const fromUtc = (ms: number): Ymd => { const x = new Date(ms); return { y: x.getUTCFullYear(), m: x.getUTCMonth(), d: x.getUTCDate() }; };
const daysInMonth = (y: number, m: number) => new Date(Date.UTC(y, m + 1, 0)).getUTCDate();
const addDays = (a: Ymd, n: number) => fromUtc(Date.UTC(a.y, a.m, a.d) + n * DAY_MS);
/** Same day `n` months away, clamped to that month's end (31 Jan + 1 month = 28 Feb). */
function addMonths(a: Ymd, n: number): Ymd {
  const first = fromUtc(Date.UTC(a.y, a.m + n, 1));
  return { ...first, d: Math.min(a.d, daysInMonth(first.y, first.m)) };
}
const weekday = (a: Ymd, style: "long" | "short" = "long") =>
  new Date(Date.UTC(a.y, a.m, a.d)).toLocaleDateString("en-GB", { weekday: style, timeZone: "UTC" });

/** "15-05-2026", "15/5/2026", "15052026" or "2026-05-15" → a real calendar day, else null. */
export function parseDay(text: string): Ymd | null {
  const s = text.trim();
  let m = /^(\d{1,2})[-/.](\d{1,2})[-/.](\d{4})$/.exec(s) ?? /^(\d{2})(\d{2})(\d{4})$/.exec(s);
  let parts: number[] | null = m ? [+m[3], +m[2], +m[1]] : null;
  if (!parts) {
    m = /^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})$/.exec(s);
    parts = m ? [+m[1], +m[2], +m[3]] : null;
  }
  if (!parts) return null;
  const [y, mo, d] = parts;
  if (mo < 1 || mo > 12 || d < 1 || d > daysInMonth(y, mo - 1)) return null;
  return { y, m: mo - 1, d };
}

/** "13:20", "1320", "9:15", "915" or "13" → minutes since midnight, else null. */
export function parseTime(text: string): number | null {
  const m = /^(\d{1,2})[:.]?(\d{2})?$/.exec(text.trim());
  if (!m) return null;
  const hh = +m[1], mm = +(m[2] ?? 0);
  return hh < 24 && mm < 60 ? hh * 60 + mm : null;
}

/** Wall-clock time `local` ("2026-04-20T11:20") in `tz` → epoch ms. */
export function zonedToEpoch(local: string, tz: string): number {
  const m = /^(\d{4})-(\d{2})-(\d{2})(?:T(\d{2}):(\d{2}))?$/.exec(local);
  if (!m) return NaN;
  const guess = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0));
  // the zone's offset at that moment: format `guess` in tz, read it back as if UTC
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).formatToParts(guess).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
  return guess - (asUtc - guess);
}

/** epoch ms → the day and minute of day it reads as in `tz`. */
function epochToZoned(ts: number, tz: string): { day: Ymd; mins: number } {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  }).formatToParts(ts).map((x) => [x.type, x.value]));
  return { day: { y: +p.year, m: +p.month - 1, d: +p.day }, mins: +p.hour * 60 + +p.minute };
}

export function openGoToDate(chart: ChartController, opts: GoToDateOptions = {}): { close(): void } {
  injectUiCss();
  const tz = chart.raw.getTimezone();
  const today = epochToZoned(Date.now(), tz);
  const range = chart.getVisibleRange();
  const start = range.to ? epochToZoned(range.to, tz) : today;

  let day = start.day, mins = start.mins;
  let view: CalView = "days", viewY = day.y, viewM = day.m;

  const modal = h("div", { class: `tl-ui tl-modal${opts.theme === "light" ? " tl-light" : ""}` });
  const dlg = h("div", { class: "tl-dlg tl-gt", role: "dialog", "aria-modal": "true", "aria-label": "Go to date" });

  // ---- the typed fields
  const dayIn = h("input", { type: "text", class: "tl-gt-in", inputmode: "numeric", autocomplete: "off", spellcheck: "false", placeholder: "DD-MM-YYYY", "aria-label": "Date" });
  const timeIn = h("input", { type: "text", class: "tl-gt-in", inputmode: "numeric", autocomplete: "off", spellcheck: "false", placeholder: "HH:MM", "aria-label": "Time" });
  const dayNote = h("span", { class: "tl-gt-note" });
  const timeNote = h("span", { class: "tl-gt-note" });
  const stepper = (icon: string, title: string, by: number) => {
    const b = iconBtn(icon, title, () => stepTime(by));
    b.tabIndex = -1; // arrow keys do this from the field; keep Tab on the fields
    return b;
  };
  const timeBox = h("div", { class: "tl-gt-box" }, timeIn,
    h("div", { class: "tl-gt-step" }, stepper(ICONS.chevUp, "One minute later", 1), stepper(ICONS.chevDown, "One minute earlier", -1)));
  const fields = h("div", { class: "tl-gt-fields" },
    h("div", { class: "tl-gt-field" }, h("span", { class: "tl-gt-lab" }, "Date"), h("div", { class: "tl-gt-box" }, dayIn), dayNote),
    h("div", { class: "tl-gt-field" }, h("span", { class: "tl-gt-lab" }, "Time"), timeBox, timeNote));

  // ---- the calendar
  const title = h("button", { type: "button", class: "tl-cal-title", "aria-live": "polite" });
  const todayBtn = h("button", { type: "button", class: "tl-cal-today" }, "Today");
  const prev = iconBtn(ICONS.chevLeft, "Previous", () => page(-1));
  const next = iconBtn(ICONS.chevRight, "Next", () => page(1));
  const stage = h("div", { class: "tl-cal-stage" });
  const calendar = h("div", { class: "tl-cal" },
    h("div", { class: "tl-cal-head" }, title, h("span", { class: "tl-grow" }), todayBtn, prev, next), stage);

  const cancelBtn = h("button", { type: "button", class: "tl-btn" }, "Cancel");
  const ok = h("button", { type: "button", class: "tl-btn tl-pri" }, "Go to");
  dlg.append(
    h("div", { class: "tl-dlg-head" }, h("span", {}, "Go to"), iconBtn(ICONS.close, "Close", () => close())),
    h("div", { class: "tl-gt-body" }, fields, calendar),
    h("div", { class: "tl-dlg-foot" }, h("span", { class: "tl-grow" }), cancelBtn, ok),
  );
  modal.append(dlg);

  /** Redraw the calendar. `slide` plays the page-turn; `focusDay` keeps keyboard focus on the day. */
  function render(slide = 0, focusDay = false): void {
    const page = h("div", { class: `tl-cal-page${slide ? ` tl-cal-slide${slide < 0 ? "-b" : "-f"}` : ""}` });
    if (view === "days") {
      title.textContent = `${MONTHS[viewM]} ${viewY}`;
      page.append(dayGrid());
    } else if (view === "months") {
      title.textContent = String(viewY);
      page.append(pickGrid(MONTHS.map((name, i) => pick(name.slice(0, 3), day.y === viewY && day.m === i, today.day.y === viewY && today.day.m === i, () => {
        viewM = i; view = "days"; render();
      }))));
    } else {
      const from = viewY - (viewY % YEAR_PAGE);
      title.textContent = `${from} – ${from + YEAR_PAGE - 1}`;
      page.append(pickGrid(Array.from({ length: YEAR_PAGE }, (_, i) => pick(String(from + i), day.y === from + i, today.day.y === from + i, () => {
        viewY = from + i; view = "months"; render();
      }))));
    }
    title.classList.toggle("tl-cal-top", view === "years");
    title.setAttribute("aria-label", view === "days" ? `${title.textContent}, choose month` : view === "months" ? `${title.textContent}, choose year` : title.textContent ?? "");
    stage.replaceChildren(page);
    if (focusDay) stage.querySelector<HTMLButtonElement>('[tabindex="0"]')?.focus();
  }

  function dayGrid(): HTMLElement {
    const grid = h("div", { class: "tl-cal-days" });
    for (const w of WEEKDAYS) grid.append(h("span", { class: "tl-cal-wd", "aria-hidden": "true" }, w));
    const lead = (new Date(Date.UTC(viewY, viewM, 1)).getUTCDay() + 6) % 7; // Monday first
    for (let i = 0; i < lead; i++) grid.append(h("span", {}));
    const n = daysInMonth(viewY, viewM);
    const inView = day.y === viewY && day.m === viewM;
    for (let d = 1; d <= n; d++) {
      const cell: Ymd = { y: viewY, m: viewM, d };
      const isSel = sameDay(cell, day), isToday = sameDay(cell, today.day);
      const dow = (lead + d - 1) % 7;
      const b = h("button", {
        type: "button",
        class: `tl-cal-d${isSel ? " tl-on" : ""}${isToday ? " tl-now" : ""}${dow >= 5 ? " tl-we" : ""}`,
        tabindex: isSel || (!inView && d === 1) ? "0" : "-1",
        "aria-pressed": String(isSel),
        "aria-current": isToday ? "date" : undefined,
        "aria-label": `${weekday(cell)} ${d} ${MONTHS[viewM]} ${viewY}`,
        "data-day": isoDay(cell),
      }, String(d));
      b.onclick = (e) => {
        setDay(cell);
        if (e.detail === 2) go(); // double-click: pick and jump
      };
      grid.append(b);
    }
    return grid;
  }

  const pickGrid = (items: HTMLElement[]) => h("div", { class: "tl-cal-picks" }, ...items);
  function pick(label: string, on: boolean, now: boolean, onPick: () => void): HTMLElement {
    const b = h("button", { type: "button", class: `tl-cal-p${on ? " tl-on" : ""}${now ? " tl-now" : ""}`, "aria-pressed": String(on) }, label);
    b.onclick = onPick;
    return b;
  }

  /** The arrows: a month, a year or a page of years, by what the calendar is showing. */
  function page(dir: number): void {
    if (view === "days") { const t = addMonths({ y: viewY, m: viewM, d: 1 }, dir); viewY = t.y; viewM = t.m; }
    else viewY += view === "months" ? dir : dir * YEAR_PAGE;
    render(dir);
  }

  /** Choose a day; the calendar follows it and the date field shows it. */
  function setDay(next: Ymd, focusDay = false): void {
    const dir = next.y * 12 + next.m - (viewY * 12 + viewM);
    day = next; viewY = next.y; viewM = next.m;
    view = "days";
    dayIn.value = showDay(day);
    refreshFields();
    render(Math.sign(dir), focusDay);
  }

  function stepTime(by: number): void {
    mins = (((parseTime(timeIn.value) ?? mins) + by) % 1440 + 1440) % 1440;
    timeIn.value = showTime(mins);
    refreshFields();
  }

  /** Notes under the fields and the error state: a bad entry names the format and blocks Go to. */
  function refreshFields(): boolean {
    const typedDay = parseDay(dayIn.value), typedTime = parseTime(timeIn.value);
    dayIn.parentElement!.classList.toggle("tl-bad", !typedDay);
    timeBox.classList.toggle("tl-bad", typedTime == null);
    dayIn.setAttribute("aria-invalid", String(!typedDay));
    timeIn.setAttribute("aria-invalid", String(typedTime == null));
    dayNote.textContent = typedDay ? weekday(typedDay) : "Use DD-MM-YYYY";
    timeNote.textContent = typedTime != null ? tz : "Use HH:MM (24h)";
    dayNote.classList.toggle("tl-err", !typedDay);
    timeNote.classList.toggle("tl-err", typedTime == null);
    const valid = !!typedDay && typedTime != null;
    ok.disabled = !valid;
    return valid;
  }

  const go = () => {
    if (!refreshFields()) return;
    const ts = zonedToEpoch(`${isoDay(parseDay(dayIn.value)!)}T${showTime(parseTime(timeIn.value)!)}`, tz);
    close();
    if (Number.isFinite(ts)) void chart.jumpTo(ts);
  };
  function close(): void { document.removeEventListener("keydown", onKey, true); modal.remove(); }

  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape") {
      e.preventDefault(); e.stopPropagation();
      if (view !== "days") { view = "days"; render(); } else close();
    } else if (e.key === "Enter") {
      // a focused control (Cancel, Today, a month…) does its own job; fields and days mean "go"
      const t = e.target as HTMLElement | null;
      if (t?.tagName === "BUTTON" && !t.classList.contains("tl-cal-d")) return;
      e.preventDefault(); e.stopPropagation();
      go();
    }
  };

  // ---- wiring
  dayIn.oninput = () => {
    refreshFields();
    const typed = parseDay(dayIn.value);
    if (!typed || sameDay(typed, day)) return;
    const dir = Math.sign(typed.y * 12 + typed.m - (viewY * 12 + viewM));
    day = typed; viewY = typed.y; viewM = typed.m; view = "days";
    render(dir);
  };
  dayIn.onblur = () => { if (parseDay(dayIn.value)) dayIn.value = showDay(parseDay(dayIn.value)!); };
  dayIn.onkeydown = (e) => {
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      const n = e.key === "ArrowUp" ? 1 : -1;
      setDay(e.shiftKey ? addMonths(day, n) : addDays(day, n));
    }
  };
  timeIn.oninput = () => {
    const typed = parseTime(timeIn.value);
    if (typed != null) mins = typed;
    refreshFields();
  };
  timeIn.onblur = () => { if (parseTime(timeIn.value) != null) timeIn.value = showTime(parseTime(timeIn.value)!); };
  timeIn.onkeydown = (e) => {
    if (e.key === "ArrowUp" || e.key === "ArrowDown") {
      e.preventDefault();
      stepTime((e.key === "ArrowUp" ? 1 : -1) * (e.shiftKey ? 60 : 1));
    }
  };
  for (const input of [dayIn, timeIn]) input.onfocus = () => input.select();

  title.onclick = () => {
    view = view === "days" ? "months" : view === "months" ? "years" : "days";
    render();
  };
  todayBtn.onclick = () => setDay(today.day);
  stage.addEventListener("keydown", (e) => {
    const iso = (e.target as HTMLElement).dataset?.day;
    if (!iso) return;
    const from = parseDay(iso)!;
    const dow = (new Date(Date.UTC(from.y, from.m, from.d)).getUTCDay() + 6) % 7;
    const to = e.key === "ArrowLeft" ? addDays(from, -1)
      : e.key === "ArrowRight" ? addDays(from, 1)
      : e.key === "ArrowUp" ? addDays(from, -7)
      : e.key === "ArrowDown" ? addDays(from, 7)
      : e.key === "Home" ? addDays(from, -dow)
      : e.key === "End" ? addDays(from, 6 - dow)
      : e.key === "PageUp" ? addMonths(from, e.shiftKey ? -12 : -1)
      : e.key === "PageDown" ? addMonths(from, e.shiftKey ? 12 : 1)
      : null;
    if (!to) return;
    e.preventDefault();
    setDay(to, true);
  });
  cancelBtn.onclick = close;
  ok.onclick = go;
  document.addEventListener("keydown", onKey, true);
  modal.addEventListener("pointerdown", (e) => { if (e.target === modal) close(); });

  dayIn.value = showDay(day);
  timeIn.value = showTime(mins);
  refreshFields();
  render();
  (opts.container ?? document.body).append(modal);
  // no focus on touch: it would throw up the keyboard over the calendar
  if (!window.matchMedia?.("(pointer: coarse)").matches) dayIn.focus();
  return { close };
}
