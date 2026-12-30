import type { ReactNode } from "react";
import { Account, Ask, Button, Buttons, Done, Face, Heading, InviteLink, SignIn, Status } from "../../components/parts.tsx";
import { pageRoute, reply } from "../../components/reply.tsx";
import { Notice, Pane, ReportForm } from "../../components/ui.tsx";
import { avatar, signedIn, type Person } from "../../lib/auth.ts";
import { boardsOpen } from "../../lib/boards.ts";
import { db, rpc } from "../../lib/db.ts";
import { COMMAND } from "../../lib/deck.ts";
import { siteUrl } from "../../lib/http.ts";

const NOTICES: Record<string, ReactNode> = {
  failed: <>You weren’t signed in. Try again. If it keeps happening, write to the site’s owner through GitHub’s <ReportForm />.</>,
  later: "Sign-in can’t be reached right now. Try again in a few minutes.",
  over: "You’re not signed in any more. Sign in again to carry on.",
};

const date = (time: string) => new Date(time).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).replaceAll(" ", "\u00a0");

type Link = { id: string; created_at: string; updated_at: string };
const YourLink = ({ link }: { link?: Link }) => link ? <>
  <p className="font-mono text-[15px]/6 wrap-anywhere"><a href={`/s/${link.id}`}>{siteUrl(`/s/${link.id}`)}</a></p>
  <p>{`Online since ${date(link.created_at)}. Last updated ${date(link.updated_at)}.`}</p>
  <Buttons><Button plain data-ask="delete-link">Delete my link</Button></Buttons>
</> : boardsOpen() ? <p>None yet. Run <code className="wrap-anywhere">{`${COMMAND} share`}</code> on your Mac and open the claim link it prints.</p>
  : <p>None. Links can’t be attached while leaderboards are closed.</p>;

type Board = { id: string; name: string; mine: boolean; members: number };
const FriendBoards = ({ boards }: { boards: Board[] }) => <Pane className="flex flex-col gap-3 lg:col-span-2">
  <Heading>Friend boards</Heading>
  {boards.length ? <ul className="border-b border-line *:flex *:min-h-12 *:flex-wrap *:items-center *:justify-between *:gap-x-6 *:border-t *:border-line *:py-2 [&_a]:wrap-anywhere">
    {boards.map(({ id, name, members }) => <li key={id}><a href={`/boards/${id}`}>{name}</a><span className="font-mono text-[13px] text-quiet">{members === 1 ? "Only you so far" : `${members} people`}</span></li>)}
  </ul> : <p className="max-w-[62ch]">None yet. Create one and send people its invite link. Only the people on it can see it, and joining takes a GitHub account.</p>}
  {boards.filter(({ mine }) => mine).length < 10 ? <><Buttons><Button id="create">Create a friend board</Button></Buttons><Status id="made" /></>
    : <p>You own 10 boards, which is the most. Delete one to make another.</p>}
</Pane>;

const Mine = ({ person, link, boards }: { person: Person; link?: Link; boards?: Board[] }) => <>
  <div className="grid flex-1 content-start gap-2 lg:grid-cols-2">
    <Pane className="flex flex-col gap-4 lg:col-span-2 lg:flex-row lg:items-center lg:gap-7">
      <Face src={avatar(person)} />
      <div className="min-w-0 flex-1">
        <h1 tabIndex={-1} className="lit pb-1 text-[clamp(30px,4.4vw,62px)] leading-[1.06] font-semibold tracking-[-.035em] wrap-anywhere">{`@${person.username}`}</h1>
        <p className="mt-2">You’re signed in with GitHub. A sign-in lasts an hour.</p>
      </div>
      <div><Buttons><Button plain data-signout="">Sign out</Button></Buttons><Status id="message" /></div>
    </Pane>
    <Pane className="flex flex-col gap-3 bg-surface"><Heading>Your link</Heading><YourLink link={link} /></Pane>
    <Pane className="flex flex-col gap-3 bg-surface">
      <Heading>Public boards</Heading>
      <label className="flex min-h-11 cursor-pointer items-center gap-3 text-lg"><input type="checkbox" id="public" autoComplete="off" defaultChecked={person.public} /><span>Show me on the public boards</span></label>
      <p className="max-w-[58ch] text-sm/6 text-quiet">Anyone can see your GitHub name, picture and numbers there. Friend boards work without it.{!boardsOpen() && " Leaderboards aren’t open right now."}</p>
      <Status id="saved" />
    </Pane>
    {boards && <FriendBoards boards={boards} />}
    <Pane className="flex flex-col gap-3 lg:col-span-2">
      <Heading>Leaving?</Heading>
      <p>Deleting your account removes everything here. You see the list first.</p>
      <Buttons><Button plain data-ask="delete-account">Delete my account</Button></Buttons>
    </Pane>
  </div>
  {link && <>
    <Ask name="delete-link" path="/api/me/share" question="Delete your link?" yes="Delete my link">
      <p>The page and its preview image go offline, and your numbers leave every board. Your account and friend boards stay.</p>
      <p>Running <code>cmux-wrapped share</code> on that Mac again puts it back online.</p>
    </Ask>
    <Done name="delete-link" heading="Your link is deleted." text="The page is offline and your numbers are off the boards. Chat apps may keep their own copy of the preview image." link={<Account />} />
  </>}
  {boards && <div id="create-done" hidden className="flex flex-1 flex-col"><Notice heading="Your board is ready. Invite people."><InviteLink /><p><a id="board" href="/account">Go to the board</a></p></Notice></div>}
  <Ask name="delete-account" path="/api/me" question="Delete your account?" yes="Delete my account">
    <p>This can’t be undone. It deletes:</p>
    <ul>
      <li>your profile, your sign-in and the email address kept with it</li>
      <li>your link and its page</li>
      <li>your numbers on every board</li>
      <li>friend boards you own, for everyone on them</li>
      <li>your place on other people’s boards</li>
    </ul>
    <p>A link that another Mac’s link replaced isn’t attached to you any more, so it stays online. Only <code>cmux-wrapped unshare</code> on that Mac removes it.</p>
    <p>Supabase, which runs the sign-in, and Vercel keep logs of their own. Deleting here doesn’t reach those.</p>
  </Ask>
  <Done name="delete-account" heading="Your account is deleted." text="Everything on the list is gone, and you’re signed out. Decks on your Mac are untouched." link={<a href="/account">Back to sign-in</a>} />
</>;

export const GET = pageRoute(async (request) => {
  const person = await signedIn(request), signin = new URL(request.url).searchParams.get("signin") ?? "";
  const [links, boards] = person ? await Promise.all([db("GET", `shares?profile_id=eq.${person.id}&select=id,created_at,updated_at`),
    boardsOpen() ? rpc("my_boards", { p_profile_id: person.id }) : undefined]) : [];
  return reply({ title: "Your account: cmux Wrapped", script: true, children: <>
    {Object.hasOwn(NOTICES, signin) && <p role="status" className="ringed rounded-xl border bg-surface px-5 py-3">{NOTICES[signin]}</p>}
    {person ? <Mine person={person} link={links[0]} boards={boards} />
      : <SignIn heading="Your account" next="/account"><p>Only leaderboards need one. Decks and links work without it.</p></SignIn>}
  </> });
});
