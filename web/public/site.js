// What pages with buttons share: sending requests, and signing in and out.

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
