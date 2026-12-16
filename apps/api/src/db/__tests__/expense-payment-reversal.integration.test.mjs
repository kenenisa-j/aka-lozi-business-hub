import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, before, test } from "node:test";
import postgres from "postgres";

// Requires a disposable localhost database migrated through 0015 and fixture
// UUIDs in AKA_LOZI_PG_TEST_* variables. Financial rows are retained because
// the database enforces append-only history.
const connectionString = process.env.AKA_LOZI_PG_TEST_URL;
const fixture = {
  businessId: process.env.AKA_LOZI_PG_TEST_BUSINESS_ID,
  categoryId: process.env.AKA_LOZI_PG_TEST_CATEGORY_ID,
  actorId: process.env.AKA_LOZI_PG_TEST_ACTOR_ID,
  otherBusinessId: process.env.AKA_LOZI_PG_TEST_OTHER_BUSINESS_ID,
};
const fixtureIds = Object.values(fixture);
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const configured =
  typeof connectionString === "string" &&
  fixtureIds.every((value) => typeof value === "string" && uuidPattern.test(value));
let database;

if (connectionString) {
  let parsedUrl;
  try {
    parsedUrl = new URL(connectionString);
  } catch {
    throw new Error("AKA_LOZI_PG_TEST_URL must be a valid local PostgreSQL URL");
  }
  const databaseName = decodeURIComponent(parsedUrl.pathname.slice(1));
  if (
    parsedUrl.hostname !== "127.0.0.1" ||
    databaseName !== "aka_lozi_migration_test" ||
    parsedUrl.port !== "5547"
  ) {
    throw new Error(
      "Integration tests only permit 127.0.0.1:5547/aka_lozi_migration_test",
    );
  }
  if (!configured) {
    throw new Error(
      "Local PostgreSQL integration tests require all four fixture UUID settings",
    );
  }
  database = postgres(connectionString, {
    ssl: false,
    max: 4,
    connect_timeout: 5,
  });
}

const skip = configured
  ? false
  : "Set local PostgreSQL integration URL and fixture UUIDs to run";

before(async () => {
  if (!configured) {
    return;
  }
  const columns = await database`
    SELECT table_name, column_name
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name IN ('expense_payments', 'expense_payment_reversals')
      AND column_name IN ('request_hash', 'idempotency_key')
  `;
  assert.ok(
    columns.some(
      (row) =>
        row.table_name === "expense_payments" &&
        row.column_name === "request_hash",
    ),
    "Test database must have migration 0010 applied",
  );
  assert.ok(
    columns.some(
      (row) =>
        row.table_name === "expense_payment_reversals" &&
        row.column_name === "request_hash",
    ),
    "Test database must have migration 0010 applied",
  );
  const [fixtures] = await database`
    SELECT
      EXISTS (SELECT 1 FROM public.businesses WHERE id = ${fixture.businessId}) AS business_exists,
      EXISTS (SELECT 1 FROM public.businesses WHERE id = ${fixture.otherBusinessId}) AS other_business_exists,
      EXISTS (SELECT 1 FROM public.expense_categories WHERE id = ${fixture.categoryId} AND business_id = ${fixture.businessId}) AS category_exists,
      EXISTS (SELECT 1 FROM auth.users WHERE id = ${fixture.actorId}) AS actor_exists
  `;
  assert.ok(
    fixtures.business_exists &&
      fixtures.other_business_exists &&
      fixtures.category_exists &&
      fixtures.actor_exists,
    "Test fixtures must exist in the isolated local database",
  );
  const [migrationCount] = await database`
    SELECT COUNT(*)::int AS count FROM drizzle.__drizzle_migrations
  `;
  assert.equal(migrationCount.count, 18, "Migrations 0000 through 0017 must be applied");
});

after(async () => {
  if (database) {
    await database.end({ timeout: 2 });
  }
});

