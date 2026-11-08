import { describe, it, expect, vi, afterEach } from "vitest";

// The Go to dialog's own picker: parsing what people type, calendar and keyboard, what reaches jumpTo.

vi.mock("klinecharts", () => ({ registerOverlay: () => {}, getSupportedOverlays: () => [] }));

import { openGoToDate, parseDay, parseTime } from "../ui/GoToDate";
import type { ChartController } from "../ChartController";

const AT = Date.UTC(2026, 4, 15, 7, 50); // 15 May 2026 13:20 in Asia/Kolkata

function open(visibleTo = AT) {
  const jumpTo = vi.fn(async () => {});
  const chart = { raw: { getTimezone: () => "Asia/Kolkata" }, getVisibleRange: () => ({ from: 0, to: visibleTo }), jumpTo };
  const handle = openGoToDate(chart as unknown as ChartController);
  return { jumpTo, handle };
}
const $ = <T extends HTMLElement = HTMLElement>(sel: string) => document.querySelector<T>(sel)!;
const dayIn = () => $<HTMLInputElement>('[aria-label="Date"]');
const timeIn = () => $<HTMLInputElement>('[aria-label="Time"]');
const dayCell = (iso: string) => $<HTMLButtonElement>(`[data-day="${iso}"]`);
const goBtn = () => $<HTMLButtonElement>(".tl-pri");
const type = (el: HTMLInputElement, v: string) => { el.value = v; el.dispatchEvent(new Event("input")); };
const key = (el: Element, k: string, init: KeyboardEventInit = {}) =>
  el.dispatchEvent(new KeyboardEvent("keydown", { key: k, bubbles: true, cancelable: true, ...init }));

afterEach(() => { document.querySelector(".tl-modal") && $(".tl-ib[title=Close]").click(); });

describe("parsing typed values", () => {
  it("reads the usual date spellings and refuses days that don't exist", () => {
    const may15 = { y: 2026, m: 4, d: 15 };
    for (const s of ["15-05-2026", "15/5/2026", "15.05.2026", "15052026", "2026-05-15", " 15-05-2026 "]) expect(parseDay(s)).toEqual(may15);
    for (const s of ["31-02-2026", "29-02-2026", "15-13-2026", "00-05-2026", "May 15", ""]) expect(parseDay(s)).toBeNull();
    expect(parseDay("29-02-2024")).toEqual({ y: 2024, m: 1, d: 29 }); // leap year
  });
  it("reads the usual time spellings and refuses impossible ones", () => {
    expect(parseTime("13:20")).toBe(800);
    expect(parseTime("1320")).toBe(800);
    expect(parseTime("9:15")).toBe(555);
    expect(parseTime("915")).toBe(555);
    expect(parseTime("13")).toBe(780);
    for (const s of ["24:00", "12:60", "abc", ""]) expect(parseTime(s)).toBeNull();
  });
});

describe("openGoToDate", () => {
  it("opens on the chart's visible time, in the chart's timezone", () => {
    open();
    expect(dayIn().value).toBe("15-05-2026");
    expect(timeIn().value).toBe("13:20");
    expect($(".tl-cal-title").textContent).toBe("May 2026");
    expect(dayCell("2026-05-15").getAttribute("aria-pressed")).toBe("true");
    expect(document.querySelector('input[type="datetime-local"]')).toBeNull();
  });

  it("clicking a day then Go to jumps to that wall-clock moment", () => {
    const { jumpTo } = open();
    dayCell("2026-05-20").click();
    expect(dayIn().value).toBe("20-05-2026");
    goBtn().click();
    expect(jumpTo).toHaveBeenCalledWith(Date.UTC(2026, 4, 20, 7, 50));
    expect(document.querySelector(".tl-modal")).toBeNull();
  });

  it("double-clicking a day jumps straight away", () => {
    const { jumpTo } = open();
    dayCell("2026-05-20").dispatchEvent(new MouseEvent("click", { bubbles: true, detail: 2 }));
    expect(jumpTo).toHaveBeenCalledWith(Date.UTC(2026, 4, 20, 7, 50));
  });

  it("typing a date moves the calendar; Enter in the field jumps", () => {
    const { jumpTo } = open();
    type(dayIn(), "03-01-2024");
    type(timeIn(), "0915");
    expect($(".tl-cal-title").textContent).toBe("January 2024");
    key(timeIn(), "Enter");
    expect(jumpTo).toHaveBeenCalledWith(Date.UTC(2024, 0, 3, 3, 45));
  });

  it("a bad entry names the format and blocks the jump until fixed", () => {
    const { jumpTo } = open();
    type(dayIn(), "31-02-2026");
    expect(goBtn().disabled).toBe(true);
    expect(dayIn().getAttribute("aria-invalid")).toBe("true");
    expect($(".tl-gt-note.tl-err").textContent).toBe("Use DD-MM-YYYY");
    key(dayIn(), "Enter");
    expect(jumpTo).not.toHaveBeenCalled();
    expect(document.querySelector(".tl-modal")).not.toBeNull();
    type(dayIn(), "28-02-2026");
    expect(goBtn().disabled).toBe(false);
  });

  it("arrow keys walk the days and cross months; the arrows page without changing the pick", () => {
    open();
    key(dayCell("2026-05-15"), "ArrowDown");
    expect(dayIn().value).toBe("22-05-2026");
    key(dayCell("2026-05-22"), "PageDown");
    expect(dayIn().value).toBe("22-06-2026");
    expect($(".tl-cal-title").textContent).toBe("June 2026");
    $('[title="Next"]').click();
    expect($(".tl-cal-title").textContent).toBe("July 2026");
    expect(dayIn().value).toBe("22-06-2026");
  });

  it("month and year pages drill in and back out", () => {
    open();
    $(".tl-cal-title").click();
    expect($(".tl-cal-title").textContent).toBe("2026");
    $(".tl-cal-title").click();
    expect($(".tl-cal-title").textContent).toBe("2016 – 2027");
    [...document.querySelectorAll<HTMLElement>(".tl-cal-p")].find((b) => b.textContent === "2021")!.click();
    expect($(".tl-cal-title").textContent).toBe("2021");
    [...document.querySelectorAll<HTMLElement>(".tl-cal-p")].find((b) => b.textContent === "Mar")!.click();
    expect($(".tl-cal-title").textContent).toBe("March 2021");
    expect(dayIn().value).toBe("15-05-2026"); // browsing doesn't change the pick
  });

  it("the time wraps around midnight on the stepper keys, Shift moves an hour", () => {
    open(Date.UTC(2026, 4, 15, 18, 29)); // 23:59 IST
    key(timeIn(), "ArrowUp");
    expect(timeIn().value).toBe("00:00");
    key(timeIn(), "ArrowDown", { shiftKey: true });
    expect(timeIn().value).toBe("23:00");
  });

  it("Enter on Cancel cancels rather than jumping; Esc closes", () => {
    const { jumpTo } = open();
    const cancel = [...document.querySelectorAll<HTMLElement>(".tl-btn")].find((b) => b.textContent === "Cancel")!;
    key(cancel, "Enter");
    expect(jumpTo).not.toHaveBeenCalled();
    key(document.body, "Escape");
    expect(document.querySelector(".tl-modal")).toBeNull();
    expect(jumpTo).not.toHaveBeenCalled();
  });
});
