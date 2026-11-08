// Shared bits of TickLine's built-in DOM UI (legend, settings dialog, object tree, data
// window): one injected stylesheet, element helper, icons, value formatting, colours.
//
// Theming: every colour is a CSS variable with a dark fallback, read where the UI sits, so a
// host restyles all of it by setting --tl-* on any ancestor (or :root). `.tl-light` switches
// the fallbacks to a light palette.
//   --tl-fg  text           --tl-mut  secondary text    --tl-bg  dialog / panel background
//   --tl-bd  borders        --tl-acc  accent            --tl-hov hover background
//   --tl-neg destructive    --tl-legend-bg  legend row background (default transparent)

let injected = false;
export function injectUiCss(): void {
  if (injected || typeof document === "undefined") return;
  injected = true;
  const s = document.createElement("style");
  s.dataset.tickline = "ui";
  s.textContent = `
.tl-ui{--_fg:var(--tl-fg,#d4d4d8);--_mut:var(--tl-mut,#8b8b94);--_bg:var(--tl-bg,#17171b);--_bd:var(--tl-bd,#2e2e35);--_acc:var(--tl-acc,#a78bfa);--_hov:var(--tl-hov,rgba(255,255,255,.07));--_neg:var(--tl-neg,#f87171);font:12px/1.35 var(--tl-font,ui-sans-serif,system-ui,-apple-system,"Segoe UI",sans-serif);color:var(--_fg)}
.tl-ui.tl-light{--_fg:var(--tl-fg,#27272a);--_mut:var(--tl-mut,#71717a);--_bg:var(--tl-bg,#fff);--_bd:var(--tl-bd,#e4e4e7);--_acc:var(--tl-acc,#7c3aed);--_hov:var(--tl-hov,rgba(0,0,0,.05))}
.tl-ui *{box-sizing:border-box}
.tl-ui button{font:inherit;color:inherit;background:none;border:0;padding:0;cursor:pointer}
.tl-ui .tl-ib{display:inline-flex;align-items:center;justify-content:center;width:22px;height:22px;border-radius:4px;color:var(--_mut)}
.tl-ui .tl-ib:hover{background:var(--_hov);color:var(--_fg)}
.tl-ui .tl-ib.tl-danger:hover{color:var(--_neg)}
.tl-ui .tl-ib svg{width:15px;height:15px}
/* legend */
.tl-legend{position:absolute;inset:0;pointer-events:none;z-index:4;overflow:hidden}
.tl-lg-pane{position:absolute;left:6px;right:70px;display:flex;flex-direction:column;align-items:flex-start;gap:1px}
.tl-lg-row{pointer-events:auto;display:flex;align-items:center;gap:6px;max-width:100%;padding:1px 4px;border-radius:4px;border:1px solid transparent;background:var(--tl-legend-bg,transparent);white-space:nowrap}
.tl-lg-row:hover{border-color:var(--_bd);background:var(--_bg)}
.tl-lg-name{cursor:pointer;color:var(--_fg)}
.tl-lg-vals{display:flex;gap:6px;overflow:hidden;text-overflow:ellipsis;font-variant-numeric:tabular-nums}
.tl-lg-btns{display:none;gap:1px}
.tl-lg-row:hover .tl-lg-btns,.tl-lg-row.tl-off .tl-lg-btns{display:inline-flex}
.tl-lg-row.tl-off .tl-lg-name,.tl-lg-row.tl-off .tl-lg-vals{opacity:.45}
.tl-lg-row.tl-off .tl-lg-btns .tl-ib:not(.tl-eye){display:none}
.tl-lg-row.tl-off:hover .tl-lg-btns .tl-ib{display:inline-flex}
.tl-lg-status{color:var(--_mut)}
.tl-lg-ohlc{pointer-events:none}.tl-lg-ohlc .tl-lg-sym{font-weight:600;cursor:default}
.tl-lg-ohlc .tl-muted{margin-right:2px}
.tl-lg-status.tl-err{color:var(--_neg)}
.tl-ui .tl-lg-toggle{pointer-events:auto;margin-top:1px;border:1px solid var(--_bd);background:var(--_bg)}
/* dialog */
.tl-modal{position:fixed;inset:0;z-index:1000;display:flex;align-items:center;justify-content:center;background:rgba(0,0,0,.45)}
.tl-dlg{width:min(440px,calc(100vw - 32px));max-height:min(620px,calc(100vh - 32px));display:flex;flex-direction:column;background:var(--_bg);border:1px solid var(--_bd);border-radius:10px;box-shadow:0 18px 50px rgba(0,0,0,.45)}
.tl-dlg-head{display:flex;align-items:center;justify-content:space-between;padding:12px 14px 6px;font-size:15px;font-weight:600}
.tl-tabs{display:flex;gap:14px;padding:0 14px;border-bottom:1px solid var(--_bd)}
.tl-ui .tl-tab{padding:8px 0;color:var(--_mut);border-bottom:2px solid transparent;margin-bottom:-1px}
.tl-ui .tl-tab[aria-selected=true]{color:var(--_fg);border-bottom-color:var(--_fg)}
.tl-dlg-body{overflow:auto;padding:10px 14px;display:grid;grid-template-columns:1fr auto;gap:8px 12px;align-items:center}
.tl-dlg-body label{color:var(--_fg)}
.tl-dlg-body .tl-sub{grid-column:1/-1;color:var(--_mut);font-size:11px;text-transform:uppercase;letter-spacing:.04em;margin-top:6px}
.tl-in{font:inherit;color:var(--_fg);background:transparent;border:1px solid var(--_bd);border-radius:6px;padding:4px 8px;min-width:0}
.tl-in:focus{outline:none;border-color:var(--_acc)}
input.tl-in[type=number]{width:90px}
select.tl-in{background:var(--_bg)}
.tl-sty{display:flex;align-items:center;gap:6px}
.tl-dlg-body .tl-sty-sub{padding-left:22px;color:var(--_mut)}
.tl-sw{width:28px;height:24px;padding:0;border:1px solid var(--_bd);border-radius:6px;background:none;cursor:pointer}
.tl-sw::-webkit-color-swatch-wrapper{padding:2px}.tl-sw::-webkit-color-swatch{border:0;border-radius:4px}
.tl-op{width:64px;accent-color:var(--_acc)}
.tl-chk{accent-color:var(--_acc);width:14px;height:14px}
.tl-dlg-foot{display:flex;align-items:center;gap:8px;padding:10px 14px;border-top:1px solid var(--_bd)}
.tl-ui .tl-btn{padding:6px 14px;border-radius:6px;border:1px solid var(--_bd)}
.tl-ui .tl-btn:hover{background:var(--_hov)}
.tl-ui .tl-btn.tl-pri{background:var(--_fg);color:var(--_bg);border-color:var(--_fg)}
.tl-ui .tl-btn.tl-pri:hover{opacity:.9}
.tl-ui .tl-btn:disabled{opacity:.4;cursor:not-allowed}
/* go to date (GoToDate.ts): typed fields over an inline calendar */
.tl-dlg.tl-gt{width:min(348px,calc(100vw - 32px))}
.tl-gt-body{overflow:auto;padding:8px 14px 12px;display:flex;flex-direction:column;gap:14px}
.tl-gt-fields{display:grid;grid-template-columns:1.25fr 1fr;gap:10px}
.tl-gt-field{display:flex;flex-direction:column;gap:5px;min-width:0}
.tl-gt-lab{color:var(--_mut);font-size:11px;font-weight:500}
.tl-gt-box{display:flex;align-items:center;height:42px;padding:0 4px 0 11px;background:var(--_hov);border:1px solid var(--_bd);border-radius:8px;transition:border-color .14s,box-shadow .14s}
.tl-gt-box:hover{border-color:var(--_mut)}
.tl-gt-box:focus-within{border-color:var(--_acc);box-shadow:0 0 0 3px color-mix(in srgb,var(--_acc) 22%,transparent)}
.tl-gt-box.tl-bad{border-color:var(--_neg)}
.tl-gt-box.tl-bad:focus-within{box-shadow:0 0 0 3px color-mix(in srgb,var(--_neg) 22%,transparent)}
.tl-gt-in{flex:1;min-width:0;width:100%;height:100%;padding:0;font:inherit;font-size:17px;font-weight:600;font-variant-numeric:tabular-nums;color:var(--_fg);caret-color:var(--_acc);background:none;border:0;outline:0}
.tl-gt-in::placeholder{color:var(--_mut);font-weight:400}
.tl-gt-in::selection{background:color-mix(in srgb,var(--_acc) 32%,transparent);color:var(--_fg)}
.tl-gt-step{display:flex;flex-direction:column}
.tl-ui .tl-gt-step .tl-ib{width:22px;height:17px}
.tl-ui .tl-gt-step .tl-ib svg{width:13px;height:13px}
.tl-gt-note{min-height:15px;color:var(--_mut);font-size:11px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.tl-gt-note.tl-err{color:var(--_neg)}
.tl-cal{border-top:1px solid var(--_bd);padding-top:10px}
.tl-cal-head{display:flex;align-items:center;gap:2px;margin-bottom:6px}
.tl-ui .tl-cal-title{height:28px;padding:0 8px;margin-left:-8px;border-radius:6px;font-size:14px;font-weight:600;font-variant-numeric:tabular-nums}
.tl-ui .tl-cal-title:not(.tl-cal-top)::after{content:"";display:inline-block;width:6px;height:6px;margin:0 2px 3px 7px;border:solid var(--_mut);border-width:0 1.5px 1.5px 0;transform:rotate(45deg)}
.tl-ui .tl-cal-title:hover,.tl-ui .tl-cal-today:hover{background:var(--_hov)}
.tl-ui .tl-cal-today{height:28px;padding:0 9px;margin-right:4px;border-radius:6px;color:var(--_acc);font-weight:600}
.tl-ui .tl-cal-head .tl-ib{width:28px;height:28px;border-radius:6px}
.tl-cal-stage{height:240px;overflow:hidden}
.tl-cal-page{height:100%}
.tl-cal-slide-f{animation:tl-cal-f .22s cubic-bezier(.16,1,.3,1)}
.tl-cal-slide-b{animation:tl-cal-b .22s cubic-bezier(.16,1,.3,1)}
@keyframes tl-cal-f{from{opacity:.2;transform:translateX(18px)}}
@keyframes tl-cal-b{from{opacity:.2;transform:translateX(-18px)}}
.tl-cal-days{display:grid;grid-template-columns:repeat(7,1fr);grid-template-rows:24px;grid-auto-rows:1fr;height:100%;gap:1px}
.tl-cal-wd{display:flex;align-items:center;justify-content:center;color:var(--_mut);font-size:11px;font-weight:500}
.tl-ui .tl-cal-d,.tl-ui .tl-cal-p{border-radius:8px;font-variant-numeric:tabular-nums;transition:background-color .1s,color .1s}
.tl-ui .tl-cal-d{font-size:13px}
.tl-ui .tl-cal-d.tl-we{color:var(--_mut)}
.tl-ui .tl-cal-d:hover,.tl-ui .tl-cal-p:hover{background:var(--_hov)}
.tl-ui .tl-cal-d.tl-now,.tl-ui .tl-cal-p.tl-now{color:var(--_acc);font-weight:600;box-shadow:inset 0 0 0 1px color-mix(in srgb,var(--_acc) 55%,transparent)}
.tl-ui .tl-cal-d.tl-on,.tl-ui .tl-cal-p.tl-on{background:var(--_acc);color:var(--_bg);font-weight:700;box-shadow:0 2px 8px color-mix(in srgb,var(--_acc) 32%,transparent)}
.tl-cal-picks{display:grid;grid-template-columns:repeat(3,1fr);grid-template-rows:repeat(4,1fr);height:100%;gap:4px}
.tl-ui .tl-cal-p{font-size:13px}
.tl-gt button:focus-visible{outline:2px solid var(--_acc);outline-offset:1px}
@media (pointer:coarse){.tl-cal-stage{height:282px}}
@media (prefers-reduced-motion:reduce){.tl-cal-slide-f,.tl-cal-slide-b{animation:none}.tl-ui .tl-cal-d,.tl-ui .tl-cal-p,.tl-gt-box{transition:none}}
/* interval typing box (shortcuts.ts) */
.tl-ivl{position:absolute;left:50%;top:40%;transform:translate(-50%,-50%);z-index:20;min-width:150px;padding:8px 12px;border-radius:8px;border:1px solid var(--_bd);background:var(--_bg);box-shadow:0 10px 30px rgba(0,0,0,.4);pointer-events:none;text-align:center}
.tl-ivl-val{font-size:20px;font-weight:600;font-variant-numeric:tabular-nums;color:var(--_fg)}
.tl-ivl-hint{font-size:11px;color:var(--_mut)}
.tl-ivl.tl-err .tl-ivl-val{color:var(--_neg)}
.tl-grow{flex:1}
.tl-muted{color:var(--_mut)}
`;
  document.head.appendChild(s);
}