async function createApprovedExpense(amount, fundingTreatment = "personal_funds") {
  return database.begin(async (transaction) => {
    await transaction`
      SELECT set_config('request.jwt.claim.sub', ${fixture.actorId}, true)
    `;
    const [expense] = await transaction`
      INSERT INTO public.expenses (
        business_id, reference_number, description, category_id, amount,
        currency, expense_date, created_by_user_id, status, payment_status,
        funding_treatment, revision_number
      )
      VALUES (
        ${fixture.businessId}, ${`integration-${randomUUID()}`},
        'Local PostgreSQL integration expense', ${fixture.categoryId},
        ${amount}, 'ETB', CURRENT_DATE, ${fixture.actorId}, 'draft',
        'unpaid', ${fundingTreatment}, 1
      )
      RETURNING id
    `;
    const founders = await transaction`
      SELECT user_id
      FROM public.business_members
      WHERE business_id = ${fixture.businessId}
        AND role = 'partner' AND status = 'active'
      ORDER BY user_id
    `;
    assert.equal(founders.length, 3);
    const [round] = await transaction`
      INSERT INTO public.expense_approval_rounds (
        business_id, expense_id, revision_number, funding_treatment,
        submitted_by_user_id, idempotency_key
      )
      VALUES (
        ${fixture.businessId}, ${expense.id}, 1, ${fundingTreatment},
        ${fixture.actorId}, ${`approval-${randomUUID()}`}
      )
      RETURNING id
    `;
    const cents = decimalToCents(amount);
    const baseAllocation = cents / 3n;
    let remainingCents = cents;
    for (const [index, founder] of founders.entries()) {
      await transaction`
        INSERT INTO public.expense_approvals (
          business_id, approval_round_id, expense_id,
          expense_revision_number, founder_user_id
        )
        VALUES (
          ${fixture.businessId}, ${round.id}, ${expense.id}, 1,
          ${founder.user_id}
        )
      `;
      const allocationCents =
        baseAllocation + (index < Number(cents % 3n) ? 1n : 0n);
      remainingCents -= allocationCents;
      await transaction`
        INSERT INTO public.expense_allocations (
          business_id, approval_round_id, expense_id,
          expense_revision_number, founder_user_id, allocation_order,
          allocation_amount
        )
        VALUES (
          ${fixture.businessId}, ${round.id}, ${expense.id}, 1,
          ${founder.user_id}, ${index + 1}, ${centsToDecimal(allocationCents)}
        )
      `;
    }
    assert.equal(remainingCents, 0n);
    await transaction`
      UPDATE public.expenses
      SET status = 'pending_approval'
      WHERE id = ${expense.id}
    `;
    for (const founder of founders) {
      await transaction`
        SELECT set_config('request.jwt.claim.sub', ${founder.user_id}, true)
      `;
      await transaction`
        UPDATE public.expense_approvals
        SET decision = 'approved', decided_at = now()
        WHERE approval_round_id = ${round.id}
          AND founder_user_id = ${founder.user_id}
      `;
    }
    await transaction`
      SELECT set_config('request.jwt.claim.sub', ${fixture.actorId}, true)
    `;
    await transaction`
      UPDATE public.expense_approval_rounds
      SET status = 'approved', completed_at = now()
      WHERE id = ${round.id}
    `;
    const [category] = await transaction`
      SELECT ledger_account_id
      FROM public.expense_categories
      WHERE id = ${fixture.categoryId}
        AND business_id = ${fixture.businessId}
    `;
    const [clearing] = await transaction`
      SELECT id
      FROM public.chart_of_accounts
      WHERE business_id = ${fixture.businessId}
        AND system_key = 'expense_clearing'
    `;
    const [entry] = await transaction`
      INSERT INTO public.journal_entries (
        business_id, entry_date, description, currency, source_type,
        source_id, idempotency_key, request_hash, created_by_user_id
      )
      VALUES (
        ${fixture.businessId}, CURRENT_DATE, 'Integration expense recognition',
        'ETB', 'expense_recognition', ${round.id},
        ${`recognition-${randomUUID()}`}, ${"f".repeat(64)}, ${fixture.actorId}
      )
      RETURNING id
    `;
    await transaction`
      INSERT INTO public.journal_entry_lines (
        business_id, journal_entry_id, line_number, account_id,
        expense_category_id, source_expense_id, debit_amount, credit_amount
      )
      VALUES
        (${fixture.businessId}, ${entry.id}, 1, ${category.ledger_account_id},
         ${fixture.categoryId}, ${expense.id}, ${amount}, '0.00'),
        (${fixture.businessId}, ${entry.id}, 2, ${clearing.id},
         NULL, ${expense.id}, '0.00', ${amount})
    `;
    await transaction`
      UPDATE public.journal_entries
      SET status = 'posted', posted_by_user_id = ${fixture.actorId},
          posted_at = now()
      WHERE id = ${entry.id}
    `;
    await transaction`
      UPDATE public.expenses
      SET status = 'approved'
      WHERE id = ${expense.id}
    `;
    return expense.id;
  });
}

function decimalToCents(value) {
  const match = /^(0|[1-9]\d*)(?:\.(\d{1,2}))?$/.exec(String(value));
  assert.ok(match, `Expected a non-negative two-decimal amount: ${value}`);
  return BigInt(match[1]) * 100n + BigInt((match[2] ?? "").padEnd(2, "0"));
}

function centsToDecimal(cents) {
  return `${cents / 100n}.${String(cents % 100n).padStart(2, "0")}`;
}

function withTransaction(executor, callback) {
  return typeof executor.begin === "function"
    ? executor.begin(callback)
    : callback(executor);
}

async function insertPaymentRow(executor, expenseId, amount, key, source) {
  await executor`
    SELECT set_config('request.jwt.claim.sub', ${fixture.actorId}, true)
  `;
  const [account] =
    source === "company_account"
      ? await executor`
          SELECT id FROM public.financial_accounts
          WHERE business_id = ${fixture.businessId}
          ORDER BY id LIMIT 1
        `
      : [{ id: null }];
  const [payment] = await executor`
    INSERT INTO public.expense_payments (
      business_id,
      expense_id,
      financial_account_id,
      payment_source,
      payment_method,
      amount,
      currency,
      paid_by_user_id,
      payment_date,
      status,
      idempotency_key,
      request_hash,
      created_by_user_id
    )
    VALUES (
      ${fixture.businessId},
      ${expenseId},
      ${account.id},
      ${source},
      'cash',
      ${amount},
      'ETB',
      ${fixture.actorId},
      CURRENT_DATE,
      'completed',
      ${key},
      ${"a".repeat(64)},
      ${fixture.actorId}
    )
    ON CONFLICT (business_id, idempotency_key) DO NOTHING
    RETURNING id
  `;
  return payment ?? null;
}

