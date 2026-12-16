# Backup and Recovery

## 1. Backup Requirements
- **Current scope:** Backups cover **PostgreSQL data only** (Supabase Storage file uploads/buckets are not yet implemented in `apps/api`).
- Enable automated daily backups and Point-in-Time Recovery (PITR) on Supabase PostgreSQL. Actual PITR availability and retention windows depend on the Supabase project's plan and configuration.
- Always trigger an on-demand snapshot before applying database migrations (`0003`–`0018` and future releases).
- Target retention according to financial record-keeping policy (minimum 30 days PITR / 1+ year archived snapshots, subject to the provisioned Supabase plan).

## 2. Recovery Procedure
1. **Assess scope:** Determine whether the incident is an application bug (code rollback) or data/schema corruption (PITR restore).
2. **Preserve evidence:** Do not overwrite `audit_logs`, `journal_entries`, or `inventory_stock_movements`; these tables are append-only by design.
3. **Restore to staging/branch first:** Restore the PITR snapshot to a separate recovery instance and verify:
   - `drizzle.__drizzle_migrations` matches the expected migration state.
   - All posted `journal_entries` balance (`SUM(debit_amount) = SUM(credit_amount)`).
   - Three-founder ownership invariant holds on all active `businesses`.
4. **Cutover / Reconcile:** Update `DATABASE_URL` or promote the verified restored database, then verify `GET /api/health/ready` returns `200`.
