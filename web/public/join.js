// The page for an invite. As in claim.js, the token leaves the address bar before anything else.
const fragment = location.hash.slice(1);
if (fragment) {
  history.replaceState(null, "", location.pathname);
  sessionStorage.setItem("join", fragment);
}
// Opening another invite link in this tab changes only the fragment, and the browser wouldn't load the page again.
addEventListener("hashchange", () => location.reload());

const { failed, post, press, show } = await import("/site.js");
const token = sessionStorage.getItem("join"), $ = (id) => document.getElementById(id);

if (!token) show("none");
else if ($("join")) {
  const found = await post("/api/boards/join/preview", { token });
  if (found.error) failed("join", found);
  else {
    for (const place of document.querySelectorAll("[data-board]")) place.textContent = found.name;
    $("count").textContent = found.members === 1 ? "One person is on it." : `${found.members} people are on it.`;
    if (found.url) {
      sessionStorage.removeItem("join");
      $("board").href = found.url;
    }
    show(found.url ? "member" : "confirm");
  }
  press($("join"), async () => {
    const done = await post("/api/boards/join", { token });
    if (done.status === 401 || done.status === 410) return failed("join", done);
    if (done.error) return done.error;
    sessionStorage.removeItem("join");
    location.replace(done.url);
  });
  $("again").addEventListener("click", () => location.reload());
}
