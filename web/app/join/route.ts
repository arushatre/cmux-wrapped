import { avatar, signedIn } from "../../lib/auth.ts";
import { closedPage, pageRoute } from "../../components/reply.tsx";
import { boardsOpen } from "../../lib/boards.ts";
import { html, page } from "../../lib/page.ts";
import { signInShares, state } from "../../lib/parts.ts";

const seen = html`<p>Everyone on it sees your GitHub name and picture, and your numbers for the weeks and years you share. That’s so even if you’re not on the public boards.</p>`;

const none = state("none", "mar", "This page needs an invite link.",
  html`<p>Whoever owns the friend board can send you one.</p><p><a href="/account">Your account</a></p>`);

const signedOut = html`<section class="row two" data-state="start">
<div class="pane ver">
<h1 tabindex="-1">You’re invited to a friend board.</h1>
<p>It ranks a few people who use cmux. Sign in to see whose board it is. You don’t join until you say so.</p>
<p><button type="button" data-signin="/join">Sign in with GitHub</button></p>
<p id="message" role="status"></p>
</div>
${signInShares}
</section>
${none}`;

export const GET = pageRoute(async (request) => {
  if (!boardsOpen()) return closedPage();
  const person = await signedIn(request);
  return page({ title: "Join a friend board: cmux Wrapped", script: "/join.js", body: !person ? signedOut : html`
${state("start", "mar", "Looking at the link…", html``, false)}
<section class="row two" data-state="confirm" hidden>
<div class="pane mar">
<h1 tabindex="-1">Join <span data-board></span>?</h1>
<p id="count"></p>
</div>
<div class="pane orc">
<img class="face" src="${avatar(person)}" alt="" width="80" height="80">
<h2>You’d join as <span class="name">@${person.username}</span></h2>
${seen}
<p>You can leave at any time.</p>
<p class="buttons"><button type="button" id="join">Join this board</button><button type="button" class="plain" data-signout>Not you? Sign out</button></p>
<p id="message" role="status"></p>
</div>
</section>
${state("member", "vir", html`You’re already on <span data-board></span>.`, html`<p><a id="board" href="/account">Go to the board</a></p>`)}
${state("used", "orc", "This invite is no good any more.", html`<p>Ask the board’s owner for a new one.</p><p><a href="/account">Your account</a></p>`)}
${state("trouble", "orc", "That didn’t work.", html`<p id="trouble"></p><p><button type="button" id="again">Try again</button></p>`)}
${none}` });
});
