const LOCAL_HOSTNAMES = new Set([
  "localhost",
  "127.0.0.1",
  "::1",
  "[::1]",
  "0.0.0.0",
]);

export interface DatabaseEnvConfig {
  databaseUrl: string;
  ssl: false | "require";
}

export interface SupabaseEnvConfig {
  url: string;
  anonKey: string;
}

export function validateDatabaseConfig(
  env: Record<string, string | undefined> = process.env,
): DatabaseEnvConfig {
  const databaseUrl = env.DATABASE_URL?.trim();
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is not configured");
  }

  const isProduction = env.NODE_ENV === "production";
  const sslMode = env.DATABASE_SSL?.trim().toLowerCase();

  if (sslMode === "disable") {
    if (isProduction) {
      throw new Error(
        "DATABASE_SSL=disable is forbidden when NODE_ENV=production",
      );
    }
    return { databaseUrl, ssl: false };
  }

  return { databaseUrl, ssl: "require" };
}

export function validateSupabaseConfig(
  env: Record<string, string | undefined> = process.env,
): SupabaseEnvConfig {
  const rawUrl = (env.SUPABASE_URL ?? env.NEXT_PUBLIC_SUPABASE_URL)?.trim();
  const anonKey = (
    env.SUPABASE_ANON_KEY ?? env.NEXT_PUBLIC_SUPABASE_ANON_KEY
  )?.trim();

  if (!rawUrl || !anonKey) {
    throw new Error(
      "SUPABASE_URL and SUPABASE_ANON_KEY must be configured on the server",
    );
  }

  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error("SUPABASE_URL must be a valid URL");
  }

  if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
    throw new Error("SUPABASE_URL must use http or https");
  }

  if (env.NODE_ENV === "production") {
    if (parsed.protocol !== "https:") {
      throw new Error("SUPABASE_URL must use https when NODE_ENV=production");
    }
    if (LOCAL_HOSTNAMES.has(parsed.hostname.toLowerCase())) {
      throw new Error(
        "SUPABASE_URL cannot target localhost or loopback addresses when NODE_ENV=production",
      );
    }
  }

  return {
    url: rawUrl.replace(/\/+$/, ""),
    anonKey,
  };
}