async function postPaymentJournal(executor, expenseId, paymentId, amount, source) {
  const [clearing] = await executor`
    SELECT id FROM public.chart_of_accounts
    WHERE business_id = ${fixture.businessId} AND system_key = 'expense_clearing'
  `;
  const lines = [];
  if (source === "company_account") {
    const [account] = await executor`
      SELECT id, ledger_account_id FROM public.financial_accounts
      WHERE business_id = ${fixture.businessId}
      ORDER BY id LIMIT 1
    `;
    lines.push(
      { accountId: clearing.id, debit: amount, credit: "0.00" },
      {
        accountId: account.ledger_account_id,
        debit: "0.00",
        credit: amount,
        financialAccountId: account.id,
      },
    );
  } else {
    const [allocation] = await executor`
      SELECT allocation_amount FROM public.expense_allocations
      WHERE business_id = ${fixture.businessId}
        AND expense_id = ${expenseId}
        AND founder_user_id = ${fixture.actorId}
    `;
    const paymentCents = decimalToCents(amount);
    const capitalCents =
      paymentCents < decimalToCents(allocation.allocation_amount)
        ? paymentCents
        : decimalToCents(allocation.allocation_amount);
    const payableCents = paymentCents - capitalCents;
    const [capital] = await executor`
      SELECT id FROM public.chart_of_accounts
      WHERE business_id = ${fixture.businessId}
        AND system_key = 'founder_capital_contributions'
    `;
    const [payable] = await executor`
      SELECT id FROM public.chart_of_accounts
      WHERE business_id = ${fixture.businessId}
        AND system_key = 'founder_reimbursement_payable'
    `;
    lines.push({
      accountId: clearing.id,
      debit: amount,
      credit: "0.00",
    });
    if (capitalCents > 0n) {
      lines.push({
        accountId: capital.id,
        debit: "0.00",
        credit: centsToDecimal(capitalCents),
        founderUserId: fixture.actorId,
      });
    }
    if (payableCents > 0n) {
      lines.push({
        accountId: payable.id,
        debit: "0.00",
        credit: centsToDecimal(payableCents),
        founderUserId: fixture.actorId,
      });
    }
  }
  const [entry] = await executor`
    INSERT INTO public.journal_entries (
      business_id, entry_date, description, currency, source_type, source_id,
      idempotency_key, request_hash, created_by_user_id
    )
    VALUES (
      ${fixture.businessId}, CURRENT_DATE, 'Integration expense payment',
      'ETB', 'expense_payment', ${paymentId},
      ${`payment-entry-${randomUUID()}`}, ${"a".repeat(64)}, ${fixture.actorId}
    )
    RETURNING id
  `;
  for (const [index, line] of lines.entries()) {
    await executor`
      INSERT INTO public.journal_entry_lines (
        business_id, journal_entry_id, line_number, account_id,
        financial_account_id, founder_user_id, source_expense_id,
        debit_amount, credit_amount
      )
      VALUES (
        ${fixture.businessId}, ${entry.id}, ${index + 1}, ${line.accountId},
        ${line.financialAccountId ?? null}, ${line.founderUserId ?? null},
        ${expenseId}, ${line.debit}, ${line.credit}
      )
    `;
  }
  await executor`
    UPDATE public.journal_entries
    SET status = 'posted', posted_by_user_id = ${fixture.actorId},
        posted_at = now()
    WHERE id = ${entry.id}
  `;
}

async function insertPayment(executor, expenseId, amount, key, source = "personal_funds") {
  return withTransaction(executor, async (transaction) => {
    const payment = await insertPaymentRow(
      transaction,
      expenseId,
      amount,
      key,
      source,
    );
    if (!payment) {
      return null;
    }
    await postPaymentJournal(
      transaction,
      expenseId,
      payment.id,
      amount,
      source,
    );
    return payment.id;
  });
}

function reversalSlices(lines, alreadyReversed, reversalAmount) {
  const already = decimalToCents(alreadyReversed);
  const requestedEnd = already + decimalToCents(reversalAmount);
  const slicesFor = (field) => {
    let cursor = 0n;
    const slices = new Map();
    for (let index = lines.length - 1; index >= 0; index -= 1) {
      const lineAmount = decimalToCents(lines[index][field]);
      if (lineAmount === 0n) continue;
      const overlapStart = cursor > already ? cursor : already;
      const end = cursor + lineAmount;
      const overlapEnd = end < requestedEnd ? end : requestedEnd;
      if (overlapEnd > overlapStart) {
        slices.set(index, overlapEnd - overlapStart);
      }
      cursor = end;
    }
    return slices;
  };
  const debitSlices = slicesFor("debit_amount");
  const creditSlices = slicesFor("credit_amount");
  return lines.flatMap((line, index) => {
    const debit = creditSlices.get(index) ?? 0n;
    const credit = debitSlices.get(index) ?? 0n;
    if (debit === 0n && credit === 0n) return [];
    return [{
      ...line,
      debit: centsToDecimal(debit),
      credit: centsToDecimal(credit),
    }];
  });
}

async function insertReversal(executor, expenseId, paymentId, amount, key) {
  return withTransaction(executor, async (transaction) => {
    await transaction`
      SELECT set_config('request.jwt.claim.sub', ${fixture.actorId}, true)
    `;
    const [payment] = await transaction`
      SELECT payment_source FROM public.expense_payments
      WHERE id = ${paymentId} AND business_id = ${fixture.businessId}
    `;
    const [prior] = await transaction`
      SELECT COALESCE(SUM(amount), 0)::text AS total
      FROM public.expense_payment_reversals
      WHERE payment_id = ${paymentId} AND business_id = ${fixture.businessId}
    `;
    const [original] = await transaction`
      SELECT id FROM public.journal_entries
      WHERE business_id = ${fixture.businessId}
        AND source_type = 'expense_payment' AND source_id = ${paymentId}
        AND status = 'posted'
    `;
    const originalLines = await transaction`
      SELECT line_number, account_id, financial_account_id, founder_user_id,
             source_expense_id, debit_amount::text, credit_amount::text
      FROM public.journal_entry_lines
      WHERE journal_entry_id = ${original.id}
      ORDER BY line_number
    `;
    const reversalLines = reversalSlices(originalLines, prior.total, amount);
    const [reversal] = await transaction`
    INSERT INTO public.expense_payment_reversals (
      business_id,
      payment_id,
      expense_id,
      amount,
      reason,
      idempotency_key,
      request_hash,
      reversed_by_user_id
    )
    VALUES (
      ${fixture.businessId},
      ${paymentId},
      ${expenseId},
      ${amount},
      'Local PostgreSQL integration test',
      ${key},
      ${"b".repeat(64)},
      ${fixture.actorId}
    )
    RETURNING id
  `;
    const [entry] = await transaction`
      INSERT INTO public.journal_entries (
        business_id, entry_date, description, currency, source_type, source_id,
        idempotency_key, request_hash, created_by_user_id
      )
      VALUES (
        ${fixture.businessId}, CURRENT_DATE, 'Integration payment reversal',
        'ETB', 'expense_payment_reversal', ${reversal.id},
        ${`reversal-entry-${randomUUID()}`}, ${"b".repeat(64)},
        ${fixture.actorId}
      )
      RETURNING id
    `;
    for (const [index, line] of reversalLines.entries()) {
      await transaction`
        INSERT INTO public.journal_entry_lines (
          business_id, journal_entry_id, line_number, account_id,
          financial_account_id, founder_user_id, source_expense_id,
          debit_amount, credit_amount
        )
        VALUES (
          ${fixture.businessId}, ${entry.id}, ${line.line_number},
          ${line.account_id}, ${line.financial_account_id},
          ${line.founder_user_id}, ${line.source_expense_id},
          ${line.debit}, ${line.credit}
        )
      `;
    }
    await transaction`
      UPDATE public.journal_entries
      SET status = 'posted', posted_by_user_id = ${fixture.actorId},
          posted_at = now()
      WHERE id = ${entry.id}
    `;
    return reversal.id;
  });
}

