import { sql } from "drizzle-orm";
import { NextResponse } from "next/server";
import { db } from "@/db";
import { validateSupabaseConfig } from "@/lib/config/env";

export async function GET() {
  let authConfigStatus: "ok" | "invalid" = "invalid";
  try {
    validateSupabaseConfig(process.env);
    authConfigStatus = "ok";
  } catch {
    authConfigStatus = "invalid";
  }

  let databaseOk = false;
  try {
    await db.execute(sql`SELECT 1`);
    databaseOk = true;
  } catch {
    databaseOk = false;
  }

  const ready = databaseOk && authConfigStatus === "ok";
  return NextResponse.json(
    {
      status: ready ? "ready" : "not_ready",
      service: "@aka-lozi/api",
      checks: {
        database: databaseOk ? "ok" : "unavailable",
        authConfig: authConfigStatus,
      },
    },
    { status: ready ? 200 : 503 },
  );
}
