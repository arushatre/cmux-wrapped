// Pieces that several pages have, each with its half in public/site.js.
import "server-only";
import { html, type Html } from "./page.ts";

export const REPO = "https://github.com/arushatre/cmux-wrapped";
/** Where people write about something that isn't for a public issue. */
export const reportForm = html`<a href="${REPO}/security/advisories/new">private report form</a>`;

/** One thing a page for a secret link can show. Its script picks which. Headings take focus when they appear, so screen readers say them. */
export const state = (name: string, colour: string, heading: string | Html, rest: Html, hidden = true) =>
  html`<section class="row one" data-state="${name}" ${hidden && html`hidden`}><div class="pane ${colour}">
<h1 tabindex="-1">${heading}</h1>
${rest}
</div></section>
`;

export const signInShares = html`<div class="pane ult">
<h2>What signing in shares</h2>
<p>Your GitHub name and picture. GitHub also sends your email address and basic profile details. They’re kept with the sign-in, and the email address is never shown.</p>
</div>`;

/** What can't be undone asks first, in a dialog, and then says what happened. A button with data-ask opens it. */
export const ask = (name: string, path: string, question: string | Html, list: Html, yes: string) => html`
<dialog id="${name}" aria-labelledby="${name}-title"><div class="pane ver">
<h2 id="${name}-title" tabindex="-1" autofocus>${question}</h2>
${list}
<p class="buttons"><button type="button" data-delete="${path}">${yes}</button><button type="button" class="plain" data-cancel>Cancel</button></p>
<p role="status"></p>
</div></dialog>`;
export const done = (name: string, heading: string | Html, text: string | Html, link: Html) => html`
<section class="row one" id="${name}-done" hidden><div class="pane vir">
<h1 tabindex="-1">${heading}</h1>
<p role="status">${text}</p>
<p>${link}</p>
</div></section>`;

/** Where a new invite link appears. */
export const inviteLink = html`<p class="address" id="invite"></p>
<p class="small">Copy it now: it’s only shown once. Anyone who has it can join.</p>
<p class="buttons"><button type="button" data-copy="invite">Copy the link</button></p>
<p id="copied" role="status"></p>`;