async function insertReimbursementPayment(executor, expenseId, amount, key) {
  return withTransaction(executor, async (transaction) => {
    await transaction`
      SELECT set_config('request.jwt.claim.sub', ${fixture.actorId}, true)
    `;
    const [account] = await transaction`
      SELECT id, ledger_account_id
      FROM public.financial_accounts
      WHERE business_id = ${fixture.businessId}
      ORDER BY id LIMIT 1
    `;
    const [payable] = await transaction`
      SELECT id FROM public.chart_of_accounts
      WHERE business_id = ${fixture.businessId}
        AND system_key = 'founder_reimbursement_payable'
    `;
    const [payment] = await transaction`
      INSERT INTO public.founder_reimbursement_payments (
        business_id, expense_id, founder_user_id, financial_account_id,
        payment_method, amount, payment_date, idempotency_key, request_hash,
        paid_by_user_id
      )
      VALUES (
        ${fixture.businessId}, ${expenseId}, ${fixture.actorId}, ${account.id},
        'bank_transfer', ${amount}, CURRENT_DATE, ${key},
        ${"c".repeat(64)}, ${fixture.actorId}
      )
      RETURNING id
    `;
    const [entry] = await transaction`
      INSERT INTO public.journal_entries (
        business_id, entry_date, description, currency, source_type, source_id,
        idempotency_key, request_hash, created_by_user_id
      )
      VALUES (
        ${fixture.businessId}, CURRENT_DATE, 'Integration reimbursement',
        'ETB', 'founder_reimbursement_payment', ${payment.id},
        ${`reimbursement-entry-${randomUUID()}`}, ${"d".repeat(64)},
        ${fixture.actorId}
      )
      RETURNING id
    `;
    await transaction`
      INSERT INTO public.journal_entry_lines (
        business_id, journal_entry_id, line_number, account_id,
        founder_user_id, source_expense_id, debit_amount, credit_amount
      )
      VALUES (
        ${fixture.businessId}, ${entry.id}, 1, ${payable.id},
        ${fixture.actorId}, ${expenseId}, ${amount}, '0.00'
      )
    `;
    await transaction`
      INSERT INTO public.journal_entry_lines (
        business_id, journal_entry_id, line_number, account_id,
        financial_account_id, source_expense_id, debit_amount, credit_amount
      )
      VALUES (
        ${fixture.businessId}, ${entry.id}, 2, ${account.ledger_account_id},
        ${account.id}, ${expenseId}, '0.00', ${amount}
      )
    `;
    await transaction`
      UPDATE public.journal_entries
      SET status = 'posted', posted_by_user_id = ${fixture.actorId},
          posted_at = now()
      WHERE id = ${entry.id}
    `;
    return payment.id;
  });
}

async function insertReimbursementReversal(
  executor,
  expenseId,
  paymentId,
  amount,
  key,
) {
  return withTransaction(executor, async (transaction) => {
    await transaction`
      SELECT set_config('request.jwt.claim.sub', ${fixture.actorId}, true)
    `;
    const [prior] = await transaction`
      SELECT COALESCE(SUM(amount), 0)::text AS total
      FROM public.founder_reimbursement_payment_reversals
      WHERE reimbursement_payment_id = ${paymentId}
        AND business_id = ${fixture.businessId}
    `;
    const [original] = await transaction`
      SELECT id FROM public.journal_entries
      WHERE business_id = ${fixture.businessId}
        AND source_type = 'founder_reimbursement_payment'
        AND source_id = ${paymentId} AND status = 'posted'
    `;
    const originalLines = await transaction`
      SELECT line_number, account_id, financial_account_id, founder_user_id,
             source_expense_id, debit_amount::text, credit_amount::text
      FROM public.journal_entry_lines
      WHERE journal_entry_id = ${original.id}
      ORDER BY line_number
    `;
    const reversalLines = reversalSlices(originalLines, prior.total, amount);
    const [reversal] = await transaction`
      INSERT INTO public.founder_reimbursement_payment_reversals (
        business_id, reimbursement_payment_id, expense_id, founder_user_id,
        amount, reason, idempotency_key, request_hash, reversed_by_user_id
      )
      VALUES (
        ${fixture.businessId}, ${paymentId}, ${expenseId}, ${fixture.actorId},
        ${amount}, 'Integration reimbursement reversal', ${key},
        ${"e".repeat(64)}, ${fixture.actorId}
      )
      RETURNING id
    `;
    const [entry] = await transaction`
      INSERT INTO public.journal_entries (
        business_id, entry_date, description, currency, source_type, source_id,
        idempotency_key, request_hash, created_by_user_id
      )
      VALUES (
        ${fixture.businessId}, CURRENT_DATE, 'Integration reimbursement reversal',
        'ETB', 'founder_reimbursement_reversal', ${reversal.id},
        ${`reimbursement-reversal-entry-${randomUUID()}`},
        ${"f".repeat(64)}, ${fixture.actorId}
      )
      RETURNING id
    `;
    for (const [index, line] of reversalLines.entries()) {
      await transaction`
        INSERT INTO public.journal_entry_lines (
          business_id, journal_entry_id, line_number, account_id,
          financial_account_id, founder_user_id, source_expense_id,
          debit_amount, credit_amount
        )
        VALUES (
          ${fixture.businessId}, ${entry.id}, ${index + 1}, ${line.account_id},
          ${line.financial_account_id}, ${line.founder_user_id},
          ${line.source_expense_id}, ${line.debit}, ${line.credit}
        )
      `;
    }
    await transaction`
      UPDATE public.journal_entries
      SET status = 'posted', posted_by_user_id = ${fixture.actorId},
          posted_at = now()
      WHERE id = ${entry.id}
    `;
    return reversal.id;
  });
}