export function h<K extends keyof HTMLElementTagNameMap>(
  tag: K, attrs: Record<string, string | undefined> = {}, ...kids: (Node | string | null | undefined)[]
): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) if (v != null) e.setAttribute(k, v);
  for (const c of kids) if (c != null) e.append(c);
  return e;
}

/** An icon button (title doubles as the accessible label). */
export function iconBtn(icon: string, title: string, onClick: (e: MouseEvent) => void, cls = ""): HTMLButtonElement {
  const b = h("button", { type: "button", class: `tl-ib ${cls}`.trim(), title, "aria-label": title });
  b.innerHTML = icon;
  b.addEventListener("click", (e) => { e.stopPropagation(); onClick(e); });
  b.addEventListener("pointerdown", (e) => e.stopPropagation()); // don't start a chart drag
  return b;
}

const svg = (d: string) => `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round" stroke-linejoin="round">${d}</svg>`;
export const ICONS = {
  eye: svg('<path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>'),
  eyeOff: svg('<path d="M3 3l18 18"/><path d="M10.6 5.1A10.4 10.4 0 0 1 12 5c6.4 0 10 7 10 7a17 17 0 0 1-3.2 4.1M6.6 6.6C3.9 8.3 2 12 2 12s3.6 7 10 7c1.7 0 3.2-.5 4.5-1.2"/><path d="M9.9 9.9a3 3 0 0 0 4.2 4.2"/>'),
  gear: svg('<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.7 1.7 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.7 1.7 0 0 0-1.8-.3 1.7 1.7 0 0 0-1 1.5V21a2 2 0 1 1-4 0v-.1a1.7 1.7 0 0 0-1.1-1.5 1.7 1.7 0 0 0-1.8.3l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1a1.7 1.7 0 0 0 .3-1.8 1.7 1.7 0 0 0-1.5-1H3a2 2 0 1 1 0-4h.1a1.7 1.7 0 0 0 1.5-1.1 1.7 1.7 0 0 0-.3-1.8l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1a1.7 1.7 0 0 0 1.8.3H9a1.7 1.7 0 0 0 1-1.5V3a2 2 0 1 1 4 0v.1a1.7 1.7 0 0 0 1 1.5 1.7 1.7 0 0 0 1.8-.3l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.7 1.7 0 0 0-.3 1.8V9a1.7 1.7 0 0 0 1.5 1H21a2 2 0 1 1 0 4h-.1a1.7 1.7 0 0 0-1.5 1z"/>'),
  trash: svg('<path d="M4 7h16M10 11v6M14 11v6M6 7l1 13h10l1-13M9 7V4h6v3"/>'),
  close: svg('<path d="M6 6l12 12M18 6L6 18"/>'),
  chevUp: svg('<path d="M6 15l6-6 6 6"/>'),
  chevDown: svg('<path d="M6 9l6 6 6-6"/>'),
  chevLeft: svg('<path d="M15 6l-6 6 6 6"/>'),
  chevRight: svg('<path d="M9 6l6 6-6 6"/>'),
  lines: svg('<path d="M3 17l5-6 4 3 5-7 4 4"/>'),
  candles: svg('<path d="M7 3v18M17 3v18"/><rect x="5" y="7" width="4" height="8" rx="1"/><rect x="15" y="9" width="4" height="6" rx="1"/>'),
  drawing: svg('<path d="M4 20L20 4"/><circle cx="4" cy="20" r="1.6"/><circle cx="20" cy="4" r="1.6"/>'),
  trades: svg('<path d="M4 17l6-6 4 4 6-8"/><path d="M14 7h6v6"/>'),
};

