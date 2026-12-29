// The account page: the public-boards tick, and creating a friend board. The two deletes only need site.ts.
import { $, finish, post, press, SAVED, send, signedOut } from "./site.ts";

export function account() {
  const listed = $<HTMLInputElement>("public"), create = $<HTMLButtonElement>("create");
  listed.addEventListener("change", async () => {
    const on = listed.checked;
    $("saved").textContent = "";
    listed.disabled = true;
    const { status, error } = await send("PATCH", "/api/me", { public: on });
    listed.disabled = false;
    if (document.activeElement === document.body) listed.focus(); // Being disabled took the focus away.
    if (status === 401) return signedOut();
    if (error && status !== SAVED) listed.checked = !on;
    // Without a clear answer, the change may have been saved after all.
    $("saved").textContent = !error ? on ? "Saved. Your numbers can show on the public boards." : "Saved. You’re off the public boards."
      : status === 0 || status >= 500 ? `${error} Reload the page to see what was saved.` : error;
  });

  if (create) press(create, async () => {
    const { status, error, url, invite_url } = await post("/api/boards");
    if (status === 401) return signedOut();
    if (error) return error;
    $("invite").textContent = invite_url;
    $<HTMLAnchorElement>("board").href = url;
    finish($("create-done"));
  }, $("made"));
}
