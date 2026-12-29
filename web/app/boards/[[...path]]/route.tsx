import { closedPage, pageRoute, reply } from "../../../components/reply.tsx";
import { Notice } from "../../../components/ui.tsx";
import { signedIn } from "../../../lib/auth.ts";
import { boardsOpen } from "../../../lib/boards.ts";
import { rpc } from "../../../lib/db.ts";
import { isId } from "../../../lib/http.ts";
import { html, page } from "../../../lib/page.ts";
import { ask, done, inviteLink, signInShares } from "../../../lib/parts.ts";
import { choose, METRICS, SELF_REPORTED, table, type Row } from "../../../lib/standings.ts";

type Member = Row & { id: string | null };
type Board = { name: string; mine: boolean; rows: Member[] };

/** For a board that doesn't exist and for one that somebody isn't on alike. Any difference would say which boards exist. */
const missing = () => reply({ title: "There’s no such board", status: 404, children: <Notice heading="There’s no such board.">
  <p>Or you’re not on it. Whoever owns a friend board can send you an invite link.</p>
  <p><a href="/account">Your account</a></p>
</Notice> });

const signedOut = () => page({ title: "Sign in to see this board: cmux Wrapped", script: "/site.js", body: html`<section class="row two">
<div class="pane ver">
<h1>Sign in to see this board.</h1>
<p>Only the people on a friend board can see it. Signing in takes you to your account, which links to every board you’re on.</p>
<p><button type="button" data-signin="/account">Sign in with GitHub</button></p>
<p id="message" role="status"></p>
</div>
${signInShares}
</section>` });

const account = html`<a href="/account">Your account</a>`;

/** What only the owner can do. public/board.js puts the chosen person in the dialog. */
const manage = (others: Member[]) => html`<div class="pane orc">
<h2>Invite people</h2>
<p>A new link stops the old one working. People who joined with it stay.</p>
<p class="buttons"><button type="button" id="renew">Make a new invite link</button></p>
<p id="message" role="status"></p>
<div id="fresh" hidden>${inviteLink}</div>
</div>
<div class="pane ult">
<h2>Your board</h2>
${others.length > 0 && html`<label for="member">Someone to remove</label>
<p class="buttons"><select id="member" autocomplete="off">${others.map(({ id, username }) => html`<option value="${id}">${username}</option>`)}</select><button type="button" data-ask="remove">Remove</button></p>`}
<p class="buttons"><button type="button" data-ask="delete">Delete the board</button></p>
</div>`;
const ownersDialogs = (at: string, name: string, [first]: Member[]) => html`${first && [
  ask("remove", `/api${at}/members/${first.id}`, html`Remove <span data-member>@${first.username}</span>?`,
    html`<p>They stop seeing this board, and it stops showing them. This also cancels the invite link, so they can’t come back with it. Make a new one to invite anyone else.</p>`, "Remove"),
  done("remove", html`<span data-member>@${first.username}</span> is off the board.`, "The invite link has stopped working too.", html`<a href="${at}">Back to the board</a>`)]}
${ask("delete", `/api${at}`, `Delete ${name}?`, html`<p>It goes for everyone on it, and can’t be brought back. Nobody’s link or numbers are deleted.</p>`, "Delete the board")}
${done("delete", "The board is deleted.", "Nobody can see it any more. Everyone’s own numbers are untouched.", account)}`;

const leave = html`<div class="pane ult">
<h2>Had enough?</h2>
<p>Leaving takes you and your numbers off this board. Your link stays.</p>
<p class="buttons"><button type="button" data-ask="leave">Leave this board</button></p>
</div>`;
const leaveDialogs = (at: string, name: string, me: string) => html`${ask("leave", `/api${at}/members/${me}`, `Leave ${name}?`,
  html`<p>You stop seeing the board, and it stops showing you. To come back you need an invite link.</p>`, "Leave")}
${done("leave", "You’ve left the board.", "It doesn’t show you or your numbers any more.", account)}`;

export const GET = pageRoute(async (request) => {
  if (!boardsOpen()) return closedPage();
  const [id = "", ...path] = new URL(request.url).pathname.split("/").slice(2), at = `/boards/${id}`, view = choose(at, path);
  if (!isId(id) || !view) return missing();
  const person = await signedIn(request);
  if (!person) return signedOut();
  const { period, metric, nav } = view;
  const board: Board | null = await rpc("friend_board", { p_board_id: id, p_profile_id: person.id, p_period: period.key, p_metric: metric });
  if (!board) return missing();
  const { name, mine, rows } = board, others = rows.filter((row) => row.id), [owners, ...rest] = name.split(" ");
  return page({ title: `${name}: cmux Wrapped`, script: mine ? "/board.js" : "/site.js", body: html`<section class="row board">
<div class="about">
<div class="pane vir">
<h1 id="board"><span class="name">${owners}</span> ${rest.join(" ")}</h1>
<p>${METRICS[metric].name}, ${period.name.toLowerCase()}, ${period.dates}</p>
<p class="small">${SELF_REPORTED}</p>
</div>
${nav}
</div>
<div class="friends">
${rows.every(({ value }) => value === null) && html`<div class="pane mar">
<h2>No numbers here yet.</h2>
<p>Run <code>cmux-wrapped share</code> on your Mac, and open the claim link it prints.</p>
</div>`}
${table(rows, metric, "board")}
<div class="tools">
${mine ? manage(others) : leave}
</div>
</div>
</section>
${mine ? ownersDialogs(at, name, others) : leaveDialogs(at, name, person.id)}` });
});
