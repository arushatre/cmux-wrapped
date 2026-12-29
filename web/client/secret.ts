// The pages that a secret link opens: attaching a link to an account, and joining a friend board. token.ts has already taken the token.
import { count, span, time } from "../lib/words.ts";
import { $, post, press } from "./site.ts";
import { forget, token } from "./token.ts";

/** Shows one of the page's states. */
function show(name: string) {
  for (const section of document.querySelectorAll<HTMLElement>("[data-state]")) section.hidden = section.dataset.state !== name;
  document.querySelector<HTMLElement>(`[data-state="${name}"] h1`)!.focus();
}
/** Says why a secret link didn't work, and forgets the token if it never will. */
function failed({ status, error }: { status: number; error?: string }) {
  if (status === 401) return location.reload(); // The hour is up. The token is kept, so signing in carries on from here.
  if (status === 410) forget();
  else $("trouble").textContent = error!;
  show(status === 410 ? "used" : "trouble");
}

const ROWS: [name: string, field: string, format?: (n: number) => string][] = [["Focus", "focus_seconds", time], ["Prompts", "prompts"], ["Most workspaces open", "peak_workspaces"], ["Most agents at once", "agents_at_once"]];
function cell(tag: string, text: string, scope?: string) {
  const element = document.createElement(tag);
  element.append(text);
  if (scope) element.setAttribute("scope", scope);
  return element;
}
type Period = { key: string; from: string; to: string } & Record<string, any>;
function fill(periods: Period[]) {
  const row = (parent: HTMLTableSectionElement, ...cells: HTMLElement[]) => parent.insertRow().append(...cells), table = document.querySelector("table")!;
  row(table.tHead!, cell("td", ""), ...periods.map(({ key, from, to }) => {
    const head = cell("th", key.startsWith("week:") ? `Week\u00a0${Number(key.slice(-2))}` : key.slice(5), "col");
    head.append(cell("small", span(from, to)));
    return head;
  }));
  for (const [name, field, format = count] of ROWS)
    row(table.tBodies[0], cell("th", name, "row"), ...periods.map((period) => cell("td", field in period ? format(period[field]) : "no data")));
}

async function claim() {
  const found = await post("/api/claim/preview", { token });
  if (found.error) failed(found);
  else {
    fill(found.periods);
    $("replaces").hidden = !found.replaces;
    show("confirm");
  }
  press($<HTMLButtonElement>("claim"), async () => {
    const listed = $<HTMLInputElement>("public").checked, done = await post("/api/claim", { token, public: listed });
    if (done.status === 401 || done.status === 410) return failed(done);
    if (done.error) return done.error;
    forget();
    $<HTMLAnchorElement>("link").href = done.url;
    $("listed").textContent = listed ? "You’re on the public boards." : "You’re not on the public boards.";
    show("done");
  });
}

async function join() {
  const found = await post("/api/boards/join/preview", { token });
  if (found.error) failed(found);
  else {
    for (const place of document.querySelectorAll("[data-board]")) place.textContent = found.name;
    $("count").textContent = found.members === 1 ? "One person is on it." : `${found.members} people are on it.`;
    if (found.url) {
      forget();
      $<HTMLAnchorElement>("board").href = found.url;
    }
    show(found.url ? "member" : "confirm");
  }
  press($<HTMLButtonElement>("join"), async () => {
    const done = await post("/api/boards/join", { token });
    if (done.status === 401 || done.status === 410) return failed(done);
    if (done.error) return done.error;
    forget();
    location.replace(done.url);
  });
}

export function secret() {
  if (!token) return show("none");
  if (!$("again")) return; // Signed out: the token waits until they are back.
  $("again").addEventListener("click", () => location.reload());
  if ($("claim")) claim(); else join();
}
