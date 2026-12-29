import { pageRoute } from "../../components/reply.tsx";
import { avatar, signedIn, type Person } from "../../lib/auth.ts";
import { boardsOpen } from "../../lib/boards.ts";
import { db, rpc } from "../../lib/db.ts";
import { siteUrl } from "../../lib/http.ts";
import { html, page, type Html } from "../../lib/page.ts";
import { ask, done, inviteLink, reportForm, signInShares } from "../../lib/parts.ts";

const NOTICES: Record<string, Html> = {
  failed: html`You weren’t signed in. Try again. If it keeps happening, write to the site’s owner through GitHub’s ${reportForm}.`,
  later: html`Sign-in can’t be reached right now. Try again in a few minutes.`,
  over: html`You’re not signed in any more. Sign in again to carry on.`,
};

const date = (time: string) => new Date(time).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).replaceAll(" ", "\u00a0");

type Link = { id: string; created_at: string; updated_at: string };
const yourLink = (link?: Link) => link ? html`<p class="address"><a href="/s/${link.id}">${siteUrl(`/s/${link.id}`)}</a></p>
<p>Online since ${date(link.created_at)}. Last updated ${date(link.updated_at)}.</p>
<p class="buttons"><button type="button" data-ask="delete-link">Delete my link</button></p>`
  : boardsOpen() ? html`<p>None yet. Run <code>cmux-wrapped share</code> on your Mac and open the claim link it prints.</p>`
    : html`<p>None. Links can’t be attached while leaderboards are closed.</p>`;

type Board = { id: string; name: string; mine: boolean; members: number };
const friendBoards = (boards: Board[]) => html`<div class="pane vir wide">
<h2>Friend boards</h2>
${boards.length ? html`<ul class="boards">
${boards.map(({ id, name, members }) => html`<li><a href="/boards/${id}">${name}</a> <span class="small">${members === 1 ? "Only you so far" : `${members} people`}</span></li>
`)}</ul>` : html`<p>None yet. Create one and send people its invite link. Only the people on it can see it, and joining takes a GitHub account.</p>`}
${boards.filter(({ mine }) => mine).length < 10 ? html`<p class="buttons"><button type="button" id="create">Create a friend board</button></p>
<p id="made" role="status"></p>` : html`<p>You own 10 boards, which is the most. Delete one to make another.</p>`}
</div>`;

const account = (person: Person, link?: Link, boards?: Board[]) => html`<section class="row account">
<div class="pane mar who">
<img class="face" src="${avatar(person)}" alt="" width="80" height="80">
<h1 class="name">@${person.username}</h1>
<p>You’re signed in with GitHub. A sign-in lasts an hour.</p>
<p class="buttons"><button type="button" data-signout>Sign out</button></p>
<p id="message" role="status"></p>
</div>
<div class="pane chalk">
<h2>Your link</h2>
${yourLink(link)}
</div>
${boards && friendBoards(boards)}
<div class="pane orc yes">
<h2>Public boards</h2>
<label><input type="checkbox" id="public" autocomplete="off" ${person.public && html`checked`}><span>Show me on the public boards</span></label>
<p class="small">Anyone can see your GitHub name, picture and numbers there. Friend boards work without it.${!boardsOpen() && " Leaderboards aren’t open right now."}</p>
<p id="saved" role="status"></p>
</div>
<div class="pane ult">
<h2>Leaving?</h2>
<p>Deleting your account removes everything here. You see the list first.</p>
<p class="buttons"><button type="button" data-ask="delete-account">Delete my account</button></p>
</div>
</section>
${link && [ask("delete-link", "/api/me/share", "Delete your link?", html`<p>The page and its preview image go offline, and your numbers leave every board. Your account and friend boards stay.</p>
<p>Running <code>cmux-wrapped share</code> on that Mac again puts it back online.</p>`, "Delete my link"),
  done("delete-link", "Your link is deleted.", "The page is offline and your numbers are off the boards. Chat apps may keep their own copy of the preview image.", html`<a href="/account">Your account</a>`)]}
${boards && html`<section class="row one" id="create-done" hidden><div class="pane vir">
<h1 tabindex="-1">Your board is ready. Invite people.</h1>
${inviteLink}
<p><a id="board" href="/account">Go to the board</a></p>
</div></section>`}
${ask("delete-account", "/api/me", "Delete your account?", html`<p>This can’t be undone. It deletes:</p>
<ul>
<li>your profile, your sign-in and the email address kept with it</li>
<li>your link and its page</li>
<li>your numbers on every board</li>
<li>friend boards you own, for everyone on them</li>
<li>your place on other people’s boards</li>
</ul>
<p>A link that another Mac’s link replaced isn’t attached to you any more, so it stays online. Only <code>cmux-wrapped unshare</code> on that Mac removes it.</p>
<p>Supabase, which runs the sign-in, and Vercel keep logs of their own. Deleting here doesn’t reach those.</p>`, "Delete my account")}
${done("delete-account", "Your account is deleted.", "Everything on the list is gone, and you’re signed out. Decks on your Mac are untouched.", html`<a href="/account">Back to sign-in</a>`)}`;

export const GET = pageRoute(async (request) => {
  const person = await signedIn(request), signin = new URL(request.url).searchParams.get("signin") ?? "";
  const notice = Object.hasOwn(NOTICES, signin) && html`<p class="bar" role="status">${NOTICES[signin]}</p>`;
  const [links, boards] = person ? await Promise.all([db("GET", `shares?profile_id=eq.${person.id}&select=id,created_at,updated_at`),
    boardsOpen() ? rpc("my_boards", { p_profile_id: person.id }) : undefined]) : [];
  return page({ title: "Your account: cmux Wrapped", script: person ? "/account.js" : "/site.js", body: person ? html`${notice}${account(person, links[0], boards)}` : html`${notice}<section class="row two">
<div class="pane ver">
<h1>Your account</h1>
<p>Only leaderboards need one. Decks and links work without it.</p>
<p><button type="button" data-signin="/account">Sign in with GitHub</button></p>
<p id="message" role="status"></p>
</div>
${signInShares}
</section>` });
});
