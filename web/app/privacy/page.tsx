import type { Metadata } from "next";
import type { ReactNode } from "react";
import { Pane, REPO, ReportForm } from "../../components/ui.tsx";

export const metadata: Metadata = {
  title: "Privacy: cmux Wrapped",
  description: "What cmux Wrapped keeps on your Mac, what sharing sends, who can see it, and how to delete it.",
};

/** Everything in an upload. tests/landing.test.ts fails if the API takes a field that isn't here. */
const UPLOAD: Record<string, ReactNode> = {
  "Dates": "the first and last day covered by the whole deck, and by the events, prompts and tokens in it",
  "Personality": "which one you got, if there was enough to tell",
  "Agents": "which known agents you used, most used first. Any other is sent as “other”",
  "Workspaces": "how many, tabs and split panes opened, the most open at once, switches, and the longest time one was neglected",
  "Focus": "total time, days with any, and the longest block",
  "Prompts": "how many, days with any, and the longest streak",
  "Requests from agents": "how many, answered, approved and denied, the median response time, and the time agents waited on you",
  "Agent work": "total time, runs, the most at once, the longest run, time while you were elsewhere, tool calls, and finished subagents",
  "Totals": "projects, sessions, output tokens, and tokens read from cache",
  "This week, last week, the deck’s year and, in January, this year": "for each, the days covered, focus time, prompts, the most workspaces open at once and the most agents at once",
  "The heatmap": <>only if you add <code>--heatmap</code>: focus time or prompts for each hour of each weekday, which reveals your daily schedule</>,
  "A version number": "for the upload’s format",
};

const account = <a href="/account">your account page</a>;

/** In order: the address of each part, its tab, its heading and what it says. */
const PARTS: [id: string, tab: string, heading: string, body: ReactNode][] = [
  ["sends", "What is sent", "What sharing sends", <>
    <p>All of it is printed before you’re asked, and this is everything it can hold:</p>
    <dl className="border-b border-line *:grid *:gap-x-8 *:border-t *:border-line *:py-3 sm:*:grid-cols-[15rem_minmax(0,1fr)] [&_dt]:font-mono [&_dd]:max-w-[62ch] [&_dt]:text-sm/6 [&_dt]:text-quiet">
      {Object.entries(UPLOAD).map(([name, what]) => <div key={name}><dt>{name}</dt><dd>{what}.</dd></div>)}
    </dl>
    <p>Names of workspaces, projects, folders, commands, models and custom tools are never sent, nor are prompts. The key that lets you change or delete the link goes along, and the site keeps only a one-way hash of it.</p>
  </>],
  ["link", "Who can open it", "Who can open a link", <>
    <p>Anyone who has it, without signing in. The page doesn’t say who you are, and search engines are asked not to list it.</p>
    <p>Chat apps and social sites may keep their own copy of the preview image, even after you delete the link.</p>
    <p>The site’s owner can read whatever is stored here.</p>
  </>],
  ["signin", "Signing in", "If you sign in with GitHub", <>
    <p>Only leaderboards need it. The site stores your GitHub id and username, and which link is yours.</p>
    <p>GitHub also sends your email address and basic profile details. They’re kept with the sign-in, and the email address is never shown.</p>
  </>],
  ["boards", "Leaderboards", "Who sees you on a leaderboard", <>
    <p>Nobody is on the public boards without ticking “Show me on the public boards”. With it on, anyone can see your GitHub name and picture, your focus time, prompts, most workspaces open and most agents at once, the days they cover, and when you updated them.</p>
    <p>You can untick it on {account}.</p>
    <p>Only its members can see a friend board. They see your GitHub name and picture, and the same numbers and dates, whether or not you ticked the public one.</p>
  </>],
  ["cookies", "Cookies and IPs", "Cookies and IP addresses", <>
    <p>There are two cookies, both only for signing in. <code>__Host-signin</code> lasts ten minutes and <code>__Host-session</code> an hour. There is no tracking, and there are no ads or analytics.</p>
    <p>To stop floods, the site counts how often an address shares, deletes, signs in or changes something. It stores a keyed hash of the address that changes daily, never the address. A daily clean-up removes it after a day or two.</p>
    <p>Vercel runs the site, and Supabase the database and sign-in. Both keep their own request logs, which can hold your IP address. Profile pictures load from GitHub, so GitHub sees a request from your browser too.</p>
  </>],
  ["deleting", "Deleting", "Deleting things", <>
    <dl className="flex flex-col gap-4 [&_dd]:text-quiet">
      <div><dt><code>cmux-wrapped unshare</code></dt><dd>Deletes the link: its numbers, page and preview image, and its place on every board.</dd></div>
      <div><dt>“Delete my link” on {account}</dt><dd>The same, for the link attached to your account. The account stays.</dd></div>
      <div><dt>“Delete my account”, also there</dt><dd>Deletes your sign-in, profile, attached link and numbers, the friend boards you own, and your place on other people’s.</dd></div>
    </dl>
    <p>To remove everything, run <code>unshare</code> and delete your account. A link that you never attached, or that another Mac’s link replaced, is only deleted from the Mac that made it. A link never expires by itself.</p>
  </>],
  ["lingers", "What can linger", "What can linger", <>
    <p>Deleted pages normally go at once. If a stored copy can’t be cleared, you’re told, and the page may still open until the site rechecks it, on a visit an hour or more later. A public board can show an old row for about five minutes.</p>
    <p>Deleting here doesn’t reach Vercel’s and Supabase’s logs, or copies that other people and apps have made.</p>
  </>],
  ["questions", "Questions", "Lost the key, or have a question?", <>
    <p>The key to your link is in <code>~/.cmux-wrapped/share.json</code>. If that file is gone and the link is attached to your account, delete it from {account}.</p>
    <p>If it isn’t attached, nothing proves that it’s yours, but you can ask the site’s owner to remove it. Send its address through GitHub’s <ReportForm />, not a public issue, where everyone could open it.</p>
    <p>General questions are welcome as <a href={`${REPO}/issues`}>issues</a>.</p>
  </>],
];

export default () => (
  <div className="grid gap-2 lg:grid-cols-[196px_minmax(0,1fr)]">
    <nav aria-label="On this page" className="sticky top-2.5 hidden self-start py-1 lg:block">
      {PARTS.map(([id, tab]) => <a key={id} href={`#${id}`} className="flex min-h-9 items-center gap-2.5 rounded-lg px-2.5 text-sm text-quiet no-underline transition-colors before:size-1.5 before:rounded-full before:border before:border-current hover:bg-surface hover:text-ink motion-reduce:transition-none">{tab}</a>)}
    </nav>
    <div className="grid gap-2 md:grid-cols-2">
      <Pane className="md:col-span-2">
        <h1 className="lit pb-2 text-[clamp(40px,7.2vw,104px)] leading-none font-semibold tracking-[-.04em]">Privacy, in plain words.</h1>
        <p className="mt-6 max-w-[52ch] text-xl/8">cmux Wrapped sends nothing while it makes your deck. Only <code>cmux-wrapped share</code> puts anything online, and only after you say yes.</p>
        <p className="mt-5 font-mono text-[13px] text-quiet">Last updated 29 December 2026.</p>
      </Pane>
      {PARTS.map(([id, , heading, body], i) => (
        <Pane key={id} id={id} className={`flex flex-col gap-4 [&>p]:max-w-[62ch] ${i ? "bg-surface last:md:col-span-2" : "ringed bg-surface md:col-span-2"}`}>
          <h2 className="text-2xl leading-tight font-semibold tracking-[-.015em]">{heading}</h2>
          {body}
        </Pane>))}
    </div>
  </div>
);
