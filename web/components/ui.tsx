// The pieces every page is made of. They hold no state, so that a page.tsx and a route handler can both draw them.
import type { ReactNode } from "react";

export const REPO = "https://github.com/arushatre/cmux-wrapped";
/** Where people write about something that isn't for a public issue. */
export const ReportForm = () => <a href={`${REPO}/security/advisories/new`}>private report form</a>;

/** What goes around every page. The footer's own tag stays bare, which a test looks for. */
export const Frame = ({ children }: { children: ReactNode }) => (
  <div className="mx-auto flex min-h-dvh max-w-[1440px] flex-col gap-2 p-2.5">
    <header className="flex min-h-11 items-center gap-3 px-2">
      <a href="/" className="flex min-h-11 items-center gap-2.5 font-semibold no-underline"><i className="mark size-[22px]" />cmux Wrapped</a>
      <span className="font-mono text-[13px] text-quiet">unofficial</span>
    </header>
    <main className="flex flex-1 flex-col gap-2">{children}</main>
    <footer><div className="flex flex-wrap items-center gap-x-7 px-2 py-2 text-sm text-quiet *:py-2 [&_a]:text-ink">
      <span><a href="/">cmux Wrapped</a> is an unofficial community project, not affiliated with cmux.</span><a href="/privacy">Privacy</a><a href={REPO}>Source on GitHub</a><span>MIT licence</span>
    </div></footer>
  </div>
);

/** One of cmux's panes. */
export const Pane = ({ id, className = "", children }: { id?: string; className?: string; children: ReactNode }) =>
  <section id={id} className={`min-w-0 rounded-xl border border-line p-6 sm:p-10 ${className}`}>{children}</section>;

/** A whole page that says one thing, beside a window whose other panes are idle. */
export const Notice = ({ heading, children }: { heading: ReactNode; children?: ReactNode }) => (
  <div className="grid flex-1 grid-rows-[1fr_minmax(180px,32vh)] gap-2 lg:grid-cols-[55fr_45fr] lg:grid-rows-1">
    <Pane className="flex flex-col justify-center gap-5 text-lg">
      <h1 tabIndex={-1} className="lit max-w-[14ch] pb-1 text-[clamp(38px,5.4vw,80px)] leading-[1.02] font-semibold tracking-[-.035em] wrap-anywhere">{heading}</h1>
      <div className="flex max-w-[46ch] flex-col gap-3">{children}</div>
    </Pane>
    <div aria-hidden="true" className="grid grid-cols-[3fr_2fr] grid-rows-2 gap-2 *:rounded-xl *:border *:border-line">
      <div className="ringed row-span-2 bg-surface p-5"><i className="block h-5 w-2.5 bg-accent" /></div><div className="border-dashed" /><div className="border-dashed" />
    </div>
  </div>
);

export const Unavailable = () => <Notice heading="This page can’t be loaded right now."><p>Try again in a few minutes.</p></Notice>;
export const Nowhere = () => <Notice heading="There’s no page here."><p>Check the address, or start from the <a href="/">front page</a>.</p></Notice>;
