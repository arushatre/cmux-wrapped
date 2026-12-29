// The saved images, drawn directly on a canvas, so that they work offline in every browser.
import type { Card } from "./cards.ts";
import { BG, BLACK, BORDER, GLOW, GRADIENT, GRADIENT_TEXT, MUTED, SURFACE, TEXT } from "./charts.ts";
import { balance, bigFont, deep, DOT, dots, fit, FONT, MONO } from "./fit.ts";
import { range } from "./words.ts";

const HALO = "rgba(45, 140, 255, .3)";

export function paint(card: Card, { height: H = 1920, sample, coverage }: { height?: number; sample?: boolean; coverage: string }) {
  const W = 1080, M = 64, c = document.createElement("canvas"); c.width = W; c.height = H;
  const x = c.getContext("2d")!, ink = card.gradient ? BLACK : TEXT, soft = card.gradient ? BLACK : MUTED;
  const sweep = (stops: string[], x0: number, y0: number, x1: number, y1: number) => { const g = x.createLinearGradient(x0, y0, x1, y1); stops.forEach((s, i) => g.addColorStop(i / (stops.length - 1), s)); return g; };
  const box = (bx: number, by: number, w: number, h: number, r = 0) => { x.beginPath(); x.roundRect(bx, by, w, h, Math.min(r, w / 2, h / 2)); };
  const glow = (on: boolean, blur = 50) => { x.shadowColor = on ? HALO : "transparent"; x.shadowBlur = on ? blur : 0; };
  x.fillStyle = card.gradient ? sweep(GRADIENT, 0, 0, W * .7, H) : BG; x.fillRect(0, 0, W, H);
  x.textBaseline = "alphabetic"; x.fillStyle = soft;
  x.font = "500 28px " + MONO; x.fillText("cmux Wrapped", M, 104);
  x.textAlign = "right"; x.fillText((sample ? "Sample data, " : "") + (card.when ? range(card.when) : ""), W - M, 104); x.textAlign = "left";
  let y = 184;
  const para = (text: string, size: number, lead: number, gap: number, weight = 500) => { if (!text) return; x.font = weight + " " + size + "px " + FONT; x.fillStyle = ink; for (const line of balance(x, text, W - M * 2)) { y += lead; x.fillText(line, M, y); } y += gap; };
  para(card.lead, 50, 62, 26);
  const big = fit(card.big, W - M * 2, 430, 300, card.named), top0 = y;
  x.font = bigFont(card.big, card.named).replace("100px", big.size + "px");
  x.fillStyle = card.gradient ? BLACK : sweep(GRADIENT_TEXT, M, top0, M + Math.max(...big.lines.map((l) => x.measureText(l).width)), top0 + big.lines.length * big.size); glow(!card.gradient, 70);
  for (const line of big.lines) {
    y += big.size; let at = M - big.size * .03;
    dots(line).forEach((part, i) => { if (i % 2) at -= big.size * DOT / 2; x.fillText(part, at, y - big.size * .16); at += x.measureText(part).width - (i % 2 ? big.size * DOT / 2 : 0); });
  }
  glow(false);
  y += deep(big.lines) ? 20 : 0; para(card.tail, 50, 62, 0); y += 24; para(card.quip, 38, 52, 0, 400);
  // The chart sits in a pane of its own. On the gradient, its panes are the chart.
  const unit = card.unit || (card.finale ? coverage : ""), foot = unit ? 148 : 100, pad = card.gradient ? 0 : 44, top = Math.max(y + 56, H * .43);
  if (!card.gradient) {
    glow(!!card.ring, 40); box(M, top, W - M * 2, H - top - foot, 24); x.fillStyle = SURFACE; x.fill(); glow(false);
    x.lineWidth = card.ring ? 5 : 2; x.strokeStyle = card.ring ? "#0091FF" : BORDER; x.stroke();
  }
  x.save(); x.translate(M + pad, top + pad);
  for (const it of card.chart(W - (M + pad) * 2, H - top - foot - pad * 2)) {
    const lit = it.fill === GLOW, ring = it.text === undefined && it.ring; glow(lit || !!ring || it.text === undefined && !!it.lit);
    if (it.text === undefined) { x.fillStyle = lit ? sweep(GRADIENT, it.x, it.y, it.x + it.w, it.y + it.h) : it.fill; box(it.x, it.y, it.w, it.h, it.r); x.fill(); if (ring) { glow(false); x.lineWidth = 4; x.strokeStyle = "#0091FF"; x.stroke(); } }
    else {
      x.font = (it.bold ? "600 " : "500 ") + it.size + "px " + (it.mono ? MONO : FONT); x.textAlign = it.anchor === "end" ? "right" : it.anchor === "middle" ? "center" : "left";
      x.fillStyle = lit ? sweep(GRADIENT_TEXT, it.x, it.y - it.size, it.x + x.measureText(it.text).width, it.y) : it.fill; x.fillText(it.text, it.x, it.y);
    }
  }
  x.restore(); glow(false); x.textAlign = "left"; x.fillStyle = soft; x.font = "400 26px " + FONT;
  if (unit) x.fillText(unit, M, H - 88);
  x.fillText("An unofficial recap, counted locally by cmux-wrapped", M, H - 46);
  return c;
}
