// What pages with buttons share: sending requests, signing in and out, asking before a delete, and copying a link.
export const $ = <Kind extends HTMLElement = HTMLElement>(id: string) => document.getElementById(id) as Kind;
const all = (selector: string) => document.querySelectorAll<HTMLButtonElement>(selector);

type Reply = { status: number; error?: string; [field: string]: any };
/** Sends JSON, if there is any. Always answers with a status, which is 0 if nothing came back, and a sentence in `error` if it failed. */
export async function send(method: string, path: string, body?: unknown): Promise<Reply> {
  try {
    const reply = await fetch(path, { method, headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    const data = await reply.json().catch(() => ({}));
    return reply.ok ? { status: reply.status, ...data } : { status: reply.status, error: data.error ?? "Something went wrong. Try again later." };
  } catch {
    return { status: 0, error: "The site can’t be reached. Check your connection and try again." };
  }
}
export const post = (path: string, body?: unknown) => send("POST", path, body);

/** Runs what a button does once at a time. If it returns an error, that is shown and the button works again. */
export function press(button: HTMLButtonElement, action: () => Promise<string | void>, message = $("message")) {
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

export const SAVED = 424; // The change is saved, and only clearing old copies failed.
export const signedOut = () => location.replace("/account?signin=over"); // The hour is up, or the account was deleted elsewhere.

/** Leaves only this part of the page, once there is nothing more to do on the rest. */
export function finish(done: HTMLElement) {
  for (const part of document.querySelector("main")!.children) (part as HTMLElement).hidden = part !== done;
  done.querySelector("h1")!.focus();
}

for (const button of all("[data-signin]")) press(button, async () => {
  const { url, error } = await post("/auth/github", { next: button.dataset.signin });
  if (url) location.assign(url);
  return error;
});
for (const button of all("[data-signout]")) press(button, async () => {
  const { error } = await post("/auth/signout");
  if (!error) location.replace(location.pathname);
  return error;
});

for (const button of all("[data-ask]")) {
  const step = $<HTMLDialogElement>(button.dataset.ask!), done = $(`${step.id}-done`), message = step.querySelector<HTMLElement>("[role=status]")!;
  const yes = step.querySelector<HTMLButtonElement>("[data-delete]")!, cancel = step.querySelector<HTMLButtonElement>("[data-cancel]")!;
  button.addEventListener("click", () => {
    message.textContent = "";
    step.showModal(); // Takes the focus, keeps it, and gives it back to the button.
  });
  cancel.addEventListener("click", () => step.close());
  step.addEventListener("cancel", (event) => { if (yes.disabled) event.preventDefault(); }); // Too late: it is being deleted.
  press(yes, async () => {
    cancel.disabled = true;
    const { status, error } = await send("DELETE", yes.dataset.delete!);
    cancel.disabled = false;
    if (status === 401) return signedOut();
    if (error && status !== SAVED) return error;
    step.close();
    if (error) done.querySelector("[role=status]")!.textContent = error;
    finish(done);
  }, message);
}

for (const button of all("[data-copy]")) button.addEventListener("click", async () => {
  const link = $(button.dataset.copy!), message = $("copied");
  try {
    await navigator.clipboard.writeText(link.textContent!);
    message.textContent = "Copied.";
  } catch {
    getSelection()!.selectAllChildren(link);
    message.textContent = "It couldn’t be copied for you. The link is selected, so copy it yourself.";
  }
});
