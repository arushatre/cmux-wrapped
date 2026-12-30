// A chart is a list of marks and labels, drawn as SVG on the page and on a canvas in a saved image.
import type { Dates } from "./data.ts";
import { clock, date, DAYS, dayNo, fromNo, num, plural, span, time, weekday } from "./words.ts";

/* The same values as tokens.css. The canvas and the colour sums need them as numbers. */
export const BG = "#0A0A0A", SURFACE = "#141416", BORDER = "#262626", TEXT = "#EDEDED", MUTED = "#A3A3A3", BLACK = "#000000";
export const GRADIENT = ["#12C7F5", "#2D8CFF", "#6C5CFF"];
/** For words: a lighter violet, which keeps 4.5:1 on the dark surfaces even inside the halo. */
export const GRADIENT_TEXT = ["#12C7F5", "#2D8CFF", "#8F83FF"];
/** A fill that stands for the whole gradient. */
export const GLOW = "glow";
const QUIET = "#2167C7", EMPTY = "#202024"; // The marks around the one that matters, at 3:1 on SURFACE, and the places with nothing in them.

export type Mark = { x: number; y: number; w: number; h: number; fill: string; r?: number; tip?: string; text?: undefined;
  /** How it arrives: growing up, sideways, or from the middle; `flat` marks are simply there. */
  up?: 1; side?: 1; mid?: 1; flat?: 1;
  /** Glows, as everything with the gradient does. `ring` is cmux's, around a pane. */
  lit?: 1; ring?: 1 };
export type Label = { x: number; y: number; size: number; text: string; fill: string; anchor?: "middle" | "end"; mono?: 1; bold?: 1 };
export type Chart = (w: number, h: number) => (Mark | Label)[];

const rect = (x: number, y: number, w: number, h: number, fill: string, extra?: Partial<Mark>): Mark => ({ x, y, w: Math.max(w, 0), h: Math.max(h, 0), fill, ...extra, ...(extra?.r! < 0 && { r: 0 }) });
const label = (x: number, y: number, size: number, text: string | number, fill: string, extra?: Partial<Label>): Label => ({ x, y, size, text: String(text), fill, ...extra });

export const mix = (a: string, b: string, t: number) => "#" + [1, 3, 5].map((i) => Math.round(parseInt(a.slice(i, i + 2), 16) * (1 - t) + parseInt(b.slice(i, i + 2), 16) * t).toString(16).padStart(2, "0")).join("");
/** The gradient's colour at `t`, from 0 to 1. */
export const shade = (t: number) => t < .5 ? mix(GRADIENT[0], GRADIENT[1], t * 2) : mix(GRADIENT[1], GRADIENT[2], Math.min(1, t * 2 - 1));
const light = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).reduce((sum, c, i) => sum + [.2126, .7152, .0722][i] * (c <= .04045 ? c / 12.92 : ((c + .055) / 1.055) ** 2.4), 0);
export const contrast = (a: string, b: string) => { const [x, y] = [light(a), light(b)].sort((p, q) => q - p); return (x + .05) / (y + .05); };
/** Black or white text, whichever is easier to read on `fill`: one of them is always over 4.5:1. Black reads on every part of the gradient. */
const on = (fill: string) => fill === GLOW || contrast(BLACK, fill) >= contrast("#FFFFFF", fill) ? BLACK : "#FFFFFF";
/** The size of the words along a chart's edges: quiet on the page, and bigger in an image, which people see shrunk. */
const axis = (w: number) => Math.max(12, Math.min(28, w * .045 - 12));

