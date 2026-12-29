// Runs before every request to a share page or its image. Next.js stores a reply by address and ignores the method,
// so an OPTIONS or POST that arrives when nothing is stored, or after the hour, would leave its empty reply as the page.
export const config = { matcher: "/s/:path*" };

export default (request: Request) => {
  if (!["GET", "HEAD"].includes(request.method)) return new Response(null, { status: 405, headers: { Allow: "GET, HEAD" } });
};
