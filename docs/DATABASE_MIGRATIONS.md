# Database Migrations

## 1. Canonical Migration Chain
- Canonical migrations live in `apps/api/drizzle/` (`0000` through `0018`) tracked by `apps/api/drizzle/meta/_journal.json`.
- **Never** modify already-applied migrations (`0000`–`0002` have been applied in the existing Supabase project; `0000`–`0018` have been tested in local integration, and `0003`–`0018` are not yet applied in production).
- Use `drizzle-kit migrate` (or `drizzle-orm/postgres-js/migrator` `migrate()`), never `drizzle-fresh/` in staging or production.
- **Privileged role requirement (`0015`):** `0015_founder_finance_seed_repair.sql` executes `SET LOCAL row_security = off;` and must be run with a privileged/owner role (e.g., `postgres`).

## 2. Applying Pending Migrations Safely
1. Take a pre-migration database snapshot/backup.
2. Inspect `drizzle.__drizzle_migrations` on the target database:
   ```sql
   SELECT id, hash, created_at FROM drizzle.__drizzle_migrations ORDER BY id;
   ```
3. Set `DATABASE_URL` and `DATABASE_SSL=require` pointing to the target staging/production database.
4. Run:
   ```bash
   cd apps/api
   npx drizzle-kit migrate
   ```
5. Verify the new migration row appears in `drizzle.__drizzle_migrations` and `GET /api/health/ready` returns `200`.

## 3. Generating Future Migrations
- **Snapshot warning:** `apps/api/drizzle/meta/` currently contains snapshots `0000`–`0016` and is missing `0017_snapshot.json` and `0018_snapshot.json`. **Do not run `drizzle-kit generate` (`npm run db:generate`) until those snapshots are reconciled.**
- Once reconciled, update `apps/api/src/db/schema.ts`, then run `npm run db:generate` in `apps/api`.
- Always inspect generated SQL for composite FK ordering (unique index/constraint must precede `FOREIGN KEY`), RLS policies, and append-only triggers.