/* Panes of nearly equal area, made by splitting the longer side again and again. */
function split(n: number, w: number, h: number, gap: number) {
  const out: { x: number; y: number; w: number; h: number }[] = [];
  (function cut(n: number, x: number, y: number, w: number, h: number, depth: number) {
    if (n <= 1) { out.push({ x: x + gap / 2, y: y + gap / 2, w: w - gap, h: h - gap }); return; }
    const a = Math.max(1, Math.floor(n * [.5, .38, .6][depth % 3]));
    if (w > h) { cut(a, x, y, w * a / n, h, depth + 1); cut(n - a, x + w * a / n, y, w * (n - a) / n, h, depth + 1); }
    else { cut(a, x, y, w, h * a / n, depth + 1); cut(n - a, x, y + h * a / n, w, h * (n - a) / n, depth + 1); }
  })(n, -gap / 2, -gap / 2, w + gap, h + gap, 0);
  return out;
}
/** Panes that together show the gradient, each with the colour of its place. */
export const mosaic = (n: number, w: number, h: number) => split(n, w, h, n > 60 ? 4 : 8).map((p) =>
  rect(p.x, p.y, p.w, p.h, shade(((p.x + p.w / 2) / w + (p.y + p.h / 2) / h) / 2), { r: Math.min(10, p.w / 6, p.h / 6), mid: 1 }));
/** The same panes with something going on in them: a prompt and a few lines of output. */
export function busyPanes(n: number, w: number, h: number, ring?: 1) {
  const line = Math.max(6, Math.min(12, w * .012));
  return split(n, w, h, 10).flatMap((p, i) => {
    const pad = Math.min(line * 2.2, p.w * .14), rows = Math.min(3 + i * 5 % 4, Math.floor((p.h - pad * 1.6) / (line * 2.4)));
    return [rect(p.x, p.y, p.w, p.h, BG, { r: Math.min(12, p.w / 6, p.h / 6), mid: 1, ring }), ...Array.from({ length: Math.max(0, rows) }, (_, k) =>
      rect(p.x + pad, p.y + pad + k * line * 2.4, (p.w - pad * 2) * (k ? .3 + (i * 37 + k * 53) % 60 / 100 : .24), line, k ? "#3A3A40" : shade(i / n), { r: line / 2, side: 1 }))];
  });
}
/** Each new pane takes half of the last one, the way real splits go, and is brighter than it. */
export function dwindle(n: number, w: number, h: number) {
  const out: (Mark | Label)[] = []; let x = 0, y = 0, across = w > h;
  for (let i = 0; i < n; i++) {
    const last = i === n - 1, pw = across && !last ? w / 2 : w, ph = !across && !last ? h / 2 : h, fill = mix(QUIET, GRADIENT[0], n > 1 ? i / (n - 1) : 1);
    const g = Math.min(8, Math.min(pw, ph) * .18);
    out.push(rect(x + g / 2, y + g / 2, pw - g, ph - g, fill, { r: Math.min(12, pw / 6, ph / 6), tip: "Workspace " + (i + 1), mid: 1 }));
    if (Math.min(pw, ph) > 40) out.push(label(x + g / 2 + 14, y + g / 2 + Math.min(34, ph * .5 + 8), Math.min(22, ph * .4), i + 1, on(fill), { mono: 1 }));
    if (across) { x += w / 2; w /= 2; } else { y += h / 2; h /= 2; }
    across = !across;
  }
  return out;
}

/* One block per thing. Past `cap` blocks each one stands for several, and the card says so. */
export const per = (n: number, cap: number) => { for (const k of [1, 2, 5, 10, 20, 50, 100, 200, 500, 1000, 2000, 5000, 1e4]) if (n / k <= cap) return k; return Math.ceil(n / cap); };
export const each = (shape: string, n: number, cap: number, one: string, many = one + "s") => { const k = per(n, cap); return "Each " + shape + " is " + (k > 1 ? k + " " + many : "one " + one) + "."; };
/** `fill` is given each block's number and where it is on the gradient. */
export function waffle(count: number, w: number, h: number, fill: (i: number, place: number) => string) {
  let cols = 1;
  while (Math.ceil(count / cols) * (w / cols) > h) cols++;
  const c = w / cols, g = Math.max(1, c * .18), left = Math.max(0, (w - count * c) / 2), top = Math.max(0, (h - Math.ceil(count / cols) * c) / 2);
  return Array.from({ length: count }, (_, i) => rect(left + i % cols * c + g / 2, top + Math.floor(i / cols) * c + g / 2, c - g, c - g, fill(i, i / count), { r: c * .2, mid: 1 }));
}
const field = (_: number, place: number) => shade(place);
/** Blocks that change shade with each new `turn`. */
export const turns = (turn: (i: number) => number) => (i: number, place: number) => turn(i) % 2 ? mix(shade(place), SURFACE, .42) : shade(place);
/** The first few blocks lit, the rest quiet. */
export const lit = (count: number) => (i: number) => i < count ? GRADIENT[0] : QUIET;
/** Which day block `i` belongs to. */
export function dayOf(byDay: Record<string, number>, k: number) {
  const ends: number[] = []; let sum = 0;
  for (const n of Object.values(byDay)) ends.push(sum += n);
  return (i: number) => ends.findIndex((e) => i * k < e);
}
/** One block for each of `count` things. */
export const blocks = (count: number, one: string, fill = field): { unit: string; alt: string; chart: Chart } => { const n = Math.max(1, count), k = per(n, 1500);
  return { unit: each("block", n, 1500, one), alt: "A field of blocks", chart: (w, h) => waffle(Math.max(1, Math.round(n / k)), w, h, fill) }; };
