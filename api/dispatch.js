import {readFileSync} from "node:fs";
import postgres from "postgres";
import worker from "../dist/server/index.js";

const connection = process.env.DATABASE_URL
  ? postgres(process.env.DATABASE_URL, {
      max: 1, max_pipeline: 1, prepare: false, ssl: { ca: readFileSync(new URL("../supabase/database-ca.crt", import.meta.url), "utf8"), rejectUnauthorized: true },
      connect_timeout: 10, idle_timeout: 20
    })
  : null;

function database(sql) {
  return {
    prepare(statement) {
      let index = 0;
      const query = statement
        .replace(/\?/g, () => "$" + ++index)
        .replaceAll("CURRENT_TIMESTAMP", "to_char(CURRENT_TIMESTAMP AT TIME ZONE 'UTC','YYYY-MM-DD HH24:MI:SS')");
      return {
        bind(...values) {
          const execute = () => sql.unsafe(query, values);
          return {
            first: async () => (await execute())[0] ?? null,
            all: async () => ({ results: await execute() }),
            run: async () => ({ meta: { changes: (await execute()).count } })
          };
        }
      };
    }
  };
}

const db = connection && database(connection);

export default {
  fetch(request) {
    const url = new URL(request.url);
    const action = url.searchParams.get("_action");
    if (url.pathname === "/api/dispatch" && action) {
      url.pathname = "/api/" + action;
      url.searchParams.delete("_action");
      request = new Request(url, request);
    }
    if (!db) {
      return Response.json({ error: "Database connection is awaiting setup." }, {
        status: 503, headers: { "Cache-Control": "no-store" }
      });
    }
    return worker.fetch(request, { DB: db, STAFF_ACCESS_KEY: process.env.STAFF_ACCESS_KEY });
  }
};
