// The deck. It knows nothing about where its data comes from, so the file on the Mac and the website can show the same one.
import { type KeyboardEvent, type PointerEvent, type RefObject, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "react";
import { type Card, coverage, forImage, makeCards, offersNames } from "./cards.ts";
import { GLOW, GRADIENT, GRADIENT_TEXT } from "./charts.ts";
import { type Data, readData } from "./data.ts";
import { bigFont, deep, fit, FONT, MONO, pieces } from "./fit.ts";
import { paint } from "./image.ts";
import { range } from "./words.ts";
import "./tokens.css";
import "./deck.css";

/** The size of an element's inside, kept up to date. */
function useSize(ref: RefObject<HTMLElement | null>) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const box = ref.current!, read = () => {
      const css = getComputedStyle(box), w = box.clientWidth - parseFloat(css.paddingLeft) - parseFloat(css.paddingRight), h = box.clientHeight;
      setSize((old) => old.w === w && old.h === h ? old : { w, h });
    };
    const watch = new ResizeObserver(read);
    read(); watch.observe(box);
    return () => watch.disconnect();
  }, [ref]);
  return size;
}

function Sweep({ id, stops }: { id: string; stops: string[] }) {
  return <linearGradient id={id} x2="1" y2="1">{stops.map((stop, i) => <stop key={i} offset={i / (stops.length - 1)} stopColor={stop} />)}</linearGradient>;
}

function Graph({ card }: { card: Card }) {
  const ref = useRef<HTMLDivElement>(null), { w, h } = useSize(ref), id = useId();
  const items = useMemo(() => w > 0 && h > 0 ? card.chart(w, h) : [], [card, w, h]);
  const paintOf = (it: { fill: string }, kind: string) => it.fill === GLOW ? `url(#${id}${kind})` : it.fill;
  return (
    <div className="chart" ref={ref}>
      <svg viewBox={`0 0 ${w || 1} ${h || 1}`} role="img" aria-label={[card.alt, card.unit].filter(Boolean).join(". ")}>
        <defs><Sweep id={id + "mark"} stops={GRADIENT} /><Sweep id={id + "text"} stops={GRADIENT_TEXT} /></defs>
        {items.map((it, i) => it.text === undefined
          ? <rect key={i} x={it.x} y={it.y} width={it.w} height={it.h} rx={it.r} fill={paintOf(it, "mark")} data-tip={it.tip} style={{ "--i": (i / items.length).toFixed(3) } as object}
              className={[it.up && "up", it.side && "side", it.mid && "mid", it.flat && "flat", (it.fill === GLOW || it.lit) && "lit", it.ring && "ringed"].filter(Boolean).join(" ")} />
          : <text key={i} x={it.x} y={it.y} fontSize={it.size} fill={paintOf(it, "text")} textAnchor={it.anchor} className={[it.mono && "mono", it.bold && "bold"].filter(Boolean).join(" ")}>
              {it.mono ? pieces(it.text, true).map(({ text, pull }, k, all) => <tspan key={k} dx={-it.size * (pull + (all[k - 1]?.pull ?? 0)) / 2}>{text}</tspan>) : it.text}</text>)}
      </svg>
    </div>
  );
}

function CardView({ card, sample, className, leaving }: { card: Card; sample?: boolean; className: string; leaving?: boolean }) {
  const ref = useRef<HTMLDivElement>(null), { w } = useSize(ref), tall = innerHeight >= innerWidth, mono = bigFont(card.big, card.named).endsWith(MONO);
  const big = w > 0 ? fit(card.big, w * .98, innerHeight * (tall ? .16 : innerHeight < 500 ? .17 : innerHeight < 700 ? .24 : .32), tall ? 130 : 190, card.named) : { size: 40, lines: [card.big] };
  return (
    <section className={["card", className, card.gradient && "gradient", card.ring && "ring"].filter(Boolean).join(" ")} aria-hidden={leaving}>
      <div className="pane words" ref={ref}>
        <h1>
          <span className="lead">{card.lead} </span>
          <span className={["big", mono && "mono", deep(big.lines) && "deep"].filter(Boolean).join(" ")} style={{ fontSize: big.size }}>{big.lines.map((line, i) => <span key={i}>{pieces(line, mono).map(({ text, pull }, k) => pull ? <i key={k} style={{ margin: `0 -${pull / 2}em` }}>{text}</i> : text)} </span>)}</span>
          {card.tail && <span className="tail">{card.tail}</span>}
        </h1>
        {card.quip && <p className="quip">{card.quip}</p>}
        <p className="fine">{(sample || card.when) && <b>{[sample && "Sample data", card.when && range(card.when)].filter(Boolean).join(", ")}</b>}{card.fine}</p>
      </div>
      <div className="pane graph"><p className="unit">{card.unit}</p><Graph card={card} /></div>
    </section>
  );
}