/** A total with no daily counts behind it. */
export const minutes = (sec: number) => blocks(Math.round(sec / 60), "minute");

export function stripes(n: number, w: number, h: number) {
  const s = w / n;
  return Array.from({ length: n }, (_, i) => rect(i * s + s * .14, 0, s * .72, h, i % 2 ? mix(shade(i / n), SURFACE, .42) : shade(i / n), { r: Math.min(4, s * .3), up: 1 }));
}
/** Bars per day, or per week once days would be slivers. The best one glows. */
export function dayBars(byDay: Record<string, number>, r: Dates, w: number, h: number, fmt: (n: number) => string) {
  const a = dayNo(r.from), b = dayNo(r.to), step = b - a > 62 ? 7 : 1, n = Math.floor((b - a) / step) + 1;
  const sums: number[] = Array(n).fill(0);
  for (const [d, v] of Object.entries(byDay)) { const i = Math.floor((dayNo(d) - a) / step); if (i >= 0 && i < n) sums[i] += v; }
  const fs = axis(w), max = Math.max(...sums), best = sums.indexOf(max), top = fs * 2.2, foot = fs * 2.2, H = h - top - foot, c = w / n, g = Math.min(12, c * .24);
  const out: (Mark | Label)[] = [rect(0, h - foot, w, 1, BORDER, { flat: 1 })];
  sums.forEach((v, i) => {
    const bh = v / max * H, tip = (step === 7 ? "Week of " : "") + date(fromNo(a + i * step)) + ": " + fmt(v);
    if (v) out.push(rect(i * c + g / 2, h - foot - bh, c - g, bh, i === best ? GLOW : QUIET, { r: Math.min(6, c / 4, bh / 2), up: 1, tip }));
  });
  const half = fmt(max).length * fs * .33;
  out.push(label(Math.min(Math.max((best + .5) * c, half), w - half), top - fs * .7, fs * 1.1, fmt(max), TEXT, { anchor: "middle", mono: 1 }));
  out.push(label(0, h - fs * .5, fs, date(r.from, false), MUTED, { mono: 1 }));
  if (n > 1) out.push(label(w, h - fs * .5, fs, date(r.to, false), MUTED, { anchor: "end", mono: 1 }));
  return out;
}
/** The 24 hours of a day, with one stretch lit. */
export function dayStrip(startIso: string, endIso: string, w: number, h: number) {
  const s = new Date(startIso), e = new Date(endIso), from = s.getHours() + s.getMinutes() / 60 + s.getSeconds() / 3600, to = from + (e.getTime() - s.getTime()) / 36e5;
  const fs = axis(w), left = fs * 4.8, c = h / 24, g = Math.min(6, c * .2), out: (Mark | Label)[] = [];
  for (let i = 0; i < 24; i++) {
    const y = i * c;
    out.push(rect(left, y + g / 2, w - left, c - g, EMPTY, { flat: 1, r: 4 }));
    if (i % 3 === 0) out.push(label(left - fs * .8, y + c / 2 + fs * .35, fs, clock(i), MUTED, { anchor: "end", mono: 1 }));
    for (const day of [0, 24]) {
      const a = Math.max(from, i + day), b = Math.min(to, i + 1 + day);
      if (b > a) out.push(rect(left + (w - left) * (a - i - day), y + g / 2, (w - left) * (b - a), c - g, GLOW, { r: 4, side: 1, tip: time(startIso) + " to " + time(endIso) }));
    }
  }
  return out;
}
export function heatmap(H: { cells: number[][]; unit: string }, w: number, h: number) {
  const max = Math.max(...H.cells.flat()), fs = axis(w), left = fs * 4.8, top = fs * 2.2;
  const cw = (w - left) / 7, ch = (h - top) / 24, g = Math.min(6, ch * .2), out: (Mark | Label)[] = [];
  for (let d = 0; d < 7; d++) {
    out.push(label(left + (d + .5) * cw, fs, fs, DAYS[d].slice(0, 3), MUTED, { anchor: "middle", mono: 1 }));
    for (let hr = 0; hr < 24; hr++) {
      const v = H.cells[d][hr], t = Math.sqrt(v / max);
      out.push(rect(left + d * cw + g / 2, top + hr * ch + g / 2, cw - g, ch - g, !v ? EMPTY : v === max ? GRADIENT[0] : mix("#1B3357", GRADIENT[1], t),
        { r: 4, lit: v && v === max ? 1 : undefined, flat: v ? undefined : 1, mid: 1, tip: DAYS[d] + " " + clock(hr) + ": " + (H.unit === "prompts" ? num(v) + plural(v, " prompt") : v ? span(v) : "nothing") }));
    }
  }
  for (let hr = 0; hr < 24; hr += 3) out.push(label(left - fs * .8, top + (hr + .5) * ch + fs * .35, fs, clock(hr), MUTED, { anchor: "end", mono: 1 }));
  return out;
}
/** A calendar with one block per day, which fills the space it is given. Bigger block, bigger day. The days in `best` glow. */
export function calendar(values: Record<string, number>, r: Dates, w: number, h: number, best: string[], fmt: (n: number) => string) {
  const a = dayNo(r.from) - weekday(r.from), weeks = Math.ceil((dayNo(r.to) - a + 1) / 7), fs = axis(w);
  // The weeks go across or down, whichever makes the blocks more nearly square.
  const [across, down] = [{ cols: weeks, rows: 7, side: fs * 3.2, head: 0 }, { cols: 7, rows: weeks, side: 0, head: fs * 2 }].map((g) => ({ ...g, cw: Math.min((w - g.side) / g.cols, 150), ch: Math.min((h - g.head) / g.rows, 150) }));
  const long = (g: { cw: number; ch: number }) => Math.max(g.cw / g.ch, g.ch / g.cw), wide = long(across) < long(down), { cols, rows, side: side0, head, cw, ch } = wide ? across : down;
  const x0 = side0 + (w - side0 - cw * cols) / 2, y0 = head + Math.max(0, (h - head - ch * rows) / 2), max = Math.max(...Object.values(values)), out: (Mark | Label)[] = [];
  DAYS.forEach((d, i) => out.push(wide ? label(x0 - fs * .8, y0 + (i + .5) * ch + fs * .35, fs, d.slice(0, 3), MUTED, { anchor: "end", mono: 1 }) : label(x0 + (i + .5) * cw, y0 - fs * .6, fs, d.slice(0, 3), MUTED, { anchor: "middle", mono: 1 })));
  for (let n = dayNo(r.from); n <= dayNo(r.to); n++) {
    const s = fromNo(n), i = n - a, col = wide ? Math.floor(i / 7) : i % 7, row = wide ? i % 7 : Math.floor(i / 7), v = values[s] || 0;
    const size = v ? .3 + .6 * Math.sqrt(v / max) : 0, bw = v ? cw * size : Math.min(cw, ch) * .16, bh = v ? ch * size : bw;
    out.push(rect(x0 + (col + .5) * cw - bw / 2, y0 + (row + .5) * ch - bh / 2, bw, bh, best.includes(s) ? GRADIENT[0] : v ? QUIET : "#3A3A40", { r: Math.min(bw, bh) * .2, lit: best.includes(s) ? 1 : undefined, mid: 1, tip: date(s) + ": " + fmt(v) }));
  }
  return out;
}