test(
  "database protects immutable rows and keeps expense lifecycle separate across partial/full reversals",
  { skip },
  async () => {
    const expenseId = await createApprovedExpense("100.00");
    const paymentId = await insertPayment(
      database,
      expenseId,
      "100.00",
      `payment-${randomUUID()}`,
    );

    const [fullyPaid] = await database`
      SELECT status, payment_status
      FROM public.expenses
      WHERE id = ${expenseId}
    `;
    assert.equal(fullyPaid.status, "approved");
    assert.equal(fullyPaid.payment_status, "fully_paid");

    await assert.rejects(
      database`UPDATE public.expense_payments SET notes = 'changed' WHERE id = ${paymentId}`,
    );
    await assert.rejects(
      database`DELETE FROM public.expense_payments WHERE id = ${paymentId}`,
    );

    await insertReversal(database, expenseId, paymentId, "25.00", `reversal-${randomUUID()}`);
    await insertReversal(database, expenseId, paymentId, "25.00", `reversal-${randomUUID()}`);
    const [partiallyReversed] = await database`
      SELECT status, payment_status
      FROM public.expenses
      WHERE id = ${expenseId}
    `;
    assert.equal(partiallyReversed.status, "approved");
    assert.equal(partiallyReversed.payment_status, "partially_paid");

    const [lastReversal] = await database`
      SELECT id
      FROM public.expense_payment_reversals
      WHERE business_id = ${fixture.businessId}
        AND payment_id = ${paymentId}
      ORDER BY reversed_at DESC
      LIMIT 1
    `;
    await assert.rejects(
      database`UPDATE public.expense_payment_reversals SET reason = 'changed' WHERE id = ${lastReversal.id}`,
    );
    await assert.rejects(
      database`DELETE FROM public.expense_payment_reversals WHERE id = ${lastReversal.id}`,
    );

    await insertReversal(database, expenseId, paymentId, "50.00", `reversal-${randomUUID()}`);
    const [fullyReversed] = await database`
      SELECT status, payment_status
      FROM public.expenses
      WHERE id = ${expenseId}
    `;
    assert.equal(fullyReversed.status, "approved");
    assert.equal(fullyReversed.payment_status, "unpaid");
    await assert.rejects(
      insertReversal(database, expenseId, paymentId, "0.01", `reversal-${randomUUID()}`),
    );
  },
);

test(
  "concurrent reversal inserts serialize and cannot exceed the original payment",
  { skip },
  async () => {
    const expenseId = await createApprovedExpense("100.00");
    const paymentId = await insertPayment(
      database,
      expenseId,
      "100.00",
      `payment-${randomUUID()}`,
    );
    const secondConnection = postgres(connectionString, {
      ssl: false,
      max: 1,
      connect_timeout: 5,
    });
    let readyCount = 0;
    let release;
    const barrier = new Promise((resolve) => {
      release = resolve;
    });
    const attempt = (executor, amount) =>
      executor.begin(async (transaction) => {
        await transaction`SET LOCAL lock_timeout = '10s'`;
        readyCount += 1;
        if (readyCount === 2) {
          release();
        }
        await barrier;
        return insertReversal(
          transaction,
          expenseId,
          paymentId,
          amount,
          `reversal-${randomUUID()}`,
        );
      });

    try {
      const results = await Promise.allSettled([
        attempt(database, "60.00"),
        attempt(secondConnection, "50.00"),
      ]);
      const succeeded = results.filter((result) => result.status === "fulfilled");
      const failed = results.filter((result) => result.status === "rejected");
      assert.equal(
        succeeded.length,
        1,
        results.map((result) => result.reason?.message ?? "fulfilled").join("; "),
      );
      assert.equal(failed.length, 1);
      const [totals] = await database`
        SELECT COALESCE(SUM(amount), 0)::text AS reversed_total
        FROM public.expense_payment_reversals
        WHERE business_id = ${fixture.businessId}
          AND payment_id = ${paymentId}
      `;
      assert.ok(["50.00", "60.00"].includes(totals.reversed_total));
    } finally {
      await secondConnection.end({ timeout: 2 });
    }
  },
);

test(
  "concurrent duplicate payment inserts are protected by the business idempotency constraint",
  { skip },
  async () => {
    const expenseId = await createApprovedExpense("100.00");
    const key = `payment-${randomUUID()}`;
    const secondConnection = postgres(connectionString, {
      ssl: false,
      max: 1,
      connect_timeout: 5,
    });
    try {
      const insertOnce = (executor) =>
        executor.begin(async (transaction) => {
          const payment = await insertPaymentRow(
            transaction,
            expenseId,
            "10.00",
            key,
            "personal_funds",
          );
          if (!payment) {
            return [];
          }
          await postPaymentJournal(
            transaction,
            expenseId,
            payment.id,
            "10.00",
            "personal_funds",
          );
          return [payment];
        });
      const results = await Promise.all([
        insertOnce(database),
        insertOnce(secondConnection),
      ]);
      assert.equal(results[0].length + results[1].length, 1);
      const [count] = await database`
        SELECT COUNT(*)::int AS count
        FROM public.expense_payments
        WHERE business_id = ${fixture.businessId}
          AND idempotency_key = ${key}
      `;
      assert.equal(count.count, 1);
    } finally {
      await secondConnection.end({ timeout: 2 });
    }
  },
);

