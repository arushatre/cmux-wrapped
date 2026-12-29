// How the boards and the claim page write dates and times. The browser uses this too.
export const date = (at: number | string) => new Date(at).toLocaleDateString("en-GB", { day: "numeric", month: "short", timeZone: "UTC" }).replace(" ", "\u00a0");
export const span = (from: number | string, to: number | string) => date(from) === date(to) ? date(from) : `${date(from)} to ${date(to)}`;
export const count = (n: number) => n.toLocaleString("en-GB");
export const time = (seconds: number) => {
  const hours = Math.floor(seconds / 3600), minutes = Math.floor(seconds / 60) % 60;
  return [hours && `${count(hours)}\u00a0h`, (minutes || !hours) && `${minutes}\u00a0min`].filter(Boolean).join(" ");
};
