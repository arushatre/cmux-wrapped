// A friend board, for its owner: making a new invite link, and choosing who to remove. Leaving and deleting only need site.ts.
import { $, post, press, signedOut } from "./site.ts";

export function board() {
  const member = $<HTMLSelectElement>("member");
  press($<HTMLButtonElement>("renew"), async () => {
    const { status, error, invite_url } = await post(`/api${location.pathname.split("/", 3).join("/")}/invite`);
    if (status === 401) return signedOut();
    if (error) return error;
    $("invite").textContent = invite_url;
    $("copied").textContent = "";
    $("fresh").hidden = false;
    document.querySelector<HTMLElement>("[data-copy]")!.focus();
  });
  member?.addEventListener("change", () => {
    const yes = document.querySelector<HTMLElement>("#remove [data-delete]")!;
    yes.dataset.delete = yes.dataset.delete!.replace(/[^/]+$/, member.value);
    for (const place of document.querySelectorAll("[data-member]")) place.textContent = `@${member.selectedOptions[0].text}`;
  });
}