test(
  "cross-business payment references fail and failed transactions roll back payment, reversal, and audit writes",
  { skip },
  async () => {
    const expenseId = await createApprovedExpense("100.00");
    await assert.rejects(
      database`
        INSERT INTO public.expense_payments (
          business_id, expense_id, financial_account_id, payment_source,
          payment_method, amount, currency, paid_by_user_id, payment_date,
          status, idempotency_key, request_hash, created_by_user_id
        )
        VALUES (
          ${fixture.otherBusinessId}, ${expenseId}, NULL, 'personal_funds',
          'cash', '10.00', 'ETB', ${fixture.actorId}, CURRENT_DATE,
          'completed', ${`cross-${randomUUID()}`}, ${"d".repeat(64)},
          ${fixture.actorId}
        )
      `,
    );

    const paymentKey = `rollback-payment-${randomUUID()}`;
    let rolledBackPaymentId;
    await assert.rejects(
      database.begin(async (transaction) => {
        const [payment] = await transaction`
          INSERT INTO public.expense_payments (
            business_id, expense_id, financial_account_id, payment_source,
            payment_method, amount, currency, paid_by_user_id, payment_date,
            status, idempotency_key, request_hash, created_by_user_id
          )
          VALUES (
            ${fixture.businessId}, ${expenseId}, NULL, 'personal_funds',
            'cash', '10.00', 'ETB', ${fixture.actorId}, CURRENT_DATE,
            'completed', ${paymentKey}, ${"e".repeat(64)}, ${fixture.actorId}
          )
          RETURNING id
        `;
        rolledBackPaymentId = payment.id;
        await transaction`
          INSERT INTO public.audit_logs (
            business_id, actor_user_id, action, entity_type, entity_id
          )
          VALUES (
            ${fixture.businessId}, ${fixture.actorId}, 'expense.payment_created',
            'expense_payment', ${payment.id}
          )
        `;
        throw new Error("force transaction rollback");
      }),
      /force transaction rollback/,
    );
    const [rolledBack] = await database`
      SELECT
        (SELECT COUNT(*) FROM public.expense_payments WHERE idempotency_key = ${paymentKey})::int AS payments,
        (SELECT COUNT(*) FROM public.audit_logs WHERE entity_id = ${rolledBackPaymentId})::int AS audits,
        (SELECT payment_status FROM public.expenses WHERE id = ${expenseId}) AS payment_status
    `;
    assert.equal(rolledBack.payments, 0);
    assert.equal(rolledBack.audits, 0);
    assert.equal(rolledBack.payment_status, "unpaid");

    const existingPaymentId = await insertPayment(
      database,
      expenseId,
      "10.00",
      `rollback-source-${randomUUID()}`,
    );
    const reversalKey = `rollback-reversal-${randomUUID()}`;
    let rolledBackReversalId;
    await assert.rejects(
      database.begin(async (transaction) => {
        const reversalId = await insertReversal(
          transaction,
          expenseId,
          existingPaymentId,
          "5.00",
          reversalKey,
        );
        rolledBackReversalId = reversalId;
        await transaction`
          INSERT INTO public.audit_logs (
            business_id, actor_user_id, action, entity_type, entity_id
          )
          VALUES (
            ${fixture.businessId}, ${fixture.actorId}, 'expense.payment_reversed',
            'expense_payment_reversal', ${reversalId}
          )
        `;
        throw new Error("force reversal rollback");
      }),
      /force reversal rollback/,
    );
    const [reversalRollback] = await database`
      SELECT
        (SELECT COUNT(*) FROM public.expense_payment_reversals WHERE idempotency_key = ${reversalKey})::int AS reversals,
        (SELECT COUNT(*) FROM public.audit_logs WHERE entity_id = ${rolledBackReversalId})::int AS audits,
        (SELECT payment_status FROM public.expenses WHERE id = ${expenseId}) AS payment_status
    `;
    assert.equal(reversalRollback.reversals, 0);
    assert.equal(reversalRollback.audits, 0);
    assert.equal(reversalRollback.payment_status, "partially_paid");
  },
);

test(
  "database preserves three equal founders and rejects incomplete approval rounds",
  { skip },
  async () => {
    const businesses = await database`
      SELECT b.id,
             COUNT(*) FILTER (
               WHERE bm.role = 'partner' AND bm.status = 'active'
             )::int AS active_partners,
             COUNT(*) FILTER (
               WHERE bm.role = 'partner' AND bm.status = 'active'
                 AND bm.ownership_shares = 1
             )::int AS equal_founders,
             SUM(bm.ownership_shares)::int AS total_shares
      FROM public.businesses b
      JOIN public.business_members bm ON bm.business_id = b.id
      WHERE b.id IN (${fixture.businessId}, ${fixture.otherBusinessId})
      GROUP BY b.id
    `;
    assert.equal(businesses.length, 2);
    for (const business of businesses) {
      assert.equal(business.active_partners, 3);
      assert.equal(business.equal_founders, 3);
      assert.equal(business.total_shares, 3);
    }

    await assert.rejects(
      database.begin(async (transaction) => {
        await transaction`
          UPDATE public.business_members
          SET role = 'staff'
          WHERE business_id = ${fixture.businessId}
            AND user_id = ${fixture.actorId}
        `;
      }),
      /three|founder|share|ownership/i,
    );

    const rejectedExpense = randomUUID();
    await assert.rejects(
      database.begin(async (transaction) => {
        await transaction`
          SELECT set_config('request.jwt.claim.sub', ${fixture.actorId}, true)
        `;
        await transaction`
          INSERT INTO public.expenses (
            id, business_id, reference_number, description, category_id,
            amount, currency, expense_date, created_by_user_id,
            funding_treatment
          )
          VALUES (
            ${rejectedExpense}, ${fixture.businessId},
            ${`incomplete-approval-${randomUUID()}`}, 'Incomplete approval',
            ${fixture.categoryId}, '9.00', 'ETB', CURRENT_DATE,
            ${fixture.actorId}, 'personal_funds'
          )
        `;
        const [round] = await transaction`
          INSERT INTO public.expense_approval_rounds (
            business_id, expense_id, revision_number, funding_treatment,
            submitted_by_user_id
          )
          VALUES (
            ${fixture.businessId}, ${rejectedExpense}, 1, 'personal_funds',
            ${fixture.actorId}
          )
          RETURNING id
        `;
        const founders = await transaction`
          SELECT user_id FROM public.business_members
          WHERE business_id = ${fixture.businessId}
            AND role = 'partner' AND status = 'active'
          ORDER BY user_id LIMIT 2
        `;
        for (const founder of founders) {
          await transaction`
            INSERT INTO public.expense_approvals (
              business_id, approval_round_id, expense_id,
              expense_revision_number, founder_user_id
            )
            VALUES (
              ${fixture.businessId}, ${round.id}, ${rejectedExpense}, 1,
              ${founder.user_id}
            )
          `;
        }
      }),
      /exactly three records/,
    );
    const [rolledBack] = await database`
      SELECT COUNT(*)::int AS count
      FROM public.expenses WHERE id = ${rejectedExpense}
    `;
    assert.equal(rolledBack.count, 0);
  },
);