const cut = (name: string, room: number) => name.length > room ? name.slice(0, Math.floor(room) - 1) + "…" : name;
export type Share = { name: string; value: number; text: string };
export function rows(list: Share[], w: number, h: number) {
  const c = Math.min(h / list.length, 190), y0 = (h - c * list.length) / 2, max = Math.max(...list.map((l) => l.value));
  if (c < 40) { // Too little room for a name above each bar, so they share a line.
    const fs = Math.max(11, Math.min(14, c * .7)), left = Math.min(w * .42, Math.max(...list.map((l) => l.name.length)) * fs * .58 + 10), right = Math.max(...list.map((l) => l.text.length)) * fs * .62 + 10, W = w - left - right, bar = Math.min(10, c * .5);
    return list.flatMap((l, i) => { const y = y0 + (i + .5) * c;
      return [label(0, y + fs * .35, fs, cut(l.name, (left - 10) / (fs * .58)), TEXT), label(w, y + fs * .35, fs, l.text, TEXT, { anchor: "end", mono: 1 }), rect(left, y - bar / 2, W, bar, EMPTY, { r: bar / 2, flat: 1 }),
        rect(left, y - bar / 2, Math.max(bar, W * l.value / max), bar, i ? QUIET : GLOW, { r: bar / 2, side: 1, tip: l.name + ": " + l.text })]; });
  }
  const fs = Math.max(14, Math.min(34, c * .24, w * .05)), bar = Math.max(8, Math.min(c * .3, fs * 1.1));
  return list.flatMap((l, i) => {
    const y = y0 + i * c + (c - fs * 1.5 - bar) / 2, name = cut(l.name, (w - l.text.length * fs * .62 - fs) / (fs * .58));
    return [label(0, y + fs * .85, fs, name, TEXT), label(w, y + fs * .85, fs, l.text, TEXT, { anchor: "end", mono: 1 }), rect(0, y + fs * 1.5, w, bar, EMPTY, { r: bar / 2, flat: 1 }),
      rect(0, y + fs * 1.5, Math.max(bar, w * l.value / max), bar, i ? QUIET : GLOW, { r: bar / 2, side: 1, tip: l.name + ": " + l.text })];
  });
}
/** Panes whose areas are the shares, biggest first, each naming itself. Bars instead, if one would be too thin for its name. */
export function shares(list: Share[], w: number, h: number) {
  const total = list.reduce((a, l) => a + l.value, 0), gap = 8, H = h - gap * (list.length - 1), out: (Mark | Label)[] = []; let y = 0;
  if (list.some((l) => H * l.value / total < 24)) return rows(list, w, h);
  list.forEach((l, i) => {
    const ph = H * l.value / total, fill = i ? QUIET : GLOW, fs = Math.min(w * .055, ph * .5, 40);
    out.push(rect(0, y, w, ph, fill, { r: Math.min(12, ph / 4), side: 1, tip: l.name + (l.text && ": " + l.text) }));
    out.push(label(w * .05, y + ph / 2 + fs * .35, fs, l.name, on(fill), { bold: 1 }), label(w * .95, y + ph / 2 + fs * .35, fs, l.text, on(fill), { anchor: "end", mono: 1 }));
    y += ph + gap;
  });
  return out;
}
/** The finale: each number in a pane of its own. */
export function tiles(facts: [value: string, what: string][], w: number, h: number) {
  const cols = facts.length > 3 ? 2 : 1, n = Math.ceil(facts.length / cols), gap = 10, cw = (w - gap * (cols - 1)) / cols, ph = (h - gap * (n - 1)) / n;
  return facts.flatMap(([value, what], i) => {
    const pw = i === facts.length - 1 && facts.length % cols ? w : cw, x = i % cols * (cw + gap), y = Math.floor(i / cols) * (ph + gap), pad = Math.min(cw * .08, 40);
    const fs = Math.min(ph * .4, (cw - pad * 2) / (value.length * .58), 84), ls = Math.max(12, Math.min(ph * .2, cw * .075, 32)), base = y + (ph + fs * .72 - ls * 1.7) / 2;
    return [rect(x, y, pw, ph, BG, { r: 12, mid: 1 }), label(x + pad, base, fs, value, GLOW, { mono: 1, bold: 1 }), label(x + pad, base + ls * 1.7, ls, what, MUTED)];
  });
}
