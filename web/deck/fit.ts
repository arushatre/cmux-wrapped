// Breaking words into lines, and finding the largest size at which they fit. Measured on a canvas, for the page and the saved images alike.

export const FONT = '"Geist", system-ui, sans-serif', MONO = '"Geist Mono", ui-monospace, monospace';
/** Numbers are set in the monospace, words in the other. */
export const bigFont = (text: string, name?: boolean) => "600 100px " + (/^\d/.test(text) && !name ? MONO : FONT);

/** The monospace gives commas, points and spaces as much room as a digit. In numbers they get about half of it: this much less, in ems. */
const TIGHT: Record<string, number> = { ",": .24, ".": .24, " ": .3 };
/** A line cut before and after each of them. Every second piece is one, and `pull` says how much room it gives up. */
export const pieces = (line: string, mono: boolean) => (mono ? line.split(/(?<=\d)([,.])(?=\d)|( )/).filter((p) => p !== undefined && p !== "") : [line]).map((text) => ({ text, pull: mono && TIGHT[text] || 0 }));
const measure = (ctx: CanvasRenderingContext2D, text: string, size: number, mono: boolean) => ctx.measureText(text).width - size * pieces(text, mono).reduce((sum, p) => sum + p.pull, 0);
/** fillText, with that room taken out. The canvas must already have its font. */
export function write(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, size: number, mono: boolean, anchor?: "middle" | "end") {
  if (anchor) x -= measure(ctx, text, size, mono) / (anchor === "end" ? 1 : 2);
  for (const { text: piece, pull } of pieces(text, mono)) { x -= size * pull / 2; ctx.fillText(piece, x, y); x += ctx.measureText(piece).width - size * pull / 2; }
}
/** Whether the last line reaches below its baseline, and needs more room under it. */
export const deep = (lines: string[]) => /[gjpqy,_]/.test(lines[lines.length - 1]);

let pen: CanvasRenderingContext2D;
const measurer = () => pen ??= document.createElement("canvas").getContext("2d")!;

export function wrap(ctx: CanvasRenderingContext2D, text: string, width: number, at = " ", wide = (line: string) => ctx.measureText(line).width) {
  const lines: string[] = []; let line = "";
  for (const word of text.split(at)) {
    const next = line ? line + (at === " " ? at : "") + word : word;
    if (line && wide(next) > width) { lines.push(line); line = word; } else line = next;
  }
  return line ? lines.concat(line) : lines;
}
/** Like text-wrap: balance. */
export function balance(ctx: CanvasRenderingContext2D, text: string, width: number) {
  const count = wrap(ctx, text, width).length;
  while (count > 1 && width > 200 && wrap(ctx, text, width - 12).length === count) width -= 12;
  return wrap(ctx, text, width);
}
/** One number and its unit, such as "4 days". They stay beside each other, in smaller type if they must. */
const UNIT = /^[\d.,]+[KMB]? [^\d\s]+$/;
/** Up to three lines. A `name` may also break after - _ / and dots, and is cut short rather than set in small type. */
export function fit(text: string, width: number, maxHeight: number, maxSize: number, name?: boolean): { size: number; lines: string[] } {
  const pen = measurer(), font = bigFont(text, name), mono = font.endsWith(MONO);
  const lay = (size: number, text: string) => {
    pen.font = font.replace("100px", size + "px");
    const wide = (line: string) => measure(pen, line, size, mono), lines = name ? wrap(pen, text.replace(/([-_/.])(?=[^-_/.])/g, "$1\u200b"), width, "\u200b") : UNIT.test(text) ? [text] : wrap(pen, text, width, " ", wide);
    return lines.length <= 3 && lines.length * size <= maxHeight && lines.every((l) => wide(l) <= width) && { size, lines };
  };
  const least = Math.min(name ? 34 : 22, maxSize);
  for (let size = maxSize; size > least; size *= .96) { const found = lay(size, text); if (found) return found; }
  for (let n = text.length; n > 1; n--) { const found = lay(least, n < text.length ? text.slice(0, n) + "…" : text); if (found) return found; }
  return { size: 18, lines: [text] };
}
