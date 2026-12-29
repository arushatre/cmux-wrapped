// The claim page. The token leaves the address bar before anything else, which is why site.js is only loaded afterwards.
const fragment = location.hash.slice(1);
if (fragment) {
  history.replaceState(null, "", location.pathname);
  sessionStorage.setItem("claim", fragment);
}
// Opening another claim link in this tab changes only the fragment, and the browser wouldn't load the page again.
addEventListener("hashchange", () => location.reload());

const { failed, post, press, show } = await import("/site.js");
const token = sessionStorage.getItem("claim"), $ = (id) => document.getElementById(id);

const date = (day) => new Date(`${day}T00:00:00Z`).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).replace(" ", "\u00a0");
const time = (seconds) => {
  const hours = Math.floor(seconds / 3600), minutes = Math.floor(seconds / 60) % 60;
  return [hours && `${hours}\u00a0h`, (minutes || !hours) && `${minutes}\u00a0min`].filter(Boolean).join(" ");
};
const ROWS = [["Focus", "focus_seconds", time], ["Prompts", "prompts"], ["Most workspaces open", "peak_workspaces"], ["Most agents at once", "agents_at_once"]];
const cell = (tag, text, scope) => {
  const element = document.createElement(tag);
  element.append(text);
  if (scope) element.scope = scope;
  return element;
};
function fill(periods) {
  const row = (parent, ...cells) => parent.insertRow().append(...cells), table = document.querySelector("table");
  row(table.tHead, cell("td", ""), ...periods.map(({ key, from, to }) => {
    const head = cell("th", key.startsWith("week:") ? `Week\u00a0${Number(key.slice(-2))}` : key.slice(5), "col");
    head.append(cell("small", from === to ? date(from) : `${date(from)} to ${date(to)}`));
    return head;
  }));
  for (const [name, field, format = (n) => n.toLocaleString("en-GB")] of ROWS)
    row(table.tBodies[0], cell("th", name, "row"), ...periods.map((period) => cell("td", field in period ? format(period[field]) : "no data")));
}

if (!token) show("none");
else if ($("claim")) {
  const found = await post("/api/claim/preview", { token });
  if (found.error) failed("claim", found);
  else {
    fill(found.periods);
    $("replaces").hidden = !found.replaces;
    show("confirm");
  }
  press($("claim"), async () => {
    const listed = $("public").checked, done = await post("/api/claim", { token, public: listed });
    if (done.status === 401 || done.status === 410) return failed("claim", done);
    if (done.error) return done.error;
    sessionStorage.removeItem("claim");
    $("link").href = done.url;
    $("listed").textContent = listed ? "You’re on the public boards." : "You’re not on the public boards.";
    show("done");
  });
  $("again").addEventListener("click", () => location.reload());
}
