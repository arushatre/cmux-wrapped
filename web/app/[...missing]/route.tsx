import { reply } from "../../components/reply.tsx";
import { Nowhere } from "../../components/ui.tsx";

// Every address that no other route has. Next.js's own 404 page needs inline scripts, and would need a nonce at every address there could be.
export const dynamic = "force-dynamic"; // Otherwise each wrong address would be stored.
export const GET = () => reply({ title: "There’s no page here: cmux Wrapped", status: 404, children: <Nowhere /> });
