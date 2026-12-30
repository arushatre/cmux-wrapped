// Pieces of the pages with buttons, each with its half in client/. They find each other by id and data attribute.
import type { ComponentProps, ReactNode } from "react";
import { Notice, Pane } from "./ui.tsx";

/** `plain` is for what isn't the main thing to do, and `final` for what can't be undone: never the blue of every other yes. A button that is busy is disabled, and looks it. */
export const Button = ({ plain, final, ...rest }: ComponentProps<"button"> & { plain?: boolean; final?: boolean }) => <button type="button" {...rest}
  className={`min-h-11 cursor-pointer rounded-[10px] border px-5 py-2 font-medium transition-[background-color] focus-visible:outline-ink disabled:cursor-progress disabled:border-dashed disabled:border-quiet disabled:bg-transparent disabled:text-quiet ${
    plain ? "border-line bg-ground hover:bg-[#1F1F23]" : final ? "border-ink bg-ink text-ground hover:bg-quiet" : "border-accent bg-accent text-on-accent hover:bg-[#33A7FF]"}`} />;
export const Buttons = ({ children }: { children: ReactNode }) => <p className="flex flex-wrap items-center gap-2 pt-2">{children}</p>;

export const Heading = ({ children, ...rest }: ComponentProps<"h2">) => <h2 {...rest} className="text-2xl leading-tight font-semibold tracking-[-.015em] wrap-anywhere">{children}</h2>;
/** Where the script says what happened. Empty until then, and read out when it changes. */
export const Status = ({ id }: { id?: string }) => <p id={id} role="status" className="font-medium empty:hidden" />;

/** A username. It moves to its own line before it breaks at a hyphen. */
export const Name = ({ children }: { children: string }) => <span className="inline-block max-w-full wrap-anywhere">{children}</span>;
export const Face = ({ src }: { src: string }) => <img src={src} alt="" width="80" height="80" className="rounded-xl border border-line bg-surface" />;

/** The pane that asks to sign in, beside what that shares. */
export const SignIn = ({ heading, next, state, children }: { heading: string; next: string; state?: string; children: ReactNode }) => (
  <div data-state={state} className="grid flex-1 gap-2 lg:grid-cols-[55fr_45fr]">
    <Pane className="flex flex-col justify-center gap-5 text-lg">
      <h1 tabIndex={-1} className="lit max-w-[14ch] pb-1 text-[clamp(38px,5.4vw,80px)] leading-[1.02] font-semibold tracking-[-.035em]">{heading}</h1>
      <div className="flex max-w-[50ch] flex-col gap-3">{children}</div>
      <Buttons><Button data-signin={next}>Sign in with GitHub</Button></Buttons>
      <Status id="message" />
    </Pane>
    <Pane className="flex flex-col justify-center gap-4 bg-surface">
      <Heading>What signing in shares</Heading>
      <p className="max-w-[54ch]">Your GitHub name and picture. GitHub also sends your email address and basic profile details. They’re kept with the sign-in, and the email address is never shown.</p>
    </Pane>
  </div>
);

/** One thing a page for a secret link can show. Its script picks which. Headings take focus when they appear, so screen readers say them. */
export const State = ({ name, shown, heading, children }: { name: string; shown?: boolean; heading: ReactNode; children?: ReactNode }) =>
  <div data-state={name} hidden={!shown} className="flex flex-1 flex-col"><Notice heading={heading}>{children}</Notice></div>;

/** What can't be undone asks first, in a dialog, and then says what happened. A button with data-ask opens it. */
export const Ask = ({ name, path, question, yes, children }: { name: string; path: string; question: ReactNode; yes: string; children: ReactNode }) => (
  <dialog id={name} aria-labelledby={`${name}-title`} className="ringed m-auto max-h-[calc(100dvh-20px)] w-[min(600px,100vw-20px)] max-w-none overflow-y-auto rounded-xl border bg-surface p-6 text-ink backdrop:bg-ground/80 sm:p-10">
    <div className="flex flex-col gap-4 [&_ul]:flex [&_ul]:list-disc [&_ul]:flex-col [&_ul]:gap-1.5 [&_ul]:pl-5">
      <Heading id={`${name}-title`} tabIndex={-1} autoFocus>{question}</Heading>
      {children}
      <Buttons><Button final data-delete={path}>{yes}</Button><Button plain data-cancel="">Cancel</Button></Buttons>
      <Status />
    </div>
  </dialog>
);
export const Done = ({ name, heading, text, link }: { name: string; heading: ReactNode; text: string; link: ReactNode }) =>
  <div id={`${name}-done`} hidden className="flex flex-1 flex-col"><Notice heading={heading}><p role="status">{text}</p><p>{link}</p></Notice></div>;

/** Where a new invite link appears. */
export const InviteLink = () => <div className="flex flex-col gap-3">
  <p id="invite" className="rounded-xl border border-line bg-ground px-4 py-3 font-mono text-sm/6 wrap-anywhere" />
  <p className="text-sm/6 text-quiet">Copy it now: it’s only shown once. Anyone who has it can join.</p>
  <Buttons><Button data-copy="invite">Copy the link</Button></Buttons>
  <Status id="copied" />
</div>;

export const Account = () => <a href="/account">Your account</a>;
