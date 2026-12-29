// The one script of the pages that route handlers draw. scripts/copy-deck.mjs makes public/page.js from it.
import "./token.ts"; // Before everything else.
import { account } from "./account.ts";
import { board } from "./board.ts";
import { secret } from "./secret.ts";
import { $ } from "./site.ts";

if ($("public") && location.pathname === "/account") account();
if ($("renew")) board();
if (document.querySelector("[data-state]")) secret();
