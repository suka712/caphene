import "dotenv/config";

import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema.js";

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
});

// Postgres can drop a connection nobody is using. The pool opens a new one when
// it needs it, but without a listener the error would end the process.
pool.on("error", (err) => console.error("Lost an idle connection:", err));

export const db = drizzle(pool, { schema });
