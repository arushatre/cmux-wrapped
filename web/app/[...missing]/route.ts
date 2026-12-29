import { html, page } from "../../lib/page.ts";

// Every address that no other route has. Next.js's own 404 page needs inline scripts and styles, which the security policy forbids.
export const dynamic = "force-dynamic"; // Otherwise each wrong address would be stored.
export const GET = () => page({ title: "There’s no page here: cmux Wrapped", status: 404, body: html`<section class="row one"><div class="pane mar">
<h1>There’s no page here.</h1>
<p>Check the address, or start from the <a href="/">front page</a>.</p>
</div></section>` });
