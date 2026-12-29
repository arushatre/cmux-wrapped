import { boardsOpen } from "../lib/boards.ts";
import { COMMAND } from "../lib/deck.ts";
import { siteUrl } from "../lib/http.ts";
import { html, page } from "../lib/page.ts";

// Made at build, so turning the boards on or off shows here after the next deployment, which Vercel needs for a changed setting anyway.
export const dynamic = "force-static";

const boards = html`<section class="row">
<div class="pane ver invite">
<h2>There are leaderboards. You’re not on them.</h2>
<div>
<p>Getting on one takes a share link, a GitHub sign-in and a tick. Then your GitHub name and picture show next to your numbers, for anyone to see. The numbers are self-reported, and nobody checks them.</p>
<p>Friend boards are for the people you invite.</p>
<p><a href="/leaderboard">See the leaderboards</a></p>
</div>
</div>
</section>`;

export const GET = () => page({
  title: "cmux Wrapped: find out what you did in all those panes", index: true,
  description: "An unofficial recap deck for cmux. One command, built from logs you already have. Nothing leaves your Mac unless you choose to share.",
  // The script isn't given as `script`, because the page works without it. A build without SITE_URL is only for looking at.
  head: html`<meta property="og:type" content="website">
<meta property="og:title" content="cmux Wrapped">
<meta property="og:description" content="Find out what you did in all those panes. One command, and nothing leaves your Mac unless you choose to share. Unofficial.">
<meta property="og:image" content="${process.env.SITE_URL ? siteUrl("/sample.png") : "/sample.png"}">
<meta property="og:image:width" content="2196">
<meta property="og:image:height" content="960">
<meta property="og:image:alt" content="Four cards from a sample deck: workspaces, focus time, a heatmap and a personality">
<meta name="twitter:card" content="summary_large_image">
<script type="module" src="/landing.js"></script>`,
  body: html`<section class="row hero">
<div class="pane ver pitch">
<h1>Find out what you did in all those panes.</h1>
<p>cmux Wrapped turns the logs cmux already keeps into a recap deck. It takes one command, and nothing leaves your Mac unless you choose to share.</p>
<div class="run"><code id="cmd">${COMMAND}</code><button id="copy" type="button" aria-live="polite">Copy</button></div>
<p class="small">Needs macOS, cmux and <a href="https://docs.astral.sh/uv/getting-started/installation/">uv</a>. No cmux? Add <code>--demo</code> to see the sample.</p>
</div>
<div class="vir sampler">
<iframe src="/demo#2" title="Sample deck with made-up data"></iframe>
<p>This is sample data about nobody. Click or swipe through it, or <a href="/demo">open it on its own</a>.</p>
</div>
</section>

<section class="row promise" aria-label="Privacy">
<div class="pane mar a"><h2>Nothing leaves your Mac unless you choose to share.</h2><p>The deck is one HTML file on your disk. It has no account, server or telemetry behind it, and it loads nothing from the internet.</p></div>
<div class="pane ult b"><h2>It counts. It doesn’t quote.</h2><p>Prompt text, command arguments and file contents are dropped before anything is saved. What’s left is times, counts and names.</p><p><a href="/privacy">What sharing sends, and how to delete it</a></p></div>
<div class="pane orc c"><h2>Images hide names</h2><p>Saved images say “Project A” unless you choose otherwise.</p></div>
<div class="pane chalk d"><h2>Hands off cmux</h2><p>Its files are only ever read, never changed.</p></div>
</section>

${boardsOpen() && boards}

<section class="row keep">
<div class="pane vir">
<h2>Keep it running for a fuller deck</h2>
<p>cmux deletes its event log after about 32&nbsp;MB, which can be a week for a busy user. Two small background jobs can save the counts before they go.</p>
<pre>uv tool install ${COMMAND.replace("uvx ", "")}
cmux-wrapped install</pre>
<p class="small">It shows what it will add and store, then asks. <code>cmux-wrapped uninstall</code> turns it off.</p>
</div>
<div class="pane chalk">
<h2>Fair questions</h2>
<dl>
<div><dt>I don’t use Claude Code.</dt><dd>You still get a deck. Every agent cmux reports is counted. Only the token card needs Claude Code.</dd></div>
<div><dt>Will it cover my whole year?</dt><dd>Only if it was collecting all year. Every card shows the dates it really covers.</dd></div>
<div><dt>Can my team see mine?</dt><dd>Only what you send them. <code>cmux-wrapped share</code> makes a link with numbers and no names, after showing you all of it. <code>--hide-names</code> makes a deck with no project or workspace names in it.</dd></div>
</dl>
</div>
</section>` });
