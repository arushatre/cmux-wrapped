// Breaking words into lines, and finding the largest size at which they fit. Measured on a canvas, for the page and the saved images alike.

export const FONT = '"Geist", system-ui, sans-serif', MONO = '"Geist Mono", ui-monospace, monospace';
/** Numbers are set in the monospace, words in the other. */
export const bigFont = (text: string, name?: boolean) => "600 100px " + (/^\d/.test(text) && !name ? MONO : FONT);

/** The monospace gives a comma or a point as much room as a digit. In big numbers they get about half of it. */
export const DOT = .24;
export const dots = (line: string) => line.split(/(?<=\d)([,.])(?=\d)/);
/** Whether the last line reaches below its baseline, and needs more room under it. */
export const deep = (lines: string[]) => /[gjpqy,_]/.test(lines[lines.length - 1]);

let pen: CanvasRenderingContext2D;
const measurer = () => pen ??= document.createElement("canvas").getContext("2d")!;

export function wrap(ctx: CanvasRenderingContext2D, text: string, width: number, at = " ") {
  const lines: string[] = []; let line = "";
  for (const word of text.split(at)) {
    const next = line ? line + (at === " " ? at : "") + word : word;
    if (line && ctx.measureText(next).width > width) { lines.push(line); line = word; } else line = next;
  }
  return line ? lines.concat(line) : lines;
}
/** Like text-wrap: balance. */
export function balance(ctx: CanvasRenderingContext2D, text: string, width: number) {
  const count = wrap(ctx, text, width).length;
  while (count > 1 && width > 200 && wrap(ctx, text, width - 12).length === count) width -= 12;
  return wrap(ctx, text, width);
}
/** Up to three lines. A `name` may also break after - _ / and dots, and is cut short rather than set too small to read. */
export function fit(text: string, width: number, maxHeight: number, maxSize: number, name?: boolean): { size: number; lines: string[] } {
  const pen = measurer(), font = bigFont(text, name);
  const lay = (size: number, text: string) => {
    pen.font = font.replace("100px", size + "px");
    const lines = name ? wrap(pen, text.replace(/([-_/.])(?=[^-_/.])/g, "$1\u200b"), width, "\u200b") : wrap(pen, text, width);
    return lines.length <= 3 && lines.length * size <= maxHeight && lines.every((l) => pen.measureText(l).width <= width) && { size, lines };
  };
  const least = Math.min(34, maxSize);
  for (let size = maxSize; size > least; size *= .96) { const found = lay(size, text); if (found) return found; }
  for (let n = text.length; n > 1; n--) { const found = lay(least, n < text.length ? text.slice(0, n) + "…" : text); if (found) return found; }
  return { size: 18, lines: [text] };
}
