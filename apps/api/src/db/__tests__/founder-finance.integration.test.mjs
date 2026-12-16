import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { after, test } from "node:test";
import postgres from "postgres";

const connectionString = process.env.AKA_LOZI_PG_TEST_URL;
const fixture = {
  businessId: process.env.AKA_LOZI_PG_TEST_BUSINESS_ID,
  otherBusinessId: process.env.AKA_LOZI_PG_TEST_OTHER_BUSINESS_ID,
  actorId: process.env.AKA_LOZI_PG_TEST_ACTOR_ID,
};
const uuidPattern =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const configured =
  typeof connectionString === "string" &&
  Object.values(fixture).every(
    (value) => typeof value === "string" && uuidPattern.test(value),
  );
let database;
let finance;
let closeDbConnection;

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
    parsedUrl.port !== "5547" ||
    databaseName !== "aka_lozi_migration_test"
  ) {
    throw new Error(
      "Founder finance integration tests only permit 127.0.0.1:5547/aka_lozi_migration_test",
    );
  }
  if (!configured) {
    throw new Error(
      "Founder finance integration tests require the local business and actor fixture UUIDs",
    );
  }
  process.env.DATABASE_URL = connectionString;
  process.env.DATABASE_SSL = "disable";
  database = postgres(connectionString, {
    ssl: false,
    max: 4,
    connect_timeout: 5,
  });
  finance = await import("../../lib/finance/founder-finance.ts");
  ({ closeDbConnection } = await import("../index.ts"));
}

after(async () => {
  if (database) {
    await database.end({ timeout: 2 });
  }
  if (closeDbConnection) {
    await closeDbConnection();
  }
});

function actor(userId) {
  return { userId, requestId: randomUUID() };
}

function amountMinor(amount) {
  const [whole, fraction = ""] = amount.split(".");
  return BigInt(whole) * 100n + BigInt(fraction.padEnd(2, "0"));
}

async function createTransaction({
  transactionType,
  founderUserId,
  relatedTransactionId = null,
  amount,
  financialAccountId,
  paymentMethod = "bank_transfer",
}) {
  const idempotencyKey = `integration-${randomUUID()}`;
  const result = await finance.createFounderFinanceTransaction(actor(fixture.actorId), {
    businessId: fixture.businessId,
    transactionType,
    founderUserId,
    relatedTransactionId,
    financialAccountId,
    amount,
    transactionDate: "2026-03-15",
    description: `Founder finance integration ${transactionType}`,
    counterparty: null,
    paymentMethod: transactionType === "founder_salary_accrual" ? null : paymentMethod,
    externalReference: null,
    notes: null,
    idempotencyKey,
  });
  return { ...result, testIdempotencyKey: idempotencyKey };
}

async function approveAll(transactionId, founders, parallelLastTwo = false) {
  const decide = (founderUserId) =>
    finance.decideFounderFinanceApproval(actor(founderUserId), {
      businessId: fixture.businessId,
      transactionId,
      decision: "approved",
      comment: null,
    });
  if (!parallelLastTwo) {
    let result;
    for (const founderUserId of founders) {
      result = await decide(founderUserId);
    }
    return result;
  }
  await decide(founders[0]);
  return Promise.all(founders.slice(1).map(decide));
}

