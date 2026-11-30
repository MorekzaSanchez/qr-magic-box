import fs from "node:fs";
import path from "node:path";
import { drizzle } from "drizzle-orm/node-postgres";
import { Pool } from "pg";
import * as schema from "./schema.ts";

declare global {
  var _postgresPool: Pool | undefined;
}

export const createPool = () => {
  if (!global._postgresPool) {
    global._postgresPool = new Pool({
      host: process.env.SQL_HOST,
      user: process.env.SQL_USER,
      password: process.env.SQL_PASSWORD,
      database: process.env.SQL_DB_NAME,
      max: 10,
      connectionTimeoutMillis: 15000,
    });

    global._postgresPool.on("error", (err) => {
      console.error("Unexpected error on idle SQL pool client:", err);
    });
  }
  return global._postgresPool;
};

const pool = createPool();

export const db = drizzle(pool, { schema });

export function isPostgresConfiguredAndReachable(): boolean {
  const host = process.env.SQL_HOST?.trim();
  if (!host) return false;
  if (host.startsWith("/")) {
    return fs.existsSync(path.join(host, ".s.PGSQL.5432"));
  }
  return true;
}

const TRANSIENT_OR_MISSING_CODES = new Set([
  "ENOENT",
  "ECONNREFUSED",
  "ECONNRESET",
  "ETIMEDOUT",
  "ENOTFOUND",
  "08001",
  "08006",
  "57P03",
]);

export function isDatabaseUnavailableError(error: unknown): boolean {
  let current: unknown = error;
  for (let depth = 0; depth < 6 && current; depth++) {
    if (typeof current === "object" && current !== null) {
      const rec = current as { code?: unknown; message?: unknown; cause?: unknown };
      if (typeof rec.code === "string" && TRANSIENT_OR_MISSING_CODES.has(rec.code)) {
        return true;
      }
      if (typeof rec.message === "string") {
        const msg = rec.message;
        if (
          msg.includes("ENOENT") ||
          msg.includes("ECONNREFUSED") ||
          msg.includes("Connection terminated unexpectedly") ||
          msg.includes("timeout exceeded when trying to connect")
        ) {
          return true;
        }
      }
      current = rec.cause;
    } else {
      break;
    }
  }
  return false;
}
