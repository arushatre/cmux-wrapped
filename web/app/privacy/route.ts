import { html, page } from "../../lib/page.ts";

export const dynamic = "force-static";

const REPO = "https://github.com/arushatre/cmux-wrapped";
/** Everything in an upload. tests/landing.test.ts fails if the API takes a field that isn't here. */
const UPLOAD = {
  "Dates": "the first and last day covered by the whole deck, and by the events, prompts and tokens in it",
  "Personality": "which one you got",
  "Agents": "which known agents you used, most used first. Any other is sent as “other”",
  "Workspaces": "how many, tabs and split panes opened, the most open at once, switches, and the longest time one was neglected",
  "Focus": "total time, days with any, and the longest block",
  "Prompts": "how many, days with any, and the longest streak",
  "Requests from agents": "how many, answered, approved and denied, the median response time, and the time agents waited on you",
  "Agent work": "total time, runs, the most at once, the longest run, time while you were elsewhere, tool calls, and finished subagents",
  "Totals": "projects, sessions, output tokens, and tokens read from cache",
  "This week, last week, the deck’s year and, in January, this year": "for each, the days covered, focus time, prompts, the most workspaces open at once and the most agents at once",
  "The heatmap": html`only if you add <code>--heatmap</code>: focus time or prompts for each hour of each weekday, which reveals your daily schedule`,
  "A version number": "for the upload’s format",
};

export const GET = () => page({
  title: "Privacy: cmux Wrapped", index: true,
  description: "What cmux Wrapped keeps on your Mac, what sharing sends, who can see it, and how to delete it.",
  body: html`<section class="row policy">
<div class="pane ver">
<h1>Privacy, in plain words.</h1>
<p>cmux Wrapped sends nothing while it makes your deck. Only <code>cmux-wrapped share</code> puts anything online, and only after you say yes.</p>
<p class="small">Last updated 29 December 2026.</p>
</div>
<div class="pane chalk tall">
<h2>What sharing sends</h2>
<p>All of it is printed before you’re asked, and this is everything it can hold:</p>
<dl>
${Object.entries(UPLOAD).map(([name, what]) => html`<div><dt>${name}</dt><dd>${what}.</dd></div>
`)}</dl>
<p>Names of workspaces, projects, folders, commands, models and custom tools are never sent, nor are prompts. The key that lets you change or delete the link goes along, and the site keeps only a one-way hash of it.</p>
</div>
<div class="pane ult">
<h2>Who can open a link</h2>
<p>Anyone who has it, without signing in. The page doesn’t say who you are, and search engines are asked not to list it.</p>
<p>Chat apps and social sites may keep their own copy of the preview image, even after you delete the link.</p>
<p>The site’s owner can read whatever is stored here.</p>
</div>

<div class="pane orc">
<h2>If you sign in with GitHub</h2>
<p>Only leaderboards need it. The site stores your GitHub id and username, and which link is yours.</p>
<p>GitHub also sends your email address and basic profile details. They’re kept with the sign-in, and the email address is never shown.</p>
</div>
<div class="pane vir">
<h2>Who sees you on a leaderboard</h2>
<p>Nobody is on the public boards without ticking “Show me on the public boards”. With it on, anyone can see your GitHub name and picture, your focus time, prompts, most workspaces open and most agents at once, the days they cover, and when you updated them.</p>
<p>You can untick it on <a href="/account">your account page</a>.</p>
<p>Only its members can see a friend board. They see your GitHub name and picture, and the same numbers and dates, whether or not you ticked the public one.</p>
</div>

<div class="pane mar">
<h2>Cookies and IP addresses</h2>
<p>There are two cookies, both only for signing in. <code>__Host-signin</code> lasts ten minutes and <code>__Host-session</code> an hour. There is no tracking, and there are no ads or analytics.</p>
<p>To stop floods, the site counts how often an address shares, deletes, signs in or changes something. It stores a keyed hash of the address that changes daily, never the address. A daily clean-up removes it after a day or two.</p>
<p>Vercel runs the site, and Supabase the database and sign-in. Both keep their own request logs, which can hold your IP address. Profile pictures load from GitHub, so GitHub sees a request from your browser too.</p>
</div>
<div class="pane chalk">
<h2>Deleting things</h2>
<dl>
<div><dt><code>cmux-wrapped unshare</code></dt><dd>Deletes the link: its numbers, page and preview image, and its place on every board.</dd></div>
<div><dt>“Delete my link” on <a href="/account">your account page</a></dt><dd>The same, for the link attached to your account. The account stays.</dd></div>
<div><dt>“Delete my account”, also there</dt><dd>Deletes your sign-in, profile, attached link and numbers, the friend boards you own, and your place on other people’s.</dd></div>
</dl>
<p>To remove everything, run <code>unshare</code> and delete your account. A link that you never attached, or that another Mac’s link replaced, is only deleted from the Mac that made it. A link never expires by itself.</p>
</div>

<div class="pane orc">
<h2>What can linger</h2>
<p>Deleted pages normally go at once. If a stored copy can’t be cleared, you’re told, and the page may still open until the site rechecks it, on a visit an hour or more later. A public board can show an old row for about five minutes.</p>
<p>Deleting here doesn’t reach Vercel’s and Supabase’s logs, or copies that other people and apps have made.</p>
</div>
<div class="pane ult">
<h2>Lost the key, or have a question?</h2>
<p>The key to your link is in <code>~/.cmux-wrapped/share.json</code>. If that file is gone and the link is attached to your account, delete it from <a href="/account">your account page</a>.</p>
<p>If it isn’t attached, nothing proves that it’s yours, but you can ask the site’s owner to remove it. Send its address through GitHub’s <a href="${REPO}/security/advisories/new">private report form</a>, not a public issue, where everyone could open it.</p>
<p>General questions are welcome as <a href="${REPO}/issues">issues</a>.</p>
</div>
</section>` });
