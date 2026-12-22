# Database migration tracks

Migrations `0000` through `0012` have been applied to a shared Supabase project. Their SQL, journal entries, and snapshots are retained as the existing-database upgrade track under `apps/api/drizzle/`.

The original track contains composite foreign keys that precede their referenced unique indexes. Do not rewrite or replay that history on an empty database. Existing databases continue using the original `drizzle.config.ts` and `npm run db:migrate`.

Fresh databases use the separately maintained `apps/api/drizzle-fresh/` track and `drizzle.fresh.config.ts`. It preserves the same migration sequence and schema snapshots while placing required unique indexes before dependent foreign keys. Initialize a new database with:

```powershell
cd apps/api
npm run db:migrate:fresh
```

This command runs the standard Drizzle Kit migrator against the configured `DATABASE_URL`; it does not reset a database. Point it only at a new, empty database. Never use the fresh track to upgrade a database that has the original migration history.

The database must already provide the Supabase Auth roles and `auth` objects expected by the migrations. Local PostgreSQL verification must create only the minimal compatibility objects in the new test database before running Drizzle.

For each schema change, generate and review migrations for both tracks, keep their final schema snapshots aligned, and verify both migration paths in disposable local databases. Preserve the existing track's applied SQL and history.
