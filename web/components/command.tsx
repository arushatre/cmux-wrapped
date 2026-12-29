"use client";
import { useRef, useState } from "react";

/** The command in a box, with a button that copies it. */
export function Command({ command }: { command: string }) {
  const [says, say] = useState("Copy"), text = useRef<HTMLElement>(null);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(command);
      say("Copied");
    } catch {
      getSelection()!.selectAllChildren(text.current!);
      say("Press ⌘C");
    }
    setTimeout(() => say("Copy"), 1800);
  };
  return (
    <div className="flex flex-col gap-3 rounded-xl bg-ground p-2 text-ink sm:flex-row sm:items-center sm:justify-between [&_code]:min-w-0 [&_code]:px-3 [&_code]:py-2 [&_code]:text-[13.5px] [&_code]:break-all [&_code]:whitespace-normal">
      <code id="cmd" ref={text}>{command}</code>
      <button id="copy" type="button" aria-live="polite" onClick={copy} className="min-h-11 min-w-22 flex-none cursor-pointer rounded-lg bg-accent px-4 font-semibold text-on-accent transition-[background-color] hover:bg-[#33A7FF] focus-visible:outline-ink">{says}</button>
    </div>
  );
}
