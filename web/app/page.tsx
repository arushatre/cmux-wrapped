import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Command } from "../components/command.tsx";
import { Pane } from "../components/ui.tsx";
import { boardsOpen } from "../lib/boards.ts";
import { COMMAND } from "../lib/deck.ts";
import { siteUrl } from "../lib/http.ts";

export const metadata: Metadata = {
  title: "cmux Wrapped: find out what you did in all those panes",
  description: "An unofficial recap deck for cmux. One command, built from logs you already have. Nothing leaves your Mac unless you choose to share.",
  openGraph: {
    type: "website", title: "cmux Wrapped",
    description: "Find out what you did in all those panes. One command, and nothing leaves your Mac unless you choose to share. Unofficial.",
    // A build without SITE_URL is only for looking at.
    images: { url: process.env.SITE_URL ? siteUrl("/sample.png") : "/sample.png", width: 2196, height: 960, alt: "Four cards from a sample deck: workspaces, focus time, a heatmap and a personality" },
  },
  twitter: { card: "summary_large_image" },
};

const Heading = ({ children }: { children: ReactNode }) => <h2 className="text-[clamp(24px,2.2vw,32px)] leading-[1.12] font-semibold tracking-[-.02em]">{children}</h2>;

/** Lines nobody can read, each with a count that is lit. */
const Counted = () => <div aria-hidden="true" className="mt-auto flex flex-col gap-2 pt-6 *:flex *:gap-2 [&_i]:h-3 [&_i]:rounded-sm">
  <div><i className="w-3/5 bg-line" /><i className="swell sweep w-1/3" /></div>
  <div><i className="w-2/5 bg-line" /><i className="swell sweep w-1/6" /></div>
  <div><i className="w-1/2 bg-line" /><i className="swell sweep w-1/4" /></div>
</div>;

/** A ranking with a place left open at the bottom. */
const Ranks = () => <div aria-hidden="true" className="flex flex-col justify-center gap-2 *:h-9 *:rounded-lg">
  <i className="swell sweep w-full" /><i className="swell w-4/5 bg-[#2D8CFF]" /><i className="swell w-3/5 bg-[#6C5CFF]" /><i className="w-2/5 border border-dashed border-quiet" />
</div>;

export default () => <>
  <div className="grid gap-2 lg:h-[min(100dvh-72px,880px)] lg:min-h-[640px] lg:grid-cols-[46fr_54fr]">
    <section className="sweep flex min-w-0 flex-col justify-center rounded-xl p-6 py-12 text-on-accent sm:p-10 xl:p-14 [&_a:focus-visible]:outline-on-accent">
      <h1 className="text-[clamp(44px,5.7vw,86px)] leading-[.98] font-semibold tracking-[-.045em]">Find out what you did in all those panes.</h1>
      <p className="mt-7 mb-8 max-w-[44ch] text-lg/7 xl:text-xl/8">cmux Wrapped turns the logs cmux already keeps into a recap deck. It takes one command, and nothing leaves your Mac unless you choose to share.</p>
      <Command command={COMMAND} />
      <p className="mt-4 [&_a]:decoration-current">Needs macOS, cmux and <a href="https://docs.astral.sh/uv/getting-started/installation/">uv</a>. No cmux? Add <code>--demo</code> to see the sample.</p>
    </section>
    <section aria-label="Sample deck" className="split flex min-w-0 flex-col overflow-hidden rounded-xl border border-line">
      <iframe src="/demo#2" title="Sample deck with made-up data" className="h-[clamp(560px,82vh,720px)] w-full lg:h-auto lg:flex-1" />
      <p className="border-t border-line px-5 py-3 text-sm/6 text-quiet [&_a]:text-ink">This is sample data about nobody. Click or swipe through it, or <a href="/demo">open it on its own</a>.</p>
    </section>
  </div>

  <section aria-label="Privacy" className="grid gap-2 sm:grid-cols-2 lg:grid-cols-[2fr_1fr_1fr] [&_p]:max-w-[54ch] [&>section]:flex [&>section]:flex-col [&>section]:gap-3">
    <Pane className="justify-end sm:col-span-2 lg:col-span-1 lg:row-span-2">
      <h2 className="lit pb-2 text-[clamp(38px,5vw,76px)] leading-none font-semibold tracking-[-.04em]">Nothing leaves your Mac unless you choose to share.</h2>
      <p className="text-lg/7">The deck is one HTML file on your disk. It has no account, server or telemetry behind it, and it loads nothing from the internet.</p>
    </Pane>
    <Pane className="bg-surface sm:col-span-2">
      <Heading>It counts. It doesn’t quote.</Heading>
      <p>Prompt text, command arguments and file contents are dropped before anything is saved. What’s left is times, counts and names.</p>
      <p><a href="/privacy">What sharing sends, and how to delete it</a></p>
      <Counted />
    </Pane>
    <Pane className="bg-surface"><Heading>Images hide names</Heading><p>Saved images say “Project A” unless you choose otherwise.</p></Pane>
    <Pane className="bg-surface"><Heading>Hands off cmux</Heading><p>Its files are only ever read, never changed.</p></Pane>
  </section>

  {boardsOpen() && <Pane className="ringed grid gap-8 bg-surface lg:grid-cols-[5fr_4fr_3fr] lg:gap-12">
    <h2 className="text-[clamp(32px,3.9vw,58px)] leading-[1.02] font-semibold tracking-[-.035em]">There are leaderboards. You’re not on them.</h2>
    <div className="flex flex-col justify-center gap-3">
      <p>Getting on one takes a share link, a GitHub sign-in and a tick. Then your GitHub name and picture show next to your numbers, for anyone to see. The numbers are self-reported, and nobody checks them.</p>
      <p>Friend boards are for the people you invite.</p>
      <p><a href="/leaderboard">See the leaderboards</a></p>
    </div>
    <Ranks />
  </Pane>}

  <div className="grid gap-2 lg:grid-cols-2">
    <Pane className="flex flex-col gap-4">
      <Heading>Keep it running for a fuller deck</Heading>
      <p className="max-w-[54ch]">cmux deletes its event log after about 32&nbsp;MB, which can be a week for a busy user. Two small background jobs can save the counts before they go.</p>
      <pre className="rounded-xl border border-line bg-surface p-5 font-mono text-[15px]/7 whitespace-pre-wrap wrap-anywhere">{`${COMMAND.replace("uvx", "uv tool install")}\ncmux-wrapped install`}</pre>
      <p className="text-sm/6 text-quiet">It shows what it will add and store, then asks. <code>cmux-wrapped uninstall</code> turns it off.</p>
    </Pane>
    <Pane className="flex flex-col gap-5">
      <Heading>Fair questions</Heading>
      <dl className="flex flex-col gap-5 [&_dd]:mt-1 [&_dd]:max-w-[58ch] [&_dd]:text-quiet [&_dt]:font-semibold">
        <div><dt>I don’t use Claude Code.</dt><dd>You still get a deck. Every agent cmux reports is counted. Only the token card needs Claude Code.</dd></div>
        <div><dt>Will it cover my whole year?</dt><dd>Only if it was collecting all year. Every card shows the dates it really covers.</dd></div>
        <div><dt>Can my team see mine?</dt><dd>Only what you send them. Add <code>share</code> to the end of the command for a link with numbers and no names. It shows you all of it and asks first. <code>--hide-names</code> makes a deck with no project or workspace names in it.</dd></div>
      </dl>
    </Pane>
  </div>
</>;
