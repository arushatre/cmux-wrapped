import type { Metadata } from "next";
import { connection } from "next/server";
import type { ReactNode } from "react";
import { Frame } from "../components/ui.tsx";

export const metadata: Metadata = { icons: "/icon.svg" };

export default async function Layout({ children }: { children: ReactNode }) {
  await connection(); // Every page.tsx waits for a visit, because it carries that visit's nonce.
  return <html lang="en"><head><link rel="stylesheet" href="/look.css" /></head><body><Frame>{children}</Frame></body></html>;
}
