import { avatar, signedIn } from "../../lib/auth.ts";
import { closedPage, pageRoute } from "../../components/reply.tsx";
import { boardsOpen } from "../../lib/boards.ts";
import { html, page } from "../../lib/page.ts";
import { signInShares, state } from "../../lib/parts.ts";

const none = state("none", "mar", "This page needs a claim link.",
  html`<p>Run <code>cmux-wrapped share</code> on your Mac and open the claim link it prints.</p><p><a href="/account">Your account</a></p>`);

const signedOut = html`<section class="row two" data-state="start">
<div class="pane ver">
<h1 tabindex="-1">Put your name on your numbers.</h1>
<p>This attaches your link to your GitHub account, for leaderboards. You see the numbers first, and nothing is attached until you say so.</p>
<p><button type="button" data-signin="/claim">Sign in with GitHub</button></p>
<p id="message" role="status"></p>
</div>
${signInShares}
</section>
${none}`;

export const GET = pageRoute(async (request) => {
  if (!boardsOpen()) return closedPage();
  const person = await signedIn(request);
  return page({ title: "Claim your numbers: cmux Wrapped", script: "/claim.js", body: !person ? signedOut : html`
${state("start", "mar", "Looking at the link…", html``, false)}
<section class="row confirm" data-state="confirm" hidden>
<div class="pane mar who">
<img class="face" src="${avatar(person)}" alt="" width="80" height="80">
<h1 tabindex="-1">These numbers will be attached to <span class="name">@${person.username}</span></h1>
</div>
<div class="pane chalk numbers">
<h2 id="numbers">The numbers</h2>
<table aria-labelledby="numbers"><thead></thead><tbody></tbody></table>
<p class="small">If these aren’t yours, close this page. Nothing has been attached.</p>
</div>
<div class="pane orc yes">
<p id="replaces" hidden>You already have a link. This one replaces it on the boards. The old link stays online.</p>
<label><input type="checkbox" id="public"><span>Show me on the public boards</span></label>
<p class="small">Friend boards work without it.</p>
<p class="buttons"><button type="button" id="claim">Attach these numbers</button><button type="button" class="plain" data-signout>Not you? Sign out</button></p>
<p id="message" role="status"></p>
</div>
</section>
${state("done", "vir", html`Attached to <span class="name">@${person.username}</span>`, html`<p id="listed"></p><p class="links"><a id="link" href="/account">See your link</a><a href="/account">Your account</a></p>`)}
${state("used", "orc", "This link is spent.", html`<p>It was used or replaced, or it has expired. Run <code>cmux-wrapped share</code> again for a new one.</p><p><a href="/account">Your account</a></p>`)}
${state("trouble", "orc", "That didn’t work.", html`<p id="trouble"></p><p><button type="button" id="again">Try again</button></p>`)}
${none}` });
});