test(
  "funding treatment and approval allocations are revision-bound and append-only",
  { skip },
  async () => {
    const treatments = [
      "company_funds",
      "personal_funds",
      "founder_loan",
      "capital_contribution",
    ];
    const expenseIds = [];
    for (const treatment of treatments) {
      expenseIds.push(await createApprovedExpense("90.00", treatment));
    }
    const treatmentRows = await database`
      SELECT e.funding_treatment AS expense_treatment,
             r.funding_treatment AS approval_treatment
      FROM public.expenses e
      JOIN public.expense_approval_rounds r
        ON r.business_id = e.business_id AND r.expense_id = e.id
      WHERE e.id = ANY(${database.array(expenseIds)}::uuid[])
    `;
    assert.equal(treatmentRows.length, 4);
    for (const treatment of treatments) {
      assert.ok(
        treatmentRows.some(
          (row) =>
            row.expense_treatment === treatment &&
            row.approval_treatment === treatment,
        ),
      );
    }

    const revisedExpenseId = await createApprovedExpense("45.00");
    const [priorSnapshot] = await database`
      SELECT r.id AS round_id, SUM(a.allocation_amount)::text AS total
      FROM public.expense_approval_rounds r
      JOIN public.expense_allocations a
        ON a.business_id = r.business_id
       AND a.approval_round_id = r.id
      WHERE r.business_id = ${fixture.businessId}
        AND r.expense_id = ${revisedExpenseId}
      GROUP BY r.id
    `;
    await database`
      UPDATE public.expenses
      SET funding_treatment = 'founder_loan'
      WHERE id = ${revisedExpenseId}
    `;
    const [revised] = await database`
      SELECT status, revision_number, funding_treatment
      FROM public.expenses WHERE id = ${revisedExpenseId}
    `;
    const [retainedSnapshot] = await database`
      SELECT r.status, r.funding_treatment,
             SUM(a.allocation_amount)::text AS total
      FROM public.expense_approval_rounds r
      JOIN public.expense_allocations a
        ON a.business_id = r.business_id
       AND a.approval_round_id = r.id
      WHERE r.id = ${priorSnapshot.round_id}
      GROUP BY r.status, r.funding_treatment
    `;
    assert.equal(revised.status, "draft");
    assert.equal(revised.revision_number, 2);
    assert.equal(revised.funding_treatment, "founder_loan");
    assert.equal(retainedSnapshot.status, "approved");
    assert.equal(retainedSnapshot.funding_treatment, "personal_funds");
    assert.equal(retainedSnapshot.total, "45.00");

    const expenseId = await createApprovedExpense("900.00");
    const [round] = await database`
      SELECT id FROM public.expense_approval_rounds
      WHERE business_id = ${fixture.businessId} AND expense_id = ${expenseId}
    `;
    const allocations = await database`
      SELECT founder_user_id, allocation_amount::text
      FROM public.expense_allocations
      WHERE business_id = ${fixture.businessId} AND expense_id = ${expenseId}
      ORDER BY allocation_order
    `;
    assert.equal(allocations.length, 3);
    assert.equal(
      allocations.reduce(
        (total, row) => total + decimalToCents(row.allocation_amount),
        0n,
      ),
      90000n,
    );
    assert.ok(
      allocations.every((row) => decimalToCents(row.allocation_amount) === 30000n),
    );
    await assert.rejects(
      database`
        UPDATE public.expense_allocations
        SET allocation_amount = '301.00'
        WHERE approval_round_id = ${round.id}
      `,
      /immutable|snapshot/i,
    );
    await assert.rejects(
      database`
        UPDATE public.expense_approval_rounds
        SET funding_treatment = 'founder_loan'
        WHERE id = ${round.id}
      `,
      /immutable/i,
    );
    await assert.rejects(
      database`
        UPDATE public.expense_approvals
        SET decision = 'rejected'
        WHERE approval_round_id = ${round.id}
          AND founder_user_id = ${fixture.actorId}
      `,
      /exactly once|retained/i,
    );

    const paymentId = await insertPayment(
      database,
      expenseId,
      "900.00",
      `example-900-${randomUUID()}`,
    );
    const [paymentEntry] = await database`
      SELECT id FROM public.journal_entries
      WHERE business_id = ${fixture.businessId}
        AND source_type = 'expense_payment' AND source_id = ${paymentId}
    `;
    await assert.rejects(
      database`
        UPDATE public.journal_entries
        SET description = 'rewritten'
        WHERE id = ${paymentEntry.id}
      `,
      /immutable/i,
    );
    await assert.rejects(
      database`DELETE FROM public.journal_entries WHERE id = ${paymentEntry.id}`,
      /immutable/i,
    );
    await assert.rejects(
      database`
        UPDATE public.journal_entry_lines
        SET debit_amount = '1.00'
        WHERE journal_entry_id = ${paymentEntry.id}
      `,
      /immutable/i,
    );
    const [journalTotals] = await database`
      SELECT COALESCE(SUM(jel.debit_amount), 0)::text AS debits,
             COALESCE(SUM(jel.credit_amount), 0)::text AS credits
      FROM public.journal_entries je
      JOIN public.journal_entry_lines jel
        ON jel.business_id = je.business_id
       AND jel.journal_entry_id = je.id
      WHERE je.business_id = ${fixture.businessId}
        AND je.source_type = 'expense_payment'
        AND je.source_id = ${paymentId}
        AND je.status = 'posted'
    `;
    assert.equal(journalTotals.debits, "900.00");
    assert.equal(journalTotals.credits, "900.00");
    const subledger = await database`
      SELECT coa.system_key, jel.founder_user_id,
             SUM(jel.credit_amount)::text AS credit
      FROM public.journal_entries je
      JOIN public.journal_entry_lines jel
        ON jel.business_id = je.business_id
       AND jel.journal_entry_id = je.id
      JOIN public.chart_of_accounts coa
        ON coa.business_id = jel.business_id AND coa.id = jel.account_id
      WHERE je.business_id = ${fixture.businessId}
        AND je.source_type = 'expense_payment'
        AND je.source_id = ${paymentId}
        AND je.status = 'posted'
      GROUP BY coa.system_key, jel.founder_user_id
    `;
    assert.ok(
      subledger.some(
        (row) =>
          row.system_key === "founder_capital_contributions" &&
          row.founder_user_id === fixture.actorId &&
          row.credit === "300.00",
      ),
    );
    assert.ok(
      subledger.some(
        (row) =>
          row.system_key === "founder_reimbursement_payable" &&
          row.founder_user_id === fixture.actorId &&
          row.credit === "600.00",
      ),
    );
  },
);

