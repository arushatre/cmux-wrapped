// A small stand-in for Supabase's web API, so the tests need no account and no secrets. Development only.
//
// It runs the real migration on a real Postgres and switches to the same roles as Supabase, so it does prove
// the tables, rights, functions and locks. It does NOT prove anything about Supabase itself: how PostgREST reads a
// request, how real keys and sessions are checked, GitHub sign-in, or Supabase's own settings. For those, run
// supabase/tests/security.test.mjs against the real project.
import http from "node:http";
import pg from "pg";

pg.types.setTypeParser(1082, (text) => text); // dates stay text, as in JSON
pg.types.setTypeParser(20, Number);
const name = pg.escapeIdentifier;

export async function standIn(database, keys) {
  const pool = new pg.Pool({ ...database, max: 20 });
  const sessions = new Set();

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

  async function auth(method, path, body, role) {
    if (path[0] === "token") {
      const { rowCount } = await pool.query("select from auth.users where email = $1 and password = $2", [body.email, body.password]);
      const jwt = `session-${sessions.size}`;
      if (rowCount) sessions.add(jwt);
      return rowCount ? [200, { access_token: jwt }] : [400, {}];
    }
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
    let status, data, role;
    try {
      let raw = "";
      for await (const chunk of request) raw += chunk;
      const url = new URL(request.url, "http://localhost"), [, area, , ...path] = url.pathname.split("/");
      const jwt = request.headers.authorization?.replace("Bearer ", "");
      role = request.headers.apikey === keys.secret ? "service_role" : sessions.has(jwt) ? "authenticated" : "anon";
      if (![keys.secret, keys.publishable].includes(request.headers.apikey)) [status, data] = [401, {}];
      else [status, data] = await (area === "auth" ? auth(request.method, path, JSON.parse(raw || "{}"), role)
        : rest(request.method, path, url.searchParams, JSON.parse(raw || "null"), role));
    } catch (error) {
      // As PostgREST does, `details` quotes the refused values. Our server must never log them.
      [status, data] = [error.code === "42501" ? (role === "anon" ? 401 : 403) : 400, { code: error.code, message: error.message, details: error.detail }];
    }
    response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(data) ?? "");
  });
  await new Promise((done) => server.listen(0, "127.0.0.1", done));
  return {
    url: `http://127.0.0.1:${server.address().port}`,
    stop: async () => { server.closeAllConnections(); server.close(); await pool.end(); },
  };
}
