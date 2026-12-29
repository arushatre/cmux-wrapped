import { avatar, signedIn, type Person } from "../../lib/auth.ts";
import { boardsOpen } from "../../lib/boards.ts";
import { db } from "../../lib/db.ts";
import { siteUrl } from "../../lib/http.ts";
import { html, page, pageRoute, type Html } from "../../lib/page.ts";

const NOTICES: Record<string, string> = {
  failed: "You weren’t signed in. Try again.",
  later: "Sign-in can’t be reached right now. Try again in a few minutes.",
  over: "You’re not signed in any more. Sign in again to carry on.",
};

const date = (time: string) => new Date(time).toLocaleDateString("en-GB", { day: "numeric", month: "long", year: "numeric", timeZone: "UTC" }).replaceAll(" ", "\u00a0");

/** A delete asks first, in a dialog, and then says what happened. public/account.js opens the one and shows the other. */
const ask = (name: string, path: string, question: string, list: Html, yes: string) => html`
<dialog id="${name}" aria-labelledby="${name}-title"><div class="pane ver">
<h2 id="${name}-title" tabindex="-1" autofocus>${question}</h2>
${list}
<p class="buttons"><button type="button" data-delete="${path}">${yes}</button><button type="button" class="plain" data-cancel>Cancel</button></p>
<p role="status"></p>
</div></dialog>`;
const done = (name: string, heading: string, text: string, link: Html) => html`
<section class="row one" id="${name}-done" hidden><div class="pane vir">
<h1 tabindex="-1">${heading}</h1>
<p role="status">${text}</p>
<p>${link}</p>
</div></section>`;

type Link = { id: string; created_at: string; updated_at: string };
const yourLink = (link?: Link) => link ? html`<p class="address"><a href="/s/${link.id}">${siteUrl(`/s/${link.id}`)}</a></p>
<p>Online since ${date(link.created_at)}. Last updated ${date(link.updated_at)}.</p>
<p class="buttons"><button type="button" data-ask="delete-link">Delete my link</button></p>`
  : boardsOpen() ? html`<p>None yet. Run <code>cmux-wrapped share</code> on your Mac and open the claim link it prints.</p>`
    : html`<p>None. Links can’t be attached while leaderboards are closed.</p>`;

/** The person's friend boards go here, as a pane with the class "wide". Empty until they are built. */
const friendBoards = html``;

const account = (person: Person, link?: Link) => html`<section class="row account">
<div class="pane mar who">
<img class="face" src="${avatar(person)}" alt="" width="80" height="80">
<h1 class="name">@${person.username}</h1>
<p>You’re signed in with GitHub. It lasts an hour.</p>
<p class="buttons"><button type="button" data-signout>Sign out</button></p>
<p id="message" role="status"></p>
</div>
<div class="pane chalk">
<h2>Your link</h2>
${yourLink(link)}
</div>
${friendBoards}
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
${ask("delete-account", "/api/me", "Delete your account?", html`<p>This can’t be undone. It deletes:</p>
<ul>
<li>your profile, and the email address GitHub sent</li>
<li>your link and its page</li>
<li>your numbers on every board</li>
<li>friend boards you own, for everyone on them</li>
<li>your place on other people’s boards</li>
</ul>
<p>A link that another Mac’s link replaced isn’t attached to you any more, so it stays online. Only <code>cmux-wrapped unshare</code> on that Mac removes it.</p>`, "Delete my account")}
${done("delete-account", "Your account is deleted.", "Everything on the list is gone, and you’re signed out. Decks on your Mac are untouched.", html`<a href="/account">Back to sign-in</a>`)}`;

export const GET = pageRoute(async (request) => {
  const person = await signedIn(request), signin = new URL(request.url).searchParams.get("signin") ?? "";
  const notice = Object.hasOwn(NOTICES, signin) && html`<p class="bar" role="status">${NOTICES[signin]}</p>`;
  const [link] = person ? await db("GET", `shares?profile_id=eq.${person.id}&select=id,created_at,updated_at`) : [];
  return page({ title: "Your account: cmux Wrapped", script: person ? "/account.js" : "/site.js", body: person ? html`${notice}${account(person, link)}` : html`${notice}<section class="row two">
<div class="pane ver">
<h1>Your account</h1>
<p>Only leaderboards need one. Decks and links work without it.</p>
<p><button type="button" data-signin="/account">Sign in with GitHub</button></p>
<p id="message" role="status"></p>
</div>
<div class="pane ult">
<h2>What signing in shares</h2>
<p>Your GitHub name and picture. GitHub also sends your email address, which is stored with the sign-in and never shown.</p>
</div>
</section>` });
});
