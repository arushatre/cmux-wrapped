// A small stand-in for Supabase's web API, so the tests need no account and no secrets. Development only.
//
// It runs the real migration on a real Postgres and switches to the same roles as Supabase, so it does prove
// the tables, rights, functions and locks. It does NOT prove anything about Supabase itself: how PostgREST reads a
// request, how real keys and sessions are checked, GitHub sign-in (it says yes at once, to anybody), or Supabase's own settings. For those, run
// supabase/tests/security.test.mjs against the real project.
import { createHash, randomUUID } from "node:crypto";
import http from "node:http";
import pg from "pg";

pg.types.setTypeParser(1082, (text) => text); // dates stay text, as in JSON
pg.types.setTypeParser(20, Number);
const name = pg.escapeIdentifier;

export async function standIn(database, keys) {
  const pool = new pg.Pool({ ...database, max: 20 });
  pool.on("error", () => {}); // On Ctrl+C, Postgres can be gone before this is.
  const sessions = new Map(), codes = new Map(), github = new Map(); // access token -> user id, code -> sign-in, user id -> GitHub identities

  async function as(role, text, values) {
    const client = await pool.connect();
    try {
      await client.query("begin");
      await client.query(`set local role ${role}`);
      const { rows } = await client.query(text, values);
      await client.query("commit");
      return rows;
    } catch (error) {
      await client.query("rollback");
      throw error;
    } finally {
      client.release();
    }
  }

  const signIn = (id) => {
    const jwt = `session-${randomUUID()}`;
    sessions.set(jwt, id);
    return [200, { access_token: jwt, expires_in: 3600 }];
  };

  /** Supabase and GitHub in one, for somebody who says yes at once. The tests add `as` ("number:name") or `identity=none` to choose who,
   *  `identity=two` for a user with a second GitHub account, and `identity=other` for one whose GitHub account is no longer the same. */
  async function authorize(query) {
    const [id, user_name] = (query.get("as") ?? "583231:octo-tester").split(":");
    let [user] = [...github].find(([, [identity]]) => identity.id === id) ?? [];
    if (!user || !(await pool.query("select from auth.users where id = $1", [user])).rowCount) {
      github.delete(user); // A deleted account's identity goes with it, so signing in again makes a new one.
      user = (await pool.query("insert into auth.users (email) values ('invented@example.com') returning id")).rows[0].id;
    }
    const kind = query.get("identity"), one = { id, provider: kind === "none" ? "email" : "github", identity_data: { user_name } };
    const other = { ...one, id: String(Number(id) + 1) };
    github.set(user, kind === "two" ? [one, other] : kind === "other" ? [other] : [one]);
    const code = randomUUID(), back = new URL(query.get("redirect_to"));
    codes.set(code, { user, challenge: query.get("code_challenge") });
    back.searchParams.set("code", code);
    return [302, {}, { Location: back.href }];
  }

  async function auth(method, path, query, body, role, jwt) {
    if (path[0] === "token" && query.get("grant_type") === "pkce") {
      const { user, challenge } = codes.get(body.auth_code) ?? {};
      if (!user) return [404, { code: 404, error_code: "flow_state_not_found" }];
      if (createHash("sha256").update(body.code_verifier).digest("base64url") !== challenge) return [400, { code: 400, error_code: "bad_code_verifier" }];
      codes.delete(body.auth_code);
      return signIn(user);
    }
    if (path[0] === "token") {
      const { rows: [user] } = await pool.query("select id from auth.users where email = $1 and password = $2", [body.email, body.password]);
      return user ? signIn(user.id) : [400, {}];
    }
    if (path[0] === "user") {
      const id = sessions.get(jwt), found = id && (await pool.query("select from auth.users where id = $1", [id])).rowCount;
      if (!found) return [403, { code: 403, error_code: id ? "user_not_found" : "bad_jwt" }];
      // Signed-in users can edit user_metadata, so here it always lies.
      return [200, { id, identities: github.get(id) ?? [], user_metadata: { user_name: "somebody-else", provider_id: "1", sub: "1" } }];
    }
    if (path[0] === "logout") return [sessions.delete(jwt) ? 204 : 403, undefined];
    if (role !== "service_role") return [403, {}];
    if (method === "POST")
      return [200, (await pool.query("insert into auth.users (email, password) values ($1, $2) returning id", [body.email, body.password])).rows[0]];
    return [(await pool.query("delete from auth.users where id = $1", [path[2]])).rowCount ? 200 : 404, {}];
  }

  async function rest(method, path, query, body, role) {
    const values = [];
    const put = (value) => `$${values.push(value !== null && typeof value === "object" ? JSON.stringify(value) : value)}`;
    if (path[0] === "rpc") {
      const args = Object.entries(body).map(([key, value]) => `${name(key)} => ${put(value)}`);
      const [row] = await as(role, `select * from public.${name(path[1])}(${args})`, values);
      const columns = Object.keys(row ?? {});
      return [200, columns.length === 1 ? row[columns[0]] : row];
    }
    const table = `public.${name(path[0])}`;
    const where = () => {
      const tests = [...query].filter(([key]) => !["select", "limit"].includes(key)).map(([key, value]) => {
        const [, operator, operand] = /^(eq|lt)\.(.*)$/.exec(value);
        return `${name(key)} ${operator === "eq" ? "=" : "<"} ${put(operand)}`;
      });
      return tests.length ? ` where ${tests.join(" and ")}` : "";
    };
    const columns = (query.get("select") ?? "*").split(",").map((c) => (c === "*" ? c : name(c)));
    if (method === "GET")
      return [200, await as(role, `select ${columns} from ${table}${where()} limit ${Number(query.get("limit") ?? 1000)}`, values)];
    if (method === "DELETE") return [200, await as(role, `delete from ${table}${where()} returning *`, values)];
    if (method === "PATCH") {
      const set = Object.entries(body).map(([key, value]) => `${name(key)} = ${put(value)}`);
      return [200, await as(role, `update ${table} set ${set}${where()} returning *`, values)];
    }
    const list = [body].flat(), keysOf = Object.keys(list[0]);
    const rows = list.map((row) => `(${keysOf.map((key) => put(row[key]))})`);
    return [201, await as(role, `insert into ${table} (${keysOf.map(name)}) values ${rows} returning *`, values)];
  }

  const server = http.createServer(async (request, response) => {
    let status, data, role, headers;
    try {
      let raw = "";
      for await (const chunk of request) raw += chunk;
      const url = new URL(request.url, "http://localhost"), [, area, , ...path] = url.pathname.split("/");
      const jwt = request.headers.authorization?.replace("Bearer ", "");
      role = request.headers.apikey === keys.secret ? "service_role" : sessions.has(jwt) ? "authenticated" : "anon";
      if (path[0] === "authorize") [status, data, headers] = await authorize(url.searchParams); // A browser goes here, without a key.
      else if (![keys.secret, keys.publishable].includes(request.headers.apikey)) [status, data] = [401, {}];
      else [status, data] = await (area === "auth" ? auth(request.method, path, url.searchParams, JSON.parse(raw || "{}"), role, jwt)
        : rest(request.method, path, url.searchParams, JSON.parse(raw || "null"), role));
    } catch (error) {
      // As PostgREST does, `details` quotes the refused values. Our server must never log them.
      [status, data] = [error.code === "42501" ? (role === "anon" ? 401 : 403) : 400, { code: error.code, message: error.message, details: error.detail }];
    }
    response.writeHead(status, { "Content-Type": "application/json", ...headers }).end(JSON.stringify(data) ?? "");
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    stop: async () => { server.closeAllConnections(); server.close(); await pool.end(); },
  };
}
