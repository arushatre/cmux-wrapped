// The account page: the public-boards tick, and the two deletes, which ask first.
import { press, send } from "/site.js";

const $ = (id) => document.getElementById(id), listed = $("public"), SAVED = 424; // The change is saved, and only clearing old copies failed.
const signedOut = () => location.replace("/account?signin=over"); // The hour is up, or the account was deleted elsewhere.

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

for (const button of document.querySelectorAll("[data-ask]")) {
  const step = $(button.dataset.ask), done = $(`${step.id}-done`), message = step.querySelector("[role=status]");
  const yes = step.querySelector("[data-delete]"), cancel = step.querySelector("[data-cancel]");
  button.addEventListener("click", () => {
    message.textContent = "";
    step.showModal(); // Takes the focus, keeps it, and gives it back to the button.
  });
  cancel.addEventListener("click", () => step.close());
  step.addEventListener("cancel", (event) => { if (yes.disabled) event.preventDefault(); }); // Too late: it is being deleted.
  press(yes, async () => {
    cancel.disabled = true;
    const { status, error } = await send("DELETE", yes.dataset.delete);
    cancel.disabled = false;
    if (status === 401) return signedOut();
    if (error && status !== SAVED) return error;
    step.close();
    for (const part of document.querySelector("main").children) part.hidden = part !== done;
    if (error) done.querySelector("[role=status]").textContent = error;
    done.querySelector("h1").focus();
  }, message);
}
