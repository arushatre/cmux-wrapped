import { avatar, signedIn } from "../../lib/auth.ts";
import { html, page, pageRoute } from "../../lib/page.ts";

const NOTICES: Record<string, string> = {
  failed: "You weren’t signed in. Try again.",
  later: "Sign-in can’t be reached right now. Try again in a few minutes.",
};

export const GET = pageRoute(async (request) => {
  const person = await signedIn(request), signin = new URL(request.url).searchParams.get("signin") ?? "";
  const notice = Object.hasOwn(NOTICES, signin) && html`<p class="bar" role="status">${NOTICES[signin]}</p>`;
  return page({ title: "Your account: cmux Wrapped", script: "/site.js", body: person ? html`${notice}<section class="row one"><div class="pane mar">
<img class="face" src="${avatar(person)}" alt="" width="80" height="80">
<h1 class="name">@${person.username}</h1>
<p>You’re signed in with GitHub. It lasts an hour.</p>
<p><button type="button" data-signout>Sign out</button></p>
<p id="message" role="status"></p>
</div></section>` : html`${notice}<section class="row two">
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
