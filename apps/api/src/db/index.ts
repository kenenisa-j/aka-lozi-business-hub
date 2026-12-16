import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "./schema";
import { validateDatabaseConfig } from "@/lib/config/env";

const dbEnv =
  process.env.NEXT_PHASE === "phase-production-build"
    ? { ...process.env, DATABASE_SSL: "require" }
    : process.env;
const { databaseUrl, ssl } = validateDatabaseConfig(dbEnv);

const globalForDb = globalThis as unknown as {
  __akaLoziSql?: ReturnType<typeof postgres>;
};

const client =
  globalForDb.__akaLoziSql ??
  postgres(databaseUrl, {
    ssl,
    max: 10,
    idle_timeout: 20,
  });

if (process.env.NODE_ENV !== "production") {
  globalForDb.__akaLoziSql = client;
}

export const db = drizzle(client, { schema });

export async function closeDbConnection() {
  await client.end({ timeout: 2 });
}