test(
  "company-funded expenses post through the mapped bank account and reject personal funding",
  { skip },
  async () => {
    const expenseId = await createApprovedExpense("125.50", "company_funds");
    const paymentId = await insertPayment(
      database,
      expenseId,
      "125.50",
      `company-payment-${randomUUID()}`,
      "company_account",
    );
    const [entry] = await database`
      SELECT id FROM public.journal_entries
      WHERE business_id = ${fixture.businessId}
        AND source_type = 'expense_payment' AND source_id = ${paymentId}
    `;
    const lines = await database`
      SELECT coa.system_key, SUM(jel.debit_amount)::text AS debits,
             SUM(jel.credit_amount)::text AS credits
      FROM public.journal_entry_lines jel
      JOIN public.chart_of_accounts coa
        ON coa.business_id = jel.business_id AND coa.id = jel.account_id
      WHERE jel.business_id = ${fixture.businessId}
        AND jel.journal_entry_id = ${entry.id}
      GROUP BY coa.system_key
    `;
    assert.ok(lines.some((line) => line.system_key === "expense_clearing" && line.debits === "125.50"));
    assert.ok(lines.some((line) => line.system_key === "bank_accounts" && line.credits === "125.50"));

    const rejectedExpense = await createApprovedExpense("10.00", "company_funds");
    await assert.rejects(
      insertPayment(
        database,
        rejectedExpense,
        "10.00",
        `wrong-source-${randomUUID()}`,
        "personal_funds",
      ),
      /conflicts with the approved funding treatment/i,
    );
  },
);

test(
  "founder reimbursement payments and reversals preserve balanced subledger history",
  { skip },
  async () => {
    const expenseId = await createApprovedExpense("900.00");
    await insertPayment(
      database,
      expenseId,
      "900.00",
      `reimbursement-source-${randomUUID()}`,
    );
    const reimbursementId = await insertReimbursementPayment(
      database,
      expenseId,
      "400.00",
      `founder-reimbursement-${randomUUID()}`,
    );
    const reversalId = await insertReimbursementReversal(
      database,
      expenseId,
      reimbursementId,
      "100.00",
      `founder-reimbursement-reversal-${randomUUID()}`,
    );
    await assert.rejects(
      database`
        UPDATE public.founder_reimbursement_payments
        SET notes = 'changed'
        WHERE id = ${reimbursementId}
      `,
      /immutable/i,
    );
    await assert.rejects(
      database`
        DELETE FROM public.founder_reimbursement_payment_reversals
        WHERE id = ${reversalId}
      `,
      /append-only/i,
    );
    const [balance] = await database`
      SELECT SUM(jel.credit_amount - jel.debit_amount)::text AS payable
      FROM public.journal_entry_lines jel
      JOIN public.chart_of_accounts coa
        ON coa.business_id = jel.business_id AND coa.id = jel.account_id
      JOIN public.journal_entries je
        ON je.business_id = jel.business_id
       AND je.id = jel.journal_entry_id
      WHERE jel.business_id = ${fixture.businessId}
        AND jel.source_expense_id = ${expenseId}
        AND jel.founder_user_id = ${fixture.actorId}
        AND coa.system_key = 'founder_reimbursement_payable'
        AND je.status = 'posted'
    `;
    assert.equal(balance.payable, "300.00");
    const [unbalanced] = await database`
      SELECT COUNT(*)::int AS count
      FROM (
        SELECT je.id
        FROM public.journal_entries je
        JOIN public.journal_entry_lines jel
          ON jel.business_id = je.business_id
         AND jel.journal_entry_id = je.id
        WHERE je.business_id = ${fixture.businessId}
          AND je.status = 'posted'
        GROUP BY je.id
        HAVING SUM(jel.debit_amount) <> SUM(jel.credit_amount)
      ) entries
    `;
    assert.equal(unbalanced.count, 0);
  },
);
