// What pages with buttons share: sending requests, signing in and out, asking before a delete, and copying a link.

/** Sends JSON, if there is any. Always answers with a status, which is 0 if nothing came back, and a sentence in `error` if it failed. */
export async function send(method, path, body) {
  try {
    const reply = await fetch(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await reply.json().catch(() => ({}));
    return reply.ok ? { status: reply.status, ...data } : { status: reply.status, error: data.error ?? "Something went wrong. Try again later." };
  } catch {
    return { status: 0, error: "The site can’t be reached. Check your connection and try again." };
  }
}
export const post = (path, body) => send("POST", path, body);

/** Runs what a button does once at a time. If it returns an error, that is shown and the button works again. */
export function press(button, action, message = document.getElementById("message")) {
  button.addEventListener("click", async () => {
    message.textContent = "";
    button.disabled = true;
    const error = await action();
    button.disabled = false; // Also on success, for people who come back with the Back button.
    if (!error) return;
    message.textContent = error;
    button.focus();
  });
}

for (const button of document.querySelectorAll("[data-signin]")) press(button, async () => {
  const { url, error } = await post("/auth/github", { next: button.dataset.signin });
  if (url) location.assign(url);
  return error;
});
for (const button of document.querySelectorAll("[data-signout]")) press(button, async () => {
  const { error } = await post("/auth/signout");
  if (!error) location.replace(location.pathname);
  return error;
});

export const SAVED = 424; // The change is saved, and only clearing old copies failed.
export const signedOut = () => location.replace("/account?signin=over"); // The hour is up, or the account was deleted elsewhere.

/** Leaves only this part of the page, once there is nothing more to do on the rest. */
export function finish(done) {
  for (const part of document.querySelector("main").children) part.hidden = part !== done;
  done.querySelector("h1").focus();
}

for (const button of document.querySelectorAll("[data-ask]")) {
  const step = document.getElementById(button.dataset.ask), done = document.getElementById(`${step.id}-done`), message = step.querySelector("[role=status]");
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
    if (error) done.querySelector("[role=status]").textContent = error;
    finish(done);
  }, message);
}

for (const button of document.querySelectorAll("[data-copy]")) button.addEventListener("click", async () => {
  const link = document.getElementById(button.dataset.copy), message = document.getElementById("copied");
  try {
    await navigator.clipboard.writeText(link.textContent);
    message.textContent = "Copied.";
  } catch {
    getSelection().selectAllChildren(link);
    message.textContent = "It couldn’t be copied for you. The link is selected, so copy it yourself.";
  }
});

/** For the pages that a secret link opens: shows one of their states. */
export function show(name) {
  for (const section of document.querySelectorAll("[data-state]")) section.hidden = section.dataset.state !== name;
  document.querySelector(`[data-state="${name}"] h1`).focus();
}
/** Says why a secret link didn't work, and forgets the token stored under `name` if it never will. */
export function failed(name, { status, error }) {
  if (status === 401) return location.reload(); // The hour is up. The token is kept, so signing in carries on from here.
  if (status === 410) sessionStorage.removeItem(name);
  else document.getElementById("trouble").textContent = error;
  show(status === 410 ? "used" : "trouble");
}
