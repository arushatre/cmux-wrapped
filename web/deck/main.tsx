// The deck as a file of its own. deck.py puts the stats in the page.
import { createRoot } from "react-dom/client";
import { Deck } from "./Deck.tsx";
import "./page.css";

createRoot(document.getElementById("root")!).render(<Deck given={JSON.parse(document.getElementById("stats")!.textContent!)} />);
