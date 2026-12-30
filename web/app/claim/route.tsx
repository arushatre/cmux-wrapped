import { Account, Button, Buttons, Face, Heading, Name, SignIn, State, Status } from "../../components/parts.tsx";
import { closedPage, pageRoute, reply } from "../../components/reply.tsx";
import { Pane } from "../../components/ui.tsx";
import { avatar, signedIn, type Person } from "../../lib/auth.ts";
import { boardsOpen } from "../../lib/boards.ts";
import { COMMAND } from "../../lib/deck.ts";

const None = () => <State name="none" heading="This page needs a claim link."><p>Run <code className="wrap-anywhere">{`${COMMAND} share`}</code> on your Mac and open the claim link it prints.</p><p><Account /></p></State>;

const Claim = ({ person }: { person: Person }) => <>
  <State name="start" shown heading="Looking at the link…" />
  <div data-state="confirm" hidden className="grid flex-1 gap-2 lg:grid-cols-[45fr_55fr] lg:grid-rows-[1fr_auto]">
    <Pane className="flex flex-col justify-center gap-6">
      <Face src={avatar(person)} />
      <h1 tabIndex={-1} className="lit pb-1 text-[clamp(30px,3.6vw,54px)] leading-[1.06] font-semibold tracking-[-.03em]">{"These numbers will be attached to "}<Name>{`@${person.username}`}</Name></h1>
    </Pane>
    <Pane className="ringed flex flex-col justify-center gap-4 bg-surface lg:row-span-2">
      <Heading id="numbers">The numbers</Heading>
      <table aria-labelledby="numbers" className="w-full border-collapse font-mono text-[clamp(12.5px,1.5vw,20px)] tabular-nums [&_small]:block [&_small]:text-[11px] sm:[&_small]:text-[13px] [&_td]:py-3 [&_td]:pl-2 [&_td]:text-right [&_th]:py-3 [&_th]:pl-2 [&_th]:text-right [&>thead_th]:align-bottom [&_th]:font-normal [&_th]:text-quiet [&_tr>:first-child]:pl-0 [&_tr>:first-child]:text-left [&_tr>:first-child]:font-sans [&_tr>:first-child]:text-[14px] [&>tbody>tr]:border-t [&>tbody>tr]:border-line"><thead /><tbody /></table>
      <p className="text-sm/6 text-quiet">If these aren’t yours, close this page. Nothing has been attached.</p>
    </Pane>
    <Pane className="flex flex-col gap-3">
      <p id="replaces" hidden>You already have a link. This one replaces it on the boards. The old link stays online.</p>
      <label className="flex min-h-11 cursor-pointer items-center gap-3 text-lg"><input type="checkbox" id="public" /><span>Show me on the public boards</span></label>
      <p className="text-sm/6 text-quiet">Friend boards work without it.</p>
      <Buttons><Button id="claim">Attach these numbers</Button><Button plain data-signout="">Not you? Sign out</Button></Buttons>
      <Status id="message" />
    </Pane>
  </div>
  <State name="done" heading={<>{"Attached to "}<Name>{`@${person.username}`}</Name></>}><p id="listed" /><p className="flex flex-wrap gap-x-6 gap-y-2"><a id="link" href="/account">See your link</a><Account /></p></State>
  <State name="used" heading="This link is spent."><p>It was used or replaced, or it has expired. Run <code>cmux-wrapped share</code> again for a new one.</p><p><Account /></p></State>
  <State name="trouble" heading="That didn’t work."><p id="trouble" /><Buttons><Button id="again">Try again</Button></Buttons></State>
</>;

export const GET = pageRoute(async (request) => {
  if (!boardsOpen()) return closedPage();
  const person = await signedIn(request);
  return reply({ title: "Claim your numbers: cmux Wrapped", script: true, children: <>
    {person ? <Claim person={person} /> : <SignIn state="start" heading="Put your name on your numbers." next="/claim">
      <p>This attaches your link to your GitHub account, for leaderboards. You see the numbers first, and nothing is attached until you say so.</p>
    </SignIn>}
    <None />
  </> });
});
