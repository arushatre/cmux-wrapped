// The first thing the script does, before it asks or stores anything: on a page that a secret link opens, the token leaves the address bar.
const { hash, pathname } = location, name = /^\/(claim|join)$/.exec(pathname)?.[1];
if (name) {
  if (hash.length > 1) {
    history.replaceState(null, "", pathname);
    sessionStorage.setItem(name, hash.slice(1));
  }
  // Opening another such link in this tab changes only the fragment, and the browser wouldn't load the page again.
  addEventListener("hashchange", () => location.reload());
}

export const token = name && sessionStorage.getItem(name);
export const forget = () => sessionStorage.removeItem(name!);
