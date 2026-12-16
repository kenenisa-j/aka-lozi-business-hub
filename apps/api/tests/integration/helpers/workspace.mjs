import crypto from "node:crypto";
import { apiRequest, registerTestUser } from "./http-auth.mjs";

const SYSTEM_COA_DEFAULTS = [
  ["1000", "Cash on hand", "asset", "cash_on_hand"],
  ["1010", "Bank accounts", "asset", "bank_accounts"],
  ["1020", "Mobile money", "asset", "mobile_money"],
  ["1090", "Other financial assets", "asset", "other_financial_assets"],
  ["1200", "Inventory", "asset", "inventory"],
  ["1300", "Accounts receivable", "asset", "accounts_receivable"],
  ["1400", "Founder advances receivable", "asset", "founder_advances_receivable"],
  ["2000", "Accounts payable", "liability", "accounts_payable"],
  ["2050", "Expense and vendor clearing", "liability", "expense_clearing"],
  ["2060", "Goods received not invoiced", "liability", "goods_received_not_invoiced"],
  ["2100", "Founder reimbursement payable", "liability", "founder_reimbursement_payable"],
  ["2200", "Founder loans payable", "liability", "founder_loans_payable"],
  ["2300", "Business loans payable", "liability", "business_loans_payable"],
  ["2400", "Founder salaries payable", "liability", "founder_salary_payable"],
  ["3000", "Founder capital contributions", "equity", "founder_capital_contributions"],
  ["3100", "Retained earnings", "equity", "retained_earnings"],
  ["3200", "Founder profit distributions", "equity", "founder_distributions"],
  ["3300", "Founder withdrawals", "equity", "founder_withdrawals"],
  ["4000", "Sales revenue", "income", "sales_revenue"],
  ["5000", "Cost of goods sold", "expense", "cost_of_goods_sold"],
  ["5100", "Operating expenses", "expense", "operating_expenses"],
  ["5200", "Founder salaries", "expense", "founder_salary_expense"],
];

export async function seedThreeFounderWorkspace(
  sql,
  { slug, name, founders, actorUserId },
) {
  let businessId;
  await sql.begin(async (tx) => {
    const [biz] = await tx`
      INSERT INTO public.businesses (name, slug, status, created_by)
      VALUES (${name}, ${slug}, 'active', ${actorUserId})
      RETURNING id
    `;
    businessId = biz.id;

    await tx`
      INSERT INTO public.business_settings (business_id, currency, country, timezone)
      VALUES (${businessId}, 'ETB', 'Ethiopia', 'Africa/Addis_Ababa')
    `;

    for (const f of founders) {
      await tx`
        INSERT INTO public.business_members (business_id, user_id, role, ownership_shares, status, joined_at)
        VALUES (${businessId}, ${f.user.id}, 'partner', 1, 'active', now())
      `;
    }

    for (const [accountCode, accountName, accountType, systemKey] of SYSTEM_COA_DEFAULTS) {
      await tx`
        INSERT INTO public.chart_of_accounts (
          business_id, account_code, name, account_type, system_key, is_system_account, is_active
        )
        VALUES (
          ${businessId}, ${accountCode}, ${accountName}, ${accountType}::public.ledger_account_type,
          ${systemKey}, true, true
        )
        ON CONFLICT DO NOTHING
      `;
    }

    await tx`
      INSERT INTO public.audit_logs (
        business_id, actor_user_id, action, entity_type, entity_id, new_values, metadata, request_id
      )
      VALUES (
        ${businessId},
        ${actorUserId},
        'business.bootstrapped',
        'business',
        ${businessId},
        ${tx.json({ name, slug, founderUserIds: founders.map((f) => f.user.id) })},
        ${tx.json({ source: "integration-test-workspace" })},
        ${crypto.randomUUID()}
      )
    `;
  });

  return businessId;
}

export async function setupStandardTestWorkspaces(sql, apiBaseUrl, prefix) {
  const runId = crypto.randomUUID().slice(0, 8);
  const password = "StrongPassword!123";

  const kenenisa = await registerTestUser(apiBaseUrl, {
    email: `${prefix}-kenenisa-${runId}@local.test`,
    password,
    fullName: "Kenenisa Jaleto",
  });
  const abdurahman = await registerTestUser(apiBaseUrl, {
    email: `${prefix}-abdurahman-${runId}@local.test`,
    password,
    fullName: "Abdurahman Kero",
  });
  const abdisa = await registerTestUser(apiBaseUrl, {
    email: `${prefix}-abdisa-${runId}@local.test`,
    password,
    fullName: "Abdisa",
  });
  const outsider = await registerTestUser(apiBaseUrl, {
    email: `${prefix}-outsider-${runId}@local.test`,
    password,
    fullName: "Outsider User",
  });

  const b1 = await registerTestUser(apiBaseUrl, {
    email: `${prefix}-b1-${runId}@local.test`,
    password,
    fullName: "BizB Founder 1",
  });
  const b2 = await registerTestUser(apiBaseUrl, {
    email: `${prefix}-b2-${runId}@local.test`,
    password,
    fullName: "BizB Founder 2",
  });
  const b3 = await registerTestUser(apiBaseUrl, {
    email: `${prefix}-b3-${runId}@local.test`,
    password,
    fullName: "BizB Founder 3",
  });

  const businessAId = await seedThreeFounderWorkspace(sql, {
    slug: `aka-lozi-${prefix}-a-${runId}`,
    name: `AKA LOZI ${prefix.toUpperCase()} A ${runId}`,
    founders: [kenenisa, abdurahman, abdisa],
    actorUserId: kenenisa.user.id,
  });

  const businessBId = await seedThreeFounderWorkspace(sql, {
    slug: `aka-lozi-${prefix}-b-${runId}`,
    name: `AKA LOZI ${prefix.toUpperCase()} B ${runId}`,
    founders: [b1, b2, b3],
    actorUserId: b1.user.id,
  });

  // Create default active expense category and financial account in Business A via HTTP
  const [operatingExpCoa] = await sql`
    SELECT id FROM public.chart_of_accounts
    WHERE business_id = ${businessAId} AND system_key = 'operating_expenses'
    LIMIT 1
  `;
  const [bankCoa] = await sql`
    SELECT id FROM public.chart_of_accounts
    WHERE business_id = ${businessAId} AND system_key = 'bank_accounts'
    LIMIT 1
  `;

  const catRes = await apiRequest(
    apiBaseUrl,
    `/api/v1/businesses/${businessAId}/expense-categories`,
    {
      method: "POST",
      token: kenenisa.accessToken,
      body: {
        name: `Operations ${runId}`,
        description: "General operating expenses",
        ledgerAccountId: operatingExpCoa.id,
      },
    },
  );
  if (catRes.status !== 201) {
    throw new Error(`Failed to create test category: ${catRes.status} ${catRes.text}`);
  }

  const acctRes = await apiRequest(
    apiBaseUrl,
    `/api/v1/businesses/${businessAId}/financial-accounts`,
    {
      method: "POST",
      token: kenenisa.accessToken,
      body: {
        name: `CBE Main ${runId}`,
        accountType: "bank",
        openingBalance: "10000.00",
        ledgerAccountId: bankCoa.id,
      },
    },
  );
  if (acctRes.status !== 201) {
    throw new Error(`Failed to create test financial account: ${acctRes.status} ${acctRes.text}`);
  }

  return {
    runId,
    businessAId,
    businessBId,
    foundersA: { kenenisa, abdurahman, abdisa },
    outsider,
    foundersB: { b1, b2, b3 },
    categoryA: catRes.json.category,
    financialAccountA: acctRes.json.account,
  };
}
