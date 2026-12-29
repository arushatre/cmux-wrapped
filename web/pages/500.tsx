// What a visitor sees when a route throws, such as on a link's first visit while the database is down. Next.js never stores it.
// It is in pages/ because that is the only place Next.js looks when a route handler fails.
import { Frame, Unavailable } from "../components/ui.tsx";

export default function Failed() { return <Frame><Unavailable /></Frame>; }