/** Show a value with its precision; strings as they are; nothing as "∅". */
export function fmtValue(v: number | string | null | undefined, precision = 2): string {
  if (v == null) return "∅";
  if (typeof v === "string") return v;
  if (!Number.isFinite(v)) return "∅";
  return v.toFixed(precision);
}

// ---- colours: the dialog edits "#rrggbb" + opacity; studies may give any CSS colour
export function parseColor(c: string | undefined): { hex: string; alpha: number } {
  if (!c) return { hex: "#888888", alpha: 1 };
  const s = c.trim();
  let m = /^#([0-9a-f]{3,4})$/i.exec(s);
  if (m) {
    const [r, g, b, a] = m[1].split("").map((x) => x + x);
    return { hex: `#${r}${g}${b}`, alpha: a ? parseInt(a, 16) / 255 : 1 };
  }
  m = /^#([0-9a-f]{6})([0-9a-f]{2})?$/i.exec(s);
  if (m) return { hex: `#${m[1]}`.toLowerCase(), alpha: m[2] ? parseInt(m[2], 16) / 255 : 1 };
  m = /^rgba?\(\s*(\d+)[\s,]+(\d+)[\s,]+(\d+)(?:[\s,/]+([\d.]+%?))?\s*\)$/i.exec(s);
  if (m) {
    const hx = (n: string) => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, "0");
    const a = m[4] == null ? 1 : m[4].endsWith("%") ? parseFloat(m[4]) / 100 : Number(m[4]);
    return { hex: `#${hx(m[1])}${hx(m[2])}${hx(m[3])}`, alpha: a };
  }
  return { hex: "#888888", alpha: 1 };
}
export function toColor(hex: string, alpha: number): string {
  if (alpha >= 0.999) return hex;
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.round(alpha * 100) / 100})`;
}
