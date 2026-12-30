import { Board, Ranks } from "../../../components/board.tsx";
import { Account, Ask, Button, Buttons, Done, Heading, InviteLink, Name, SignIn, Status } from "../../../components/parts.tsx";
import { closedPage, pageRoute, reply } from "../../../components/reply.tsx";
import { Notice, Pane } from "../../../components/ui.tsx";
import { signedIn } from "../../../lib/auth.ts";
import { boardsOpen } from "../../../lib/boards.ts";
import { rpc } from "../../../lib/db.ts";
import { COMMAND } from "../../../lib/deck.ts";
import { isId } from "../../../lib/http.ts";
import { choose, METRICS, type Row } from "../../../lib/standings.ts";

type Member = Row & { id: string | null };
type Friends = { name: string; mine: boolean; rows: Member[] };

/** For a board that doesn't exist and for one that somebody isn't on alike. Any difference would say which boards exist. */
const missing = () => reply({ title: "There’s no such board", status: 404, children: <Notice heading="There’s no such board.">
  <p>Or you’re not on it. Whoever owns a friend board can send you an invite link.</p>
  <p><Account /></p>
</Notice> });

const signedOut = () => reply({ title: "Sign in to see this board: cmux Wrapped", script: true, children: <SignIn heading="Sign in to see this board." next="/account">
  <p>Only the people on a friend board can see it. Signing in takes you to your account, which links to every board you’re on.</p>
</SignIn> });

/** What only the owner can do. client/board.ts puts the chosen person in the dialog. */
const Manage = ({ others }: { others: Member[] }) => <>
  <Pane className="flex flex-col gap-3">
    <Heading>Invite people</Heading>
    <p>A new link stops the old one working. People who joined with it stay.</p>
    <Buttons><Button id="renew">Make a new invite link</Button></Buttons>
    <Status id="message" />
    <div id="fresh" hidden><InviteLink /></div>
  </Pane>
  <Pane className="flex flex-col gap-3">
    <Heading>Your board</Heading>
    {others.length > 0 && <>
      <label htmlFor="member">Someone to remove</label>
      <p className="flex flex-wrap gap-2"><select id="member" autoComplete="off" className="flex-1">{others.map(({ id, username }) => <option key={id} value={id!}>{username}</option>)}</select><Button plain data-ask="remove">Remove</Button></p>
    </>}
    <Buttons><Button plain data-ask="delete">Delete the board</Button></Buttons>
  </Pane>
</>;
const Chosen = ({ children }: { children: string }) => <span data-member="" className="wrap-anywhere">{`@${children}`}</span>;
const OwnersDialogs = ({ at, name, others: [first] }: { at: string; name: string; others: Member[] }) => <>
  {first && <>
    <Ask name="remove" path={`/api${at}/members/${first.id}`} question={<>Remove <Chosen>{first.username}</Chosen>?</>} yes="Remove from the board">
      <p>They stop seeing this board, and it stops showing them. This also cancels the invite link, so they can’t come back with it. Make a new one to invite anyone else.</p>
    </Ask>
    <Done name="remove" heading={<><Chosen>{first.username}</Chosen> is off the board.</>} text="The invite link has stopped working too." link={<a href={at}>Back to the board</a>} />
  </>}
  <Ask name="delete" path={`/api${at}`} question={`Delete ${name}?`} yes="Delete the board"><p>It goes for everyone on it, and can’t be brought back. Nobody’s link or numbers are deleted.</p></Ask>
  <Done name="delete" heading="The board is deleted." text="Nobody can see it any more. Everyone’s own numbers are untouched." link={<Account />} />
</>;

const Leave = () => <Pane className="flex flex-col gap-3">
  <Heading>Had enough?</Heading>
  <p>Leaving takes you and your numbers off this board. Your link stays.</p>
  <Buttons><Button plain data-ask="leave">Leave this board</Button></Buttons>
</Pane>;
const LeaveDialogs = ({ at, name, me }: { at: string; name: string; me: string }) => <>
  <Ask name="leave" path={`/api${at}/members/${me}`} question={`Leave ${name}?`} yes="Leave this board"><p>You stop seeing the board, and it stops showing you. To come back you need an invite link.</p></Ask>
  <Done name="leave" heading="You’ve left the board." text="It doesn’t show you or your numbers any more." link={<Account />} />
</>;

export const GET = pageRoute(async (request) => {
  if (!boardsOpen()) return closedPage();
  const [id = "", ...path] = new URL(request.url).pathname.split("/").slice(2), at = `/boards/${id}`, view = choose(at, path);
  if (!isId(id) || !view) return missing();
  const person = await signedIn(request);
  if (!person) return signedOut();
  const { period, metric } = view;
  const board: Friends | null = await rpc("friend_board", { p_board_id: id, p_profile_id: person.id, p_period: period.key, p_metric: metric });
  if (!board) return missing();
  const { name, mine, rows } = board, others = rows.filter((row) => row.id), [owners, ...rest] = name.split(" ");
  return reply({ title: `${name}: cmux Wrapped`, script: true, children: <>
    <Board view={view} title={<><Name>{owners}</Name>{` ${rest.join(" ")}`}</>} what={`${METRICS[metric].name}, ${period.name.toLowerCase()}, ${period.dates}`}>
      {rows.every(({ value }) => value === null) && <Pane className="ringed flex flex-col gap-3 bg-surface">
        <Heading>No numbers here yet.</Heading>
        <p>Run <code className="wrap-anywhere">{`${COMMAND} share`}</code> on your Mac, and open the claim link it prints.</p>
      </Pane>}
      <Ranks rows={rows} metric={metric} />
      <div className="grid gap-2 xl:grid-cols-2">{mine ? <Manage others={others} /> : <Leave />}</div>
    </Board>
    {mine ? <OwnersDialogs at={at} name={name} others={others} /> : <LeaveDialogs at={at} name={name} me={person.id} />}
  </> });
});