test(
  "founder finance approval, posting, idempotency, settlement, reversal, and isolation work in PostgreSQL",
  { skip: configured ? false : "Set local PostgreSQL integration fixtures to run" },
  async () => {
    const [founderRows, accountRows, otherAccountRows] = await Promise.all([
      database`
        SELECT user_id
        FROM public.business_members
        WHERE business_id = ${fixture.businessId}
          AND role = 'partner' AND status = 'active' AND ownership_shares = 1
        ORDER BY user_id
      `,
      database`
        SELECT account.id
        FROM public.financial_accounts AS account
        JOIN public.chart_of_accounts AS ledger
          ON ledger.id = account.ledger_account_id
         AND ledger.business_id = account.business_id
        WHERE account.business_id = ${fixture.businessId}
          AND account.is_active AND account.currency = 'ETB'
          AND ledger.is_active AND ledger.account_type = 'asset'
        ORDER BY account.id
        LIMIT 1
      `,
      database`
        SELECT account.id
        FROM public.financial_accounts AS account
        JOIN public.chart_of_accounts AS ledger
          ON ledger.id = account.ledger_account_id
         AND ledger.business_id = account.business_id
        WHERE account.business_id = ${fixture.otherBusinessId}
          AND account.is_active AND account.currency = 'ETB'
          AND ledger.is_active AND ledger.account_type = 'asset'
        ORDER BY account.id
        LIMIT 1
      `,
    ]);
    const founders = founderRows.map((row) => row.user_id);
    assert.equal(founders.length, 3);
    assert.ok(founders.includes(fixture.actorId));
    assert.ok(accountRows.length > 0, "A mapped ETB financial account is required");

    const financialAccountId = accountRows[0].id;
    const capital = await createTransaction({
      transactionType: "capital_contribution",
      founderUserId: fixture.actorId,
      amount: "900.00",
      financialAccountId,
    });
    assert.equal(capital.transaction.status, "pending_approval");
    assert.equal(capital.approvals.length, 3);
    assert.ok(
      capital.approvals.some(
        (approval) => approval.founderUserId === fixture.actorId,
      ),
      "Creator must be included in the approval set",
    );

    const capitalRetry = await finance.createFounderFinanceTransaction(
      actor(fixture.actorId),
      {
        businessId: fixture.businessId,
        transactionType: "capital_contribution",
        founderUserId: fixture.actorId,
        relatedTransactionId: null,
        financialAccountId,
        amount: "900.00",
        transactionDate: "2026-03-15",
        description: capital.transaction.description,
        counterparty: null,
        paymentMethod: "bank_transfer",
        externalReference: null,
        notes: null,
        idempotencyKey: capital.testIdempotencyKey,
      },
    );
    assert.equal(capitalRetry.idempotent, true);
    assert.equal(capitalRetry.transaction.id, capital.transaction.id);
    const [beforeApprovalEntry] = await database`
      SELECT COUNT(*)::int AS count
      FROM public.journal_entries
      WHERE business_id = ${fixture.businessId}
        AND source_type = 'founder_finance_transaction'
        AND source_id = ${capital.transaction.id}
    `;
    assert.equal(beforeApprovalEntry.count, 0);

    await approveAll(capital.transaction.id, founders, true);
    const [capitalPosting] = await database`
      SELECT
        entry.id,
        COUNT(line.id)::int AS line_count,
        SUM(line.debit_amount)::text AS debits,
        SUM(line.credit_amount)::text AS credits,
        COUNT(*) FILTER (
          WHERE ledger.system_key = 'founder_capital_contributions'
            AND line.credit_amount = 900.00
            AND line.founder_user_id = ${fixture.actorId}
        )::int AS capital_lines
      FROM public.journal_entries AS entry
      JOIN public.journal_entry_lines AS line
        ON line.business_id = entry.business_id
       AND line.journal_entry_id = entry.id
      JOIN public.chart_of_accounts AS ledger
        ON ledger.business_id = line.business_id
       AND ledger.id = line.account_id
      WHERE entry.business_id = ${fixture.businessId}
        AND entry.source_type = 'founder_finance_transaction'
        AND entry.source_id = ${capital.transaction.id}
        AND entry.status = 'posted'
      GROUP BY entry.id
    `;
    assert.ok(capitalPosting);
    assert.equal(capitalPosting.line_count, 2);
    assert.equal(capitalPosting.debits, "900.00");
    assert.equal(capitalPosting.credits, "900.00");
    assert.equal(capitalPosting.capital_lines, 1);
    const [postingAudit] = await database`
      SELECT COUNT(*)::int AS count
      FROM public.audit_logs
      WHERE business_id = ${fixture.businessId}
        AND entity_id = ${capital.transaction.id}
        AND action = 'founder_finance.transaction_posted'
    `;
    assert.equal(postingAudit.count, 1);
    const balancesBeforeLoan = await finance.getFounderFinanceBalances(
      actor(fixture.actorId),
      fixture.businessId,
    );
    const founderLoanBalanceBefore = balancesBeforeLoan.founders.find(
      (item) => item.founderUserId === founders[1],
    );

    const loan = await createTransaction({
      transactionType: "founder_loan",
      founderUserId: founders[1],
      amount: "50.00",
      financialAccountId,
    });
    await approveAll(loan.transaction.id, founders);
    const repayment = await createTransaction({
      transactionType: "founder_loan_repayment",
      founderUserId: founders[1],
      relatedTransactionId: loan.transaction.id,
      amount: "20.00",
      financialAccountId,
    });
    await approveAll(repayment.transaction.id, founders);
    await assert.rejects(
      createTransaction({
        transactionType: "founder_loan_repayment",
        founderUserId: founders[1],
        relatedTransactionId: loan.transaction.id,
        amount: "30.01",
        financialAccountId,
      }),
      /settlement exceeds the outstanding balance/i,
    );

    const rejectedRequest = await createTransaction({
      transactionType: "capital_contribution",
      founderUserId: fixture.actorId,
      amount: "1.00",
      financialAccountId,
    });
    const rejectedDecision = await finance.decideFounderFinanceApproval(
      actor(founders[1]),
      {
        businessId: fixture.businessId,
        transactionId: rejectedRequest.transaction.id,
        decision: "rejected",
        comment: "Rejected in integration test",
      },
    );
    assert.equal(rejectedDecision.transaction.status, "rejected");
    const repeatedRejection = await finance.decideFounderFinanceApproval(
      actor(founders[1]),
      {
        businessId: fixture.businessId,
        transactionId: rejectedRequest.transaction.id,
        decision: "rejected",
        comment: "Rejected in integration test",
      },
    );
    assert.equal(repeatedRejection.idempotent, true);
    const [rejectedEntry] = await database`
      SELECT COUNT(*)::int AS count
      FROM public.journal_entries
      WHERE business_id = ${fixture.businessId}
        AND source_type = 'founder_finance_transaction'
        AND source_id = ${rejectedRequest.transaction.id}
    `;
    assert.equal(rejectedEntry.count, 0);

    const balances = await finance.getFounderFinanceBalances(
      actor(fixture.actorId),
      fixture.businessId,
    );
    const founderLoanBalance = balances.founders.find(
      (item) => item.founderUserId === founders[1],
    );
    assert.equal(
      amountMinor(founderLoanBalance.founderLoansPayable) -
        amountMinor(founderLoanBalanceBefore.founderLoansPayable),
      3000n,
    );

    const reversal = await finance.requestFounderFinanceReversal(
      actor(fixture.actorId),
      {
        businessId: fixture.businessId,
        transactionId: capital.transaction.id,
        reason: "Integration verification reversal",
        idempotencyKey: `reversal-${randomUUID()}`,
      },
    );
    assert.equal(reversal.transaction.status, "pending_approval");
    await approveAll(reversal.transaction.id, founders);
    const [reversed] = await database`
      SELECT
        original.status AS original_status,
        reversal.status AS reversal_status,
        reversal.result_journal_entry_id,
        journal_reversal.id AS reversal_record_id
      FROM public.founder_finance_transactions AS original
      JOIN public.founder_finance_transactions AS reversal
        ON reversal.related_transaction_id = original.id
       AND reversal.transaction_type = 'reversal'
      JOIN public.journal_entry_reversals AS journal_reversal
        ON journal_reversal.business_id = reversal.business_id
       AND journal_reversal.reversal_entry_id = reversal.result_journal_entry_id
      WHERE original.id = ${capital.transaction.id}
        AND reversal.id = ${reversal.transaction.id}
    `;
    assert.equal(reversed.original_status, "reversed");
    assert.equal(reversed.reversal_status, "posted");
    assert.ok(reversed.reversal_record_id);

    await assert.rejects(
      database`
        UPDATE public.founder_finance_transactions
        SET amount = 901.00
        WHERE id = ${capital.transaction.id}
      `,
      /immutable/i,
    );
    await assert.rejects(
      database`
        DELETE FROM public.founder_finance_transactions
        WHERE id = ${capital.transaction.id}
      `,
      /append-only/i,
    );

    if (otherAccountRows.length > 0) {
      await assert.rejects(
        finance.createFounderFinanceTransaction(actor(fixture.actorId), {
          businessId: fixture.businessId,
          transactionType: "capital_contribution",
          founderUserId: fixture.actorId,
          relatedTransactionId: null,
          financialAccountId: otherAccountRows[0].id,
          amount: "1.00",
          transactionDate: "2026-03-15",
          description: "Cross-business account rejection",
          counterparty: null,
          paymentMethod: "bank_transfer",
          externalReference: null,
          notes: null,
          idempotencyKey: `cross-business-${randomUUID()}`,
        }),
        /financial account must be active/i,
      );
    }

    const [unbalanced] = await database`
      SELECT COUNT(*)::int AS count
      FROM (
        SELECT entry.id
        FROM public.journal_entries AS entry
        JOIN public.journal_entry_lines AS line
          ON line.business_id = entry.business_id
         AND line.journal_entry_id = entry.id
        WHERE entry.business_id = ${fixture.businessId}
          AND entry.status = 'posted'
        GROUP BY entry.id
        HAVING SUM(line.debit_amount) <> SUM(line.credit_amount)
      ) AS invalid_entries
    `;
    assert.equal(unbalanced.count, 0);
  },
);
