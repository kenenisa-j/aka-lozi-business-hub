const ALLOWED_HOSTS = new Set(["127.0.0.1", "localhost"]);
const ALLOWED_PORT = "55432";
const ALLOWED_DB_NAME = "aka_lozi_integration";
const REQUIRED_CONFIRMATION = "DISPOSABLE_DOCKER_55432";

/**
 * Strictly validates that integration tests ONLY ever connect to the
 * dedicated ephemeral Docker PostgreSQL container on 127.0.0.1:55432/aka_lozi_integration.
 */
export function assertDisposableIntegrationTarget(
  urlString,
  confirmationToken,
) {
  if (confirmationToken !== REQUIRED_CONFIRMATION) {
    throw new Error(
      `Refusing to run: AKA_LOZI_INTEGRATION_CONFIRM must equal "${REQUIRED_CONFIRMATION}"`,
    );
  }

  if (!urlString) {
    throw new Error("Refusing to run: TEST_DATABASE_URL is required");
  }

  const parsed = new URL(urlString);
  const dbName = parsed.pathname.replace(/^\/+/, "");

  if (!ALLOWED_HOSTS.has(parsed.hostname)) {
    throw new Error(
      `Refusing to connect to non-local host "${parsed.hostname}". Only 127.0.0.1 / localhost is allowed.`,
    );
  }

  if (parsed.port !== ALLOWED_PORT) {
    throw new Error(
      `Refusing to connect on port "${parsed.port || "(default)"}". Only isolated Docker port ${ALLOWED_PORT} is allowed.`,
    );
  }

  if (dbName !== ALLOWED_DB_NAME) {
    throw new Error(
      `Refusing to connect to database "${dbName}". Only "${ALLOWED_DB_NAME}" is allowed.`,
    );
  }
}

/**
 * Verifies the target database is completely empty (0 public tables and no
 * existing Drizzle migration history) before running migrations.
 */
export async function assertTargetDatabaseIsEmpty(sql) {
  const existingTables = await sql`
    SELECT tablename
    FROM pg_tables
    WHERE schemaname = 'public'
  `;
  if (existingTables.length > 0) {
    throw new Error(
      `Refusing to migrate: target database already has ${existingTables.length} public table(s)`,
    );
  }

  const [migTable] = await sql`
    SELECT to_regclass('drizzle.__drizzle_migrations') AS reg
  `;
  if (migTable?.reg) {
    throw new Error(
      "Refusing to migrate: drizzle.__drizzle_migrations already exists in target database",
    );
  }
}