function download(canvas: HTMLCanvasElement, name: string, saved: () => void) {
  canvas.toBlob((blob) => {
    const a = document.createElement("a"), url = URL.createObjectURL(blob!);
    a.href = url; a.download = name; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(url), 60000);
    saved();
  }, "image/png");
}

/** Copy a picture. The clipboard is handed a promise, because Safari refuses a write that starts any later than the click. */
const copyImage = async (draw: () => HTMLCanvasElement) => {
  const canvas = draw();
  await navigator.clipboard.write([new ClipboardItem({ "image/png": new Promise<Blob>((done, fail) => canvas.toBlob((blob) => blob ? done(blob) : fail(new Error("no picture")), "image/png")) })]);
};

const Arrow = ({ d }: { d: string }) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={d} /></svg>;

const UNCOPIED = "Your browser didn’t let the image be copied. Use Save image instead.";

/** `given` is a stats.json, or `{ deck }` from a shared link. */
export function Deck({ given }: { given: unknown }) {
  const data = useMemo<Data>(() => readData(given), [given]), deck = useMemo(() => makeCards(data), [data]), { cards } = deck, last = cards.length - 1;
  // `from` is the card on its way out. Nothing shows until the fonts are in, because the words are measured.
  const [{ at, from }, setPlace] = useState<{ at: number; from: number | null }>({ at: -1, from: null });
  const [named, setNamed] = useState(false), [saved, setSaved] = useState(""), [tip, setTip] = useState({ text: "", x: 0, y: 0 });
  const tabs = useRef<HTMLElement>(null), tipBox = useRef<HTMLDivElement>(null), stage = useRef<HTMLElement>(null), down = useRef<{ x: number; y: number } | null>(null);
  const card = cards[at], back = from !== null && from > at;

  const go = (to: number) => { setTip({ text: "", x: 0, y: 0 }); setPlace((now) => to < 0 || to > last || to === now.at ? now : { at: to, from: now.at }); };
  useEffect(() => {
    const first = Math.min(cards.length, Math.max(1, parseInt(location.hash.slice(1), 10) || 1)) - 1;
    Promise.all(["600 40px " + FONT, "500 40px " + FONT, "600 40px " + MONO].map((font) => document.fonts.load(font))).catch(() => {}).then(() => setPlace({ at: first, from: null }));
  }, [cards]);
  useEffect(() => {
    if (at < 0) return;
    history.replaceState(null, "", "#" + (at + 1));
    const tab = tabs.current!.children[at] as HTMLElement;
    if (tabs.current!.contains(document.activeElement)) tab.focus(); else tab.scrollIntoView({ block: "nearest" });
    const timer = setTimeout(() => setPlace((now) => ({ ...now, from: null })), 480);
    return () => clearTimeout(timer);
  }, [at]);
  useEffect(() => {
    const press = (e: globalThis.KeyboardEvent) => {
      if (e.metaKey || e.ctrlKey || e.altKey || at < 0) return;
      const onControl = (e.target as HTMLElement).closest?.("button, input, a"), to = e.key === "ArrowRight" || e.key === "PageDown" || (e.key === " " && !onControl) ? at + 1
        : e.key === "ArrowLeft" || e.key === "PageUp" ? at - 1 : e.key === "Home" ? 0 : e.key === "End" ? last : null;
      if (to !== null) { e.preventDefault(); go(to); }
    };
    addEventListener("keydown", press);
    return () => removeEventListener("keydown", press);
  });
  useEffect(() => { if (!saved) return; const timer = setTimeout(() => setSaved(""), saved === "uncopied" ? 6000 : 1600); return () => clearTimeout(timer); }, [saved]);
  useLayoutEffect(() => {
    if (!tip.text) return;
    const box = tipBox.current!;
    box.style.left = Math.min(tip.x + 14, innerWidth - box.offsetWidth - 8) + "px"; box.style.top = Math.max(8, tip.y - 40) + "px";
  }, [tip]);

  const alongTabs = (e: KeyboardEvent) => { const to = e.key === "ArrowDown" ? at + 1 : e.key === "ArrowUp" ? at - 1 : null; if (to !== null) { e.preventDefault(); go(to); } };
  const release = (e: PointerEvent) => {
    const start = down.current; down.current = null;
    if (!start || e.button) return;
    const dx = e.clientX - start.x, dy = e.clientY - start.y, { left, width } = stage.current!.getBoundingClientRect();
    if (Math.abs(dx) > 45 && Math.abs(dx) > Math.abs(dy) * 1.4) { if (e.pointerType !== "mouse" || !String(getSelection())) go(at + (dx < 0 ? 1 : -1)); }
    else if (Math.hypot(dx, dy) < 8) go(at + (e.clientX - left < width * .3 ? -1 : 1));
  };
  const draw = (which: "image" | "summary") => paint(forImage(deck, at, which === "image" && named), { height: which === "image" ? 1920 : 1350, sample: data.sample, coverage: coverage(data.stats) });
  const copy = () => { setSaved(""); return copyImage(() => draw("image")).then(() => setSaved("copied"), () => setSaved("uncopied")); };
  const save = (which: "image" | "summary") => {
    download(draw(which), which === "image" ? `cmux-wrapped-${String(at + 1).padStart(2, "0")}.png` : "cmux-wrapped-summary.png", () => setSaved(which));
  };

  return (
    <div className="deck">
      <nav className="deck-tabs" aria-label="Cards" ref={tabs} onKeyDown={alongTabs}>
        {cards.map((c, i) => <button key={i} type="button" className={i <= at ? "seen" : undefined} aria-current={i === at ? "step" : undefined} tabIndex={i === Math.max(at, 0) ? 0 : -1}
          aria-label={`Card ${i + 1} of ${cards.length}, ${c.tab}: ${c.lead} ${c.big}`} onClick={() => go(i)}><span>{c.tab}</span></button>)}
      </nav>
      <main className="deck-stage" ref={stage} onPointerDown={(e) => { down.current = { x: e.clientX, y: e.clientY }; }} onPointerUp={release} onPointerCancel={() => { down.current = null; }}
        onPointerMove={(e) => { const text = e.pointerType === "mouse" && (e.target as HTMLElement).dataset?.tip || ""; if (text || tip.text) setTip({ text, x: e.clientX, y: e.clientY }); }} onPointerLeave={() => setTip({ text: "", x: 0, y: 0 })}>
        {from !== null && from >= 0 && <CardView key={from} card={cards[from]} sample={data.sample} className={back ? "leave back" : "leave"} leaving />}
        {card && <CardView key={at} card={card} sample={data.sample} className={back ? "enter back" : "enter"} />}
      </main>
      <footer className="deck-bar">
        <button type="button" className="step" aria-label="Previous card" disabled={at <= 0} onClick={() => go(at - 1)}><Arrow d="M14 5l-7 7 7 7" /></button>
        <button type="button" className={at < last ? "step go" : "step"} aria-label="Next card" disabled={at === last} onClick={() => go(at + 1)}><Arrow d="M10 5l7 7-7 7" /></button>
        <button type="button" className={at === last ? "go" : undefined} disabled={!card} onClick={() => save("image")}>{saved === "image" ? "Saved" : "Save image"}</button>
        <button type="button" disabled={!card} onClick={copy}>{saved === "copied" ? "Copied" : "Copy image"}</button>
        {card?.finale && !data.shared && <button type="button" onClick={() => save("summary")}>{saved === "summary" ? "Saved" : "Save summary"}</button>}
        {data.shared && <a href="/">Get yours</a>}
        {card && offersNames(card, data) && <label><input type="checkbox" checked={named} onChange={(e) => setNamed(e.target.checked)} /> Names in image</label>}
        {saved === "uncopied" && <p className="note">{UNCOPIED}</p>}
      </footer>
      {tip.text && <div className="tip" ref={tipBox}>{tip.text}</div>}
      <div className="sr" aria-live="polite">{saved === "uncopied" ? UNCOPIED : saved === "copied" ? "Image copied" : saved ? "Image saved" : card && [card.lead, card.big, card.tail, card.quip].filter(Boolean).join(" ")}</div>
    </div>
  );
}
