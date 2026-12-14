import postgres from "postgres";
import { drizzle } from "drizzle-orm/postgres-js";
import * as schema from "./schema";

const databaseUrl = process.env.DATABASE_URL;

if (!databaseUrl) {
  throw new Error("DATABASE_URL is not configured");
}

const client = postgres(databaseUrl, {
  ssl: "require",
  max: 10,
});

export const db = drizzle(client, { schema });
