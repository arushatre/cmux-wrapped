// The frame of the error page, and of nothing else: every other page is in app/. No scripts, because a share page allows only the deck's.
import { Main } from "next/document";
import { STYLE } from "../lib/deck.ts";

export default function Document() {
  return (
    <html lang="en">
      <head>
        <meta name="viewport" content="width=device-width, initial-scale=1" />
        <title>This page can’t be loaded right now</title>
        <style dangerouslySetInnerHTML={{ __html: STYLE }} />
      </head>
      <body><Main /></body>
    </html>
  );
}
