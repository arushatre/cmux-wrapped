// What a visitor sees when a route throws, such as on a link's first visit while the database is down. Next.js never stores it.
// It is in pages/ because that is the only place Next.js looks when a route handler fails.
export default function Unavailable() {
  return (
    <main>
      <h1>This page can’t be loaded right now.</h1>
      <p>Try again in a few minutes.</p>
    </main>
  );
}
