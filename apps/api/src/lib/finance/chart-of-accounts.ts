import type { ledgerAccountTypeEnum } from "@/db/schema";

type LedgerAccountType = (typeof ledgerAccountTypeEnum.enumValues)[number];

export const SYSTEM_CHART_OF_ACCOUNTS: readonly {
  accountCode: string;
  name: string;
  accountType: LedgerAccountType;
  systemKey: string;
}[] = [
  {
    accountCode: "1000",
    name: "Cash on hand",
    accountType: "asset",
    systemKey: "cash_on_hand",
  },
  {
    accountCode: "1010",
    name: "Bank accounts",
    accountType: "asset",
    systemKey: "bank_accounts",
  },
  {
    accountCode: "1020",
    name: "Mobile money",
    accountType: "asset",
    systemKey: "mobile_money",
  },
  {
    accountCode: "1050",
    name: "Sales cash held by operators",
    accountType: "asset",
    systemKey: "operator_cash_held",
  },
  {
    accountCode: "1090",
    name: "Other financial assets",
    accountType: "asset",
    systemKey: "other_financial_assets",
  },
  {
    accountCode: "1200",
    name: "Inventory",
    accountType: "asset",
    systemKey: "inventory",
  },
  {
    accountCode: "1300",
    name: "Accounts receivable",
    accountType: "asset",
    systemKey: "accounts_receivable",
  },
  {
    accountCode: "1400",
    name: "Founder advances receivable",
    accountType: "asset",
    systemKey: "founder_advances_receivable",
  },
  {
    accountCode: "2000",
    name: "Accounts payable",
    accountType: "liability",
    systemKey: "accounts_payable",
  },
  {
    accountCode: "2050",
    name: "Expense and vendor clearing",
    accountType: "liability",
    systemKey: "expense_clearing",
  },
  {
    accountCode: "2060",
    name: "Goods received not invoiced",
    accountType: "liability",
    systemKey: "goods_received_not_invoiced",
  },
  {
    accountCode: "2100",
    name: "Founder reimbursement payable",
    accountType: "liability",
    systemKey: "founder_reimbursement_payable",
  },
  {
    accountCode: "2200",
    name: "Founder loans payable",
    accountType: "liability",
    systemKey: "founder_loans_payable",
  },
  {
    accountCode: "2300",
    name: "Business loans payable",
    accountType: "liability",
    systemKey: "business_loans_payable",
  },
  {
    accountCode: "2400",
    name: "Founder salaries payable",
    accountType: "liability",
    systemKey: "founder_salary_payable",
  },
  {
    accountCode: "3000",
    name: "Founder capital contributions",
    accountType: "equity",
    systemKey: "founder_capital_contributions",
  },
  {
    accountCode: "3200",
    name: "Founder profit distributions",
    accountType: "equity",
    systemKey: "founder_distributions",
  },
  {
    accountCode: "3300",
    name: "Founder withdrawals",
    accountType: "equity",
    systemKey: "founder_withdrawals",
  },
  {
    accountCode: "3100",
    name: "Retained earnings",
    accountType: "equity",
    systemKey: "retained_earnings",
  },
  {
    accountCode: "4000",
    name: "Sales revenue",
    accountType: "income",
    systemKey: "sales_revenue",
  },
  {
    accountCode: "5000",
    name: "Cost of goods sold",
    accountType: "expense",
    systemKey: "cost_of_goods_sold",
  },
  {
    accountCode: "5100",
    name: "Operating expenses",
    accountType: "expense",
    systemKey: "operating_expenses",
  },
  {
    accountCode: "5200",
    name: "Founder salaries",
    accountType: "expense",
    systemKey: "founder_salary_expense",
  },
  {
    accountCode: "5300",
    name: "Cash over and short",
    accountType: "expense",
    systemKey: "cash_over_short",
  },
];

export function financialAccountSystemKey(
  accountType: "cash" | "bank" | "mobile_wallet" | "other",
): string {
  switch (accountType) {
    case "cash":
      return "cash_on_hand";
    case "bank":
      return "bank_accounts";
    case "mobile_wallet":
      return "mobile_money";
    case "other":
      return "other_financial_assets";
  }
}
