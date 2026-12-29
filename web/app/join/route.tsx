import { Account, Button, Buttons, Face, Heading, Name, SignIn, State, Status } from "../../components/parts.tsx";
import { closedPage, pageRoute, reply } from "../../components/reply.tsx";
import { Pane } from "../../components/ui.tsx";
import { avatar, signedIn, type Person } from "../../lib/auth.ts";
import { boardsOpen } from "../../lib/boards.ts";

const None = () => <State name="none" heading="This page needs an invite link."><p>Whoever owns the friend board can send you one.</p><p><Account /></p></State>;

const Join = ({ person }: { person: Person }) => <>
  <State name="start" shown heading="Looking at the link…" />
  <div data-state="confirm" hidden className="grid flex-1 gap-2 lg:grid-cols-[55fr_45fr]">
    <Pane className="flex flex-col justify-center gap-5 text-lg">
      <h1 tabIndex={-1} className="lit pb-1 text-[clamp(34px,5vw,74px)] leading-[1.04] font-semibold tracking-[-.035em] wrap-anywhere">Join <span data-board="" />?</h1>
      <p id="count" />
    </Pane>
    <Pane className="ringed flex flex-col justify-center gap-4 bg-surface">
      <Face src={avatar(person)} />
      <Heading>{"You’d join as "}<Name>{`@${person.username}`}</Name></Heading>
      <p className="max-w-[54ch]">Everyone on it sees your GitHub name and picture, and your numbers for the weeks and years you share. That’s so even if you’re not on the public boards.</p>
      <p>You can leave at any time.</p>
      <Buttons><Button id="join">Join this board</Button><Button plain data-signout="">Not you? Sign out</Button></Buttons>
      <Status id="message" />
    </Pane>
  </div>
  <State name="member" heading={<>You’re already on <span data-board="" />.</>}><p><a id="board" href="/account">Go to the board</a></p></State>
  <State name="used" heading="This invite is no good any more."><p>Ask the board’s owner for a new one.</p><p><Account /></p></State>
  <State name="trouble" heading="That didn’t work."><p id="trouble" /><Buttons><Button id="again">Try again</Button></Buttons></State>
</>;

export const GET = pageRoute(async (request) => {
  if (!boardsOpen()) return closedPage();
  const person = await signedIn(request);
  return reply({ title: "Join a friend board: cmux Wrapped", script: true, children: <>
    {person ? <Join person={person} /> : <SignIn state="start" heading="You’re invited to a friend board." next="/join">
      <p>It ranks a few people who use cmux. Sign in to see whose board it is. You don’t join until you say so.</p>
    </SignIn>}
    <None />
  </> });
});
