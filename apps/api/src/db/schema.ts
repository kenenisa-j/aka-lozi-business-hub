import {
  pgTable,
  pgEnum,
  uuid,
  text,
  timestamp,
  integer,
  bigint,
  numeric,
  boolean,
  date,
  char,
  jsonb,
  primaryKey,
  unique,
  uniqueIndex,
  index,
  check,
  foreignKey,
  customType,
} from "drizzle-orm/pg-core";
import { sql } from "drizzle-orm";

// --------------------------------------------------
// ENUMS
// --------------------------------------------------

export const businessStatusEnum = pgEnum("business_status", [
  "active",
  "archived",
]);

export const memberRoleEnum = pgEnum("member_role", [
  "partner",
  "manager",
  "accountant",
  "staff",
  "sales_operator",
]);

export const memberStatusEnum = pgEnum("member_status", [
  "invited",
  "active",
  "suspended",
  "removed",
]);

// --------------------------------------------------
// FINANCE ENUMS (Phase 2.1)
// --------------------------------------------------

export const expenseStatusEnum = pgEnum("expense_status", [
  "draft",
  "pending_approval",
  "rejected",
  "approved",
  "posted",
  "voided",
]);

export const expensePaymentMethodEnum = pgEnum("expense_payment_method", [
  "cash",
  "bank_transfer",
  "mobile_money",
  "other",
]);

export const expensePaymentSourceEnum = pgEnum("expense_payment_source", [
  "company_account",
  "personal_funds",
]);

export const expensePaymentStatusEnum = pgEnum("expense_payment_status", [
  "completed",
  "reversed",
]);

export const expensePaymentDerivedStatusEnum = pgEnum(
  "expense_payment_derived_status",
  ["unpaid", "partially_paid", "fully_paid"],
);

export const expenseFundingTreatmentEnum = pgEnum(
  "expense_funding_treatment",
  ["company_funds", "personal_funds", "founder_loan", "capital_contribution"],
);

export const expenseApprovalDecisionEnum = pgEnum(
  "expense_approval_decision",
  ["pending", "approved", "rejected"],
);

export const expenseApprovalRoundStatusEnum = pgEnum(
  "expense_approval_round_status",
  ["pending", "approved", "rejected", "superseded"],
);

export const journalEntryStatusEnum = pgEnum("journal_entry_status", [
  "draft",
  "posted",
  "reversed",
]);

export const ledgerAccountTypeEnum = pgEnum("ledger_account_type", [
  "asset",
  "liability",
  "equity",
  "income",
  "expense",
]);

export const financialAccountTypeEnum = pgEnum("financial_account_type", [
  "cash",
  "bank",
  "mobile_wallet",
  "other",
]);

export const founderFinanceTransactionTypeEnum = pgEnum(
  "founder_finance_transaction_type",
  [
    "capital_contribution",
    "additional_capital_investment",
    "founder_loan",
    "business_loan_received",
    "business_loan_repayment",
    "founder_loan_repayment",
    "founder_advance",
    "founder_advance_repayment",
    "founder_withdrawal",
    "profit_distribution",
    "founder_salary_accrual",
    "founder_salary_payment",
    "reversal",
  ],
);

export const founderFinanceTransactionStatusEnum = pgEnum(
  "founder_finance_transaction_status",
  ["pending_approval", "rejected", "posted", "reversed"],
);

export const founderFinanceApprovalDecisionEnum = pgEnum(
  "founder_finance_approval_decision",
  ["pending", "approved", "rejected"],
);

export const supplierStatusEnum = pgEnum("supplier_status", [
  "active",
  "inactive",
  "archived",
]);

export const supplierAddressTypeEnum = pgEnum("supplier_address_type", [
  "registered",
  "billing",
  "delivery",
]);

export const procurementCategoryEnum = pgEnum("procurement_category", [
  "peanuts",
  "packaging_materials",
  "jars_and_lids",
  "labels",
  "other_raw_materials",
  "production_equipment",
  "maintenance_materials",
  "other_business_supplies",
]);

export const purchaseOrderStatusEnum = pgEnum("purchase_order_status", [
  "pending_approval",
  "approved",
  "rejected",
  "partially_received",
  "received",
  "cancelled",
]);

export const procurementApprovalDecisionEnum = pgEnum(
  "procurement_approval_decision",
  ["pending", "approved", "rejected"],
);

export const purchaseOrderCancellationStatusEnum = pgEnum(
  "purchase_order_cancellation_status",
  ["pending_approval", "approved", "rejected"],
);

export const supplierInvoiceStatusEnum = pgEnum("supplier_invoice_status", [
  "open",
  "partially_paid",
  "paid",
]);

export const supplierPaymentStatusEnum = pgEnum("supplier_payment_status", [
  "completed",
  "reversed",
]);

// --------------------------------------------------
// USER PROFILES
// ID is the corresponding Supabase Auth user UUID.
// --------------------------------------------------

export const profiles = pgTable("profiles", {
  id: uuid("id").primaryKey(),

  fullName: text("full_name").notNull(),
  phone: text("phone"),
  avatarUrl: text("avatar_url"),

  createdAt: timestamp("created_at", {
    withTimezone: true,
  })
    .defaultNow()
    .notNull(),

  updatedAt: timestamp("updated_at", {
    withTimezone: true,
  })
    .defaultNow()
    .notNull(),
});

// --------------------------------------------------
// BUSINESSES
// --------------------------------------------------

export const businesses = pgTable(
  "businesses",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    name: text("name").notNull(),
    slug: text("slug").notNull(),

    status: businessStatusEnum("status").default("active").notNull(),

    createdBy: uuid("created_by").notNull(),

    createdAt: timestamp("created_at", {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),

    updatedAt: timestamp("updated_at", {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("businesses_slug_idx").on(table.slug),
    index("businesses_status_idx").on(table.status),
  ],
);

// --------------------------------------------------
// BUSINESS SETTINGS
// --------------------------------------------------

export const businessSettings = pgTable("business_settings", {
  businessId: uuid("business_id")
    .primaryKey()
    .references(() => businesses.id, { onDelete: "cascade" }),

  currency: char("currency", { length: 3 }).default("ETB").notNull(),

  country: text("country").default("Ethiopia").notNull(),

  timezone: text("timezone").default("Africa/Addis_Ababa").notNull(),

  createdAt: timestamp("created_at", {
    withTimezone: true,
  })
    .defaultNow()
    .notNull(),

  updatedAt: timestamp("updated_at", {
    withTimezone: true,
  })
    .defaultNow()
    .notNull(),
});

// --------------------------------------------------
// BUSINESS MEMBERS
// Ownership is represented as exact integer shares
// (e.g. 1 share each for 3 founders = exact 1/3 each),
// separate from operational permissions.
// --------------------------------------------------

export const businessMembers = pgTable(
  "business_members",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "cascade" })
      .notNull(),

    userId: uuid("user_id").notNull(),

    role: memberRoleEnum("role").default("staff").notNull(),

    ownershipShares: integer("ownership_shares").default(0).notNull(),

    status: memberStatusEnum("status").default("invited").notNull(),

    invitedBy: uuid("invited_by"),

    joinedAt: timestamp("joined_at", {
      withTimezone: true,
    }),

    createdAt: timestamp("created_at", {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),

    updatedAt: timestamp("updated_at", {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("business_members_business_user_idx").on(
      table.businessId,
      table.userId,
    ),

    index("business_members_user_idx").on(table.userId),

    index("business_members_business_status_idx").on(
      table.businessId,
      table.status,
    ),

    check(
      "business_members_ownership_shares_check",
      sql`${table.ownershipShares} >= 0`,
    ),
  ],
);

// --------------------------------------------------
// ROLE PERMISSIONS
// One permission per role, unique by role + key.
// --------------------------------------------------

export const rolePermissions = pgTable(
  "role_permissions",
  {
    role: memberRoleEnum("role").notNull(),
    permissionKey: text("permission_key").notNull(),
  },
  (table) => [
    primaryKey({
      columns: [table.role, table.permissionKey],
    }),
  ],
);

// --------------------------------------------------
// AUDIT LOGS (APPEND-ONLY)
// Actor identity must always come from authenticated
// backend context, never from client-supplied IDs.
// --------------------------------------------------

export const auditLogs = pgTable(
  "audit_logs",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),

    actorUserId: uuid("actor_user_id"),

    action: text("action").notNull(),
    entityType: text("entity_type").notNull(),
    entityId: uuid("entity_id").notNull(),

    oldValues: jsonb("old_values"),
    newValues: jsonb("new_values"),
    metadata: jsonb("metadata"),
    requestId: text("request_id"),

    createdAt: timestamp("created_at", {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("audit_logs_business_created_idx").on(
      table.businessId,
      table.createdAt,
    ),
    index("audit_logs_entity_idx").on(table.entityType, table.entityId),
    index("audit_logs_actor_idx").on(table.actorUserId),
  ],
);

// --------------------------------------------------
// CHART OF ACCOUNTS
// --------------------------------------------------

export const chartOfAccounts = pgTable(
  "chart_of_accounts",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),

    accountCode: text("account_code").notNull(),
    name: text("name").notNull(),
    accountType: ledgerAccountTypeEnum("account_type").notNull(),
    parentAccountId: uuid("parent_account_id"),
    systemKey: text("system_key"),
    isSystemAccount: boolean("is_system_account").default(false).notNull(),
    isActive: boolean("is_active").default(true).notNull(),

    createdAt: timestamp("created_at", {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),

    updatedAt: timestamp("updated_at", {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("chart_of_accounts_business_code_idx").on(
      table.businessId,
      table.accountCode,
    ),
    uniqueIndex("chart_of_accounts_id_business_idx").on(
      table.id,
      table.businessId,
    ),
    uniqueIndex("chart_of_accounts_business_system_key_idx")
      .on(table.businessId, table.systemKey)
      .where(sql`${table.systemKey} IS NOT NULL`),
    index("chart_of_accounts_business_type_active_idx").on(
      table.businessId,
      table.accountType,
      table.isActive,
    ),
    foreignKey({
      columns: [table.parentAccountId, table.businessId],
      foreignColumns: [table.id, table.businessId],
      name: "chart_of_accounts_parent_business_fk",
    }).onDelete("restrict"),
    check(
      "chart_of_accounts_code_nonempty_check",
      sql`length(btrim(${table.accountCode})) > 0`,
    ),
    check(
      "chart_of_accounts_name_nonempty_check",
      sql`length(btrim(${table.name})) > 0`,
    ),
    check(
      "chart_of_accounts_system_key_check",
      sql`(${table.isSystemAccount} AND ${table.systemKey} IS NOT NULL) OR (NOT ${table.isSystemAccount} AND ${table.systemKey} IS NULL)`,
    ),
    check(
      "chart_of_accounts_parent_not_self_check",
      sql`${table.parentAccountId} IS NULL OR ${table.parentAccountId} <> ${table.id}`,
    ),
  ],
);

// --------------------------------------------------
// FINANCIAL ACCOUNTS (Phase 2.2)
// --------------------------------------------------

export const financialAccounts = pgTable(
  "financial_accounts",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),

    name: text("name").notNull(),

    accountType: financialAccountTypeEnum("account_type").notNull(),

    currency: char("currency", { length: 3 }).default("ETB").notNull(),

    ledgerAccountId: uuid("ledger_account_id"),

    openingBalance: numeric("opening_balance", { precision: 18, scale: 2 })
      .default("0.00")
      .notNull(),

    isActive: boolean("is_active").default(true).notNull(),

    createdAt: timestamp("created_at", {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),

    updatedAt: timestamp("updated_at", {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("financial_accounts_business_name_idx").on(
      table.businessId,
      table.name,
    ),
    uniqueIndex("financial_accounts_id_business_idx").on(
      table.id,
      table.businessId,
    ),
    index("financial_accounts_business_active_idx").on(
      table.businessId,
      table.isActive,
    ),
    foreignKey({
      columns: [table.ledgerAccountId, table.businessId],
      foreignColumns: [chartOfAccounts.id, chartOfAccounts.businessId],
      name: "financial_accounts_ledger_account_business_fk",
    }).onDelete("restrict"),
    check(
      "financial_accounts_opening_balance_check",
      sql`${table.openingBalance} >= 0`,
    ),
  ],
);

// --------------------------------------------------
// EXPENSE CATEGORIES (Phase 2.2)
// --------------------------------------------------

export const expenseCategories = pgTable(
  "expense_categories",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),

    name: text("name").notNull(),
    description: text("description"),

    ledgerAccountId: uuid("ledger_account_id"),

    isActive: boolean("is_active").default(true).notNull(),

    createdAt: timestamp("created_at", {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),

    updatedAt: timestamp("updated_at", {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("expense_categories_business_name_idx").on(
      table.businessId,
      table.name,
    ),
    uniqueIndex("expense_categories_id_business_idx").on(
      table.id,
      table.businessId,
    ),
    foreignKey({
      columns: [table.ledgerAccountId, table.businessId],
      foreignColumns: [chartOfAccounts.id, chartOfAccounts.businessId],
      name: "expense_categories_ledger_account_business_fk",
    }).onDelete("restrict"),
    index("expense_categories_business_active_idx").on(
      table.businessId,
      table.isActive,
    ),
  ],
);

// --------------------------------------------------
// EXPENSES (Phase 2.2)
// Creator identity must come from authenticated server context.
// --------------------------------------------------

export const expenses = pgTable(
  "expenses",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),

    referenceNumber: text("reference_number").notNull(),
    description: text("description").notNull(),

    categoryId: uuid("category_id").notNull(),

    amount: numeric("amount", { precision: 18, scale: 2 }).notNull(),
    currency: char("currency", { length: 3 }).default("ETB").notNull(),

    expenseDate: date("expense_date", { mode: "string" }).notNull(),

    createdByUserId: uuid("created_by_user_id").notNull(),

    status: expenseStatusEnum("status").default("draft").notNull(),

    paymentStatus: expensePaymentDerivedStatusEnum("payment_status")
      .default("unpaid")
      .notNull(),

    fundingTreatment: expenseFundingTreatmentEnum("funding_treatment"),

    revisionNumber: integer("revision_number").default(1).notNull(),

    createdAt: timestamp("created_at", {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),

    updatedAt: timestamp("updated_at", {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("expenses_business_reference_idx").on(
      table.businessId,
      table.referenceNumber,
    ),
    uniqueIndex("expenses_id_business_idx").on(table.id, table.businessId),
    index("expenses_business_status_idx").on(table.businessId, table.status),
    index("expenses_business_date_idx").on(table.businessId, table.expenseDate),
    index("expenses_created_by_idx").on(table.createdByUserId),
    foreignKey({
      columns: [table.categoryId, table.businessId],
      foreignColumns: [expenseCategories.id, expenseCategories.businessId],
      name: "expenses_category_business_fk",
    }).onDelete("restrict"),
    check("expenses_amount_positive_check", sql`${table.amount} > 0`),
    check("expenses_revision_positive_check", sql`${table.revisionNumber} >= 1`),
  ],
);

// --------------------------------------------------
// EXPENSE PAYMENTS (Phase 2.4)
// A payment is immutable once recorded. Corrections must
// use separate reversal records rather than updating this row.
// --------------------------------------------------

export const expensePayments = pgTable(
  "expense_payments",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    expenseId: uuid("expense_id").notNull(),
    financialAccountId: uuid("financial_account_id"),

    paymentSource: expensePaymentSourceEnum("payment_source").notNull(),
    paymentMethod: expensePaymentMethodEnum("payment_method").notNull(),
    amount: numeric("amount", { precision: 18, scale: 2 }).notNull(),
    currency: char("currency", { length: 3 }).default("ETB").notNull(),

    paidByUserId: uuid("paid_by_user_id").notNull(),
    externalReference: text("external_reference"),
    paymentDate: date("payment_date", { mode: "string" }).notNull(),
    notes: text("notes"),
    status: expensePaymentStatusEnum("status")
      .default("completed")
      .notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    requestHash: text("request_hash"),

    createdAt: timestamp("created_at", {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),
    createdByUserId: uuid("created_by_user_id").notNull(),
  },
  (table) => [
    uniqueIndex("expense_payments_business_idempotency_idx").on(
      table.businessId,
      table.idempotencyKey,
    ),
    uniqueIndex("expense_payments_id_business_idx").on(
      table.id,
      table.businessId,
    ),
    index("expense_payments_expense_idx").on(
      table.businessId,
      table.expenseId,
      table.createdAt,
    ),
    index("expense_payments_account_idx").on(
      table.businessId,
      table.financialAccountId,
      table.createdAt,
    ),
    index("expense_payments_paid_by_idx").on(
      table.businessId,
      table.paidByUserId,
    ),
    foreignKey({
      columns: [table.expenseId, table.businessId],
      foreignColumns: [expenses.id, expenses.businessId],
      name: "expense_payments_expense_business_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.financialAccountId, table.businessId],
      foreignColumns: [
        financialAccounts.id,
        financialAccounts.businessId,
      ],
      name: "expense_payments_account_business_fk",
    }).onDelete("restrict"),
    check("expense_payments_amount_positive_check", sql`${table.amount} > 0`),
    check(
      "expense_payments_currency_etb_check",
      sql`${table.currency} = 'ETB'`,
    ),
    check(
      "expense_payments_source_account_check",
      sql`(${table.paymentSource} = 'company_account' AND ${table.financialAccountId} IS NOT NULL) OR (${table.paymentSource} = 'personal_funds' AND ${table.financialAccountId} IS NULL)`,
    ),
  ],
);

export const expensePaymentReversals = pgTable(
  "expense_payment_reversals",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    paymentId: uuid("payment_id").notNull(),
    expenseId: uuid("expense_id").notNull(),
    amount: numeric("amount", { precision: 18, scale: 2 }).notNull(),
    reason: text("reason").notNull(),
    idempotencyKey: text("idempotency_key"),
    requestHash: text("request_hash"),
    reversedByUserId: uuid("reversed_by_user_id").notNull(),
    reversedAt: timestamp("reversed_at", {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("expense_payment_reversals_id_business_idx").on(
      table.id,
      table.businessId,
    ),
    index("expense_payment_reversals_payment_idx").on(
      table.businessId,
      table.paymentId,
    ),
    uniqueIndex("expense_payment_reversals_business_idempotency_idx").on(
      table.businessId,
      table.idempotencyKey,
    ),
    foreignKey({
      columns: [table.paymentId, table.businessId],
      foreignColumns: [expensePayments.id, expensePayments.businessId],
      name: "expense_payment_reversals_payment_business_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.expenseId, table.businessId],
      foreignColumns: [expenses.id, expenses.businessId],
      name: "expense_payment_reversals_expense_business_fk",
    }).onDelete("restrict"),
    check(
      "expense_payment_reversals_amount_positive_check",
      sql`${table.amount} > 0`,
    ),
  ],
);

export const founderReimbursementPayments = pgTable(
  "founder_reimbursement_payments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    expenseId: uuid("expense_id").notNull(),
    founderUserId: uuid("founder_user_id").notNull(),
    financialAccountId: uuid("financial_account_id").notNull(),
    paymentMethod: expensePaymentMethodEnum("payment_method").notNull(),
    amount: numeric("amount", { precision: 18, scale: 2 }).notNull(),
    paymentDate: date("payment_date", { mode: "string" }).notNull(),
    externalReference: text("external_reference"),
    notes: text("notes"),
    idempotencyKey: text("idempotency_key").notNull(),
    requestHash: text("request_hash").notNull(),
    paidByUserId: uuid("paid_by_user_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("founder_reimbursement_payments_business_idempotency_idx").on(
      table.businessId,
      table.idempotencyKey,
    ),
    uniqueIndex("founder_reimbursement_payments_id_business_idx").on(
      table.id,
      table.businessId,
    ),
    index("founder_reimbursement_payments_expense_founder_idx").on(
      table.businessId,
      table.expenseId,
      table.founderUserId,
      table.createdAt,
    ),
    foreignKey({
      columns: [table.expenseId, table.businessId],
      foreignColumns: [expenses.id, expenses.businessId],
      name: "founder_reimbursement_payments_expense_business_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.businessId, table.founderUserId],
      foreignColumns: [businessMembers.businessId, businessMembers.userId],
      name: "founder_reimbursement_payments_founder_business_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.financialAccountId, table.businessId],
      foreignColumns: [financialAccounts.id, financialAccounts.businessId],
      name: "founder_reimbursement_payments_account_business_fk",
    }).onDelete("restrict"),
    check(
      "founder_reimbursement_payments_amount_positive_check",
      sql`${table.amount} > 0`,
    ),
    check(
      "founder_reimbursement_payments_idempotency_check",
      sql`length(${table.idempotencyKey}) BETWEEN 1 AND 200 AND ${table.requestHash} ~ '^[0-9a-f]{64}$'`,
    ),
  ],
);

export const founderReimbursementPaymentReversals = pgTable(
  "founder_reimbursement_payment_reversals",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    reimbursementPaymentId: uuid("reimbursement_payment_id").notNull(),
    expenseId: uuid("expense_id").notNull(),
    founderUserId: uuid("founder_user_id").notNull(),
    amount: numeric("amount", { precision: 18, scale: 2 }).notNull(),
    reason: text("reason").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    requestHash: text("request_hash").notNull(),
    reversedByUserId: uuid("reversed_by_user_id").notNull(),
    reversedAt: timestamp("reversed_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex(
      "founder_reimbursement_payment_reversals_business_idempotency_idx",
    ).on(table.businessId, table.idempotencyKey),
    index("founder_reimbursement_payment_reversals_payment_idx").on(
      table.businessId,
      table.reimbursementPaymentId,
    ),
    foreignKey({
      columns: [table.reimbursementPaymentId, table.businessId],
      foreignColumns: [
        founderReimbursementPayments.id,
        founderReimbursementPayments.businessId,
      ],
      name: "founder_reimbursement_payment_reversals_payment_business_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.expenseId, table.businessId],
      foreignColumns: [expenses.id, expenses.businessId],
      name: "founder_reimbursement_payment_reversals_expense_business_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.businessId, table.founderUserId],
      foreignColumns: [businessMembers.businessId, businessMembers.userId],
      name: "founder_reimbursement_payment_reversals_founder_business_fk",
    }).onDelete("restrict"),
    check(
      "founder_reimbursement_payment_reversals_amount_positive_check",
      sql`${table.amount} > 0`,
    ),
    check(
      "founder_reimbursement_payment_reversals_reason_nonempty_check",
      sql`length(btrim(${table.reason})) > 0`,
    ),
    check(
      "founder_reimbursement_payment_reversals_idempotency_check",
      sql`length(${table.idempotencyKey}) BETWEEN 1 AND 200 AND ${table.requestHash} ~ '^[0-9a-f]{64}$'`,
    ),
  ],
);

// --------------------------------------------------
// EXPENSE APPROVAL ROUNDS (Phase 2.3)
// Each round is an immutable approval cycle for one
// expense revision; decisions are retained historically.
// --------------------------------------------------

export const expenseApprovalRounds = pgTable(
  "expense_approval_rounds",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),

    expenseId: uuid("expense_id").notNull(),
    revisionNumber: integer("revision_number").notNull(),
    fundingTreatment: expenseFundingTreatmentEnum("funding_treatment"),
    status: expenseApprovalRoundStatusEnum("status")
      .default("pending")
      .notNull(),

    submittedByUserId: uuid("submitted_by_user_id").notNull(),
    idempotencyKey: text("idempotency_key"),
    submittedAt: timestamp("submitted_at", {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),
    completedAt: timestamp("completed_at", { withTimezone: true }),

    createdAt: timestamp("created_at", {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("expense_approval_rounds_id_business_expense_revision_idx").on(
      table.id,
      table.businessId,
      table.expenseId,
      table.revisionNumber,
    ),
    uniqueIndex("expense_approval_rounds_expense_revision_idx").on(
      table.businessId,
      table.expenseId,
      table.revisionNumber,
    ),
    uniqueIndex("expense_approval_rounds_idempotency_idx").on(
      table.businessId,
      table.submittedByUserId,
      table.idempotencyKey,
    ),
    index("expense_approval_rounds_expense_idx").on(
      table.businessId,
      table.expenseId,
      table.submittedAt,
    ),
    index("expense_approval_rounds_status_idx").on(
      table.businessId,
      table.status,
    ),
    foreignKey({
      columns: [table.expenseId, table.businessId],
      foreignColumns: [expenses.id, expenses.businessId],
      name: "expense_approval_rounds_expense_business_fk",
    }).onDelete("restrict"),
    check(
      "expense_approval_rounds_revision_positive_check",
      sql`${table.revisionNumber} >= 1`,
    ),
  ],
);

export const expenseAllocations = pgTable(
  "expense_allocations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    approvalRoundId: uuid("approval_round_id").notNull(),
    expenseId: uuid("expense_id").notNull(),
    expenseRevisionNumber: integer("expense_revision_number").notNull(),
    founderUserId: uuid("founder_user_id").notNull(),
    founderNameSnapshot: text("founder_name_snapshot"),
    allocationOrder: integer("allocation_order").notNull(),
    allocationAmount: numeric("allocation_amount", {
      precision: 18,
      scale: 2,
    }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("expense_allocations_round_founder_idx").on(
      table.approvalRoundId,
      table.founderUserId,
    ),
    uniqueIndex("expense_allocations_round_order_idx").on(
      table.approvalRoundId,
      table.allocationOrder,
    ),
    uniqueIndex("expense_allocations_id_business_idx").on(
      table.id,
      table.businessId,
    ),
    index("expense_allocations_expense_revision_idx").on(
      table.businessId,
      table.expenseId,
      table.expenseRevisionNumber,
    ),
    foreignKey({
      columns: [
        table.approvalRoundId,
        table.businessId,
        table.expenseId,
        table.expenseRevisionNumber,
      ],
      foreignColumns: [
        expenseApprovalRounds.id,
        expenseApprovalRounds.businessId,
        expenseApprovalRounds.expenseId,
        expenseApprovalRounds.revisionNumber,
      ],
      name: "expense_allocations_approval_revision_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.businessId, table.founderUserId],
      foreignColumns: [businessMembers.businessId, businessMembers.userId],
      name: "expense_allocations_founder_business_fk",
    }).onDelete("restrict"),
    check(
      "expense_allocations_order_positive_check",
      sql`${table.allocationOrder} > 0`,
    ),
    check(
      "expense_allocations_amount_nonnegative_check",
      sql`${table.allocationAmount} >= 0`,
    ),
  ],
);

// --------------------------------------------------
// EXPENSE APPROVALS (Phase 2.3)
// One immutable founder decision per approval round.
// --------------------------------------------------

export const expenseApprovals = pgTable(
  "expense_approvals",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),

    approvalRoundId: uuid("approval_round_id").notNull(),
    expenseId: uuid("expense_id").notNull(),
    expenseRevisionNumber: integer("expense_revision_number").notNull(),
    founderUserId: uuid("founder_user_id").notNull(),

    decision: expenseApprovalDecisionEnum("decision")
      .default("pending")
      .notNull(),
    comment: text("comment"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),

    createdAt: timestamp("created_at", {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("expense_approvals_round_founder_idx").on(
      table.approvalRoundId,
      table.founderUserId,
    ),
    uniqueIndex("expense_approvals_id_business_idx").on(
      table.id,
      table.businessId,
    ),
    index("expense_approvals_founder_decision_idx").on(
      table.businessId,
      table.founderUserId,
      table.decision,
    ),
    foreignKey({
      columns: [
        table.approvalRoundId,
        table.businessId,
        table.expenseId,
        table.expenseRevisionNumber,
      ],
      foreignColumns: [
        expenseApprovalRounds.id,
        expenseApprovalRounds.businessId,
        expenseApprovalRounds.expenseId,
        expenseApprovalRounds.revisionNumber,
      ],
      name: "expense_approvals_round_business_expense_revision_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.expenseId, table.businessId],
      foreignColumns: [expenses.id, expenses.businessId],
      name: "expense_approvals_expense_business_fk",
    }).onDelete("restrict"),
    check(
      "expense_approvals_decision_timestamp_check",
      sql`(${table.decision} = 'pending' AND ${table.decidedAt} IS NULL) OR (${table.decision} IN ('approved', 'rejected') AND ${table.decidedAt} IS NOT NULL)`,
    ),
  ],
);

// --------------------------------------------------
// EXPENSE ITEMS (Phase 2.2)
// Exact decimal-safe line items scoped to business and expense.
// --------------------------------------------------

export const expenseItems = pgTable(
  "expense_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),

    expenseId: uuid("expense_id").notNull(),

    description: text("description").notNull(),

    quantity: numeric("quantity", { precision: 14, scale: 3 }).notNull(),
    unitCost: numeric("unit_cost", { precision: 18, scale: 2 }).notNull(),
    totalCost: numeric("total_cost", { precision: 18, scale: 2 }).notNull(),

    createdAt: timestamp("created_at", {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),

    updatedAt: timestamp("updated_at", {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    index("expense_items_expense_idx").on(table.expenseId),
    index("expense_items_business_idx").on(table.businessId),
    foreignKey({
      columns: [table.expenseId, table.businessId],
      foreignColumns: [expenses.id, expenses.businessId],
      name: "expense_items_expense_business_fk",
    }).onDelete("restrict"),
    check("expense_items_quantity_positive_check", sql`${table.quantity} > 0`),
    check(
      "expense_items_unit_cost_non_negative_check",
      sql`${table.unitCost} >= 0`,
    ),
    check(
      "expense_items_total_cost_non_negative_check",
      sql`${table.totalCost} >= 0`,
    ),
    check(
      "expense_items_total_matches_check",
      sql`${table.totalCost} = ROUND(${table.quantity} * ${table.unitCost}, 2)`,
    ),
  ],
);

// --------------------------------------------------
// GENERAL LEDGER
// --------------------------------------------------

export const journalEntries = pgTable(
  "journal_entries",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),

    entryDate: date("entry_date", { mode: "string" }).notNull(),
    description: text("description").notNull(),
    currency: char("currency", { length: 3 }).default("ETB").notNull(),
    status: journalEntryStatusEnum("status").default("draft").notNull(),
    sourceType: text("source_type").default("manual").notNull(),
    sourceId: uuid("source_id"),
    idempotencyKey: text("idempotency_key").notNull(),
    requestHash: text("request_hash").notNull(),
    createdByUserId: uuid("created_by_user_id").notNull(),
    postedByUserId: uuid("posted_by_user_id"),
    postedAt: timestamp("posted_at", { withTimezone: true }),

    createdAt: timestamp("created_at", {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("journal_entries_id_business_idx").on(
      table.id,
      table.businessId,
    ),
    uniqueIndex("journal_entries_business_idempotency_idx").on(
      table.businessId,
      table.idempotencyKey,
    ),
    uniqueIndex("journal_entries_business_source_idx")
      .on(table.businessId, table.sourceType, table.sourceId)
      .where(sql`${table.sourceId} IS NOT NULL`),
    index("journal_entries_business_date_idx").on(
      table.businessId,
      table.entryDate,
      table.createdAt,
    ),
    check("journal_entries_currency_etb_check", sql`${table.currency} = 'ETB'`),
    check(
      "journal_entries_description_nonempty_check",
      sql`length(btrim(${table.description})) > 0`,
    ),
    check(
      "journal_entries_source_pair_check",
      sql`(${table.sourceType} = 'manual' AND ${table.sourceId} IS NULL) OR (${table.sourceType} <> 'manual' AND ${table.sourceId} IS NOT NULL)`,
    ),
    check(
      "journal_entries_idempotency_check",
      sql`length(${table.idempotencyKey}) BETWEEN 1 AND 200 AND ${table.requestHash} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      "journal_entries_posted_state_check",
      sql`(${table.status} = 'draft' AND ${table.postedAt} IS NULL AND ${table.postedByUserId} IS NULL) OR (${table.status} = 'posted' AND ${table.postedAt} IS NOT NULL AND ${table.postedByUserId} IS NOT NULL)`,
    ),
  ],
);

export const journalEntryLines = pgTable(
  "journal_entry_lines",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),

    journalEntryId: uuid("journal_entry_id").notNull(),
    lineNumber: integer("line_number").notNull(),
    accountId: uuid("account_id").notNull(),
    description: text("description"),
    debitAmount: numeric("debit_amount", {
      precision: 18,
      scale: 2,
    }).default("0.00").notNull(),
    creditAmount: numeric("credit_amount", {
      precision: 18,
      scale: 2,
    }).default("0.00").notNull(),
    founderUserId: uuid("founder_user_id"),
    financialAccountId: uuid("financial_account_id"),
    expenseCategoryId: uuid("expense_category_id"),
    sourceExpenseId: uuid("source_expense_id"),

    createdAt: timestamp("created_at", {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("journal_entry_lines_entry_number_idx").on(
      table.journalEntryId,
      table.lineNumber,
    ),
    index("journal_entry_lines_business_entry_idx").on(
      table.businessId,
      table.journalEntryId,
    ),
    index("journal_entry_lines_business_account_idx").on(
      table.businessId,
      table.accountId,
    ),
    index("journal_entry_lines_business_founder_idx").on(
      table.businessId,
      table.founderUserId,
    ),
    index("journal_entry_lines_business_expense_idx").on(
      table.businessId,
      table.sourceExpenseId,
    ),
    foreignKey({
      columns: [table.journalEntryId, table.businessId],
      foreignColumns: [journalEntries.id, journalEntries.businessId],
      name: "journal_entry_lines_entry_business_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.accountId, table.businessId],
      foreignColumns: [chartOfAccounts.id, chartOfAccounts.businessId],
      name: "journal_entry_lines_account_business_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.businessId, table.founderUserId],
      foreignColumns: [businessMembers.businessId, businessMembers.userId],
      name: "journal_entry_lines_founder_business_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.financialAccountId, table.businessId],
      foreignColumns: [financialAccounts.id, financialAccounts.businessId],
      name: "journal_entry_lines_financial_account_business_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.expenseCategoryId, table.businessId],
      foreignColumns: [expenseCategories.id, expenseCategories.businessId],
      name: "journal_entry_lines_expense_category_business_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.sourceExpenseId, table.businessId],
      foreignColumns: [expenses.id, expenses.businessId],
      name: "journal_entry_lines_source_expense_business_fk",
    }).onDelete("restrict"),
    check("journal_entry_lines_number_positive_check", sql`${table.lineNumber} > 0`),
    check(
      "journal_entry_lines_debit_credit_check",
      sql`${table.debitAmount} >= 0 AND ${table.creditAmount} >= 0 AND ((${table.debitAmount} > 0 AND ${table.creditAmount} = 0) OR (${table.creditAmount} > 0 AND ${table.debitAmount} = 0))`,
    ),
  ],
);

export const journalEntryReversals = pgTable(
  "journal_entry_reversals",
  {
    id: uuid("id").defaultRandom().primaryKey(),

    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),

    originalEntryId: uuid("original_entry_id").notNull(),
    reversalEntryId: uuid("reversal_entry_id").notNull(),
    reason: text("reason").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    requestHash: text("request_hash").notNull(),
    reversedByUserId: uuid("reversed_by_user_id").notNull(),
    reversedAt: timestamp("reversed_at", {
      withTimezone: true,
    })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("journal_entry_reversals_original_business_idx").on(
      table.originalEntryId,
      table.businessId,
    ),
    uniqueIndex("journal_entry_reversals_reversal_business_idx").on(
      table.reversalEntryId,
      table.businessId,
    ),
    uniqueIndex("journal_entry_reversals_business_idempotency_idx").on(
      table.businessId,
      table.idempotencyKey,
    ),
    index("journal_entry_reversals_business_date_idx").on(
      table.businessId,
      table.reversedAt,
    ),
    foreignKey({
      columns: [table.originalEntryId, table.businessId],
      foreignColumns: [journalEntries.id, journalEntries.businessId],
      name: "journal_entry_reversals_original_business_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.reversalEntryId, table.businessId],
      foreignColumns: [journalEntries.id, journalEntries.businessId],
      name: "journal_entry_reversals_reversal_business_fk",
    }).onDelete("restrict"),
    check(
      "journal_entry_reversals_reason_nonempty_check",
      sql`length(btrim(${table.reason})) > 0`,
    ),
    check(
      "journal_entry_reversals_idempotency_check",
      sql`length(${table.idempotencyKey}) BETWEEN 1 AND 200 AND ${table.requestHash} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      "journal_entry_reversals_distinct_entries_check",
      sql`${table.originalEntryId} <> ${table.reversalEntryId}`,
    ),
  ],
);

export const founderFinanceTransactions = pgTable(
  "founder_finance_transactions",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    founderUserId: uuid("founder_user_id"),
    relatedTransactionId: uuid("related_transaction_id"),
    financialAccountId: uuid("financial_account_id"),
    transactionType: founderFinanceTransactionTypeEnum("transaction_type")
      .notNull(),
    status: founderFinanceTransactionStatusEnum("status")
      .default("pending_approval")
      .notNull(),
    amount: numeric("amount", { precision: 18, scale: 2 }).notNull(),
    currency: char("currency", { length: 3 }).default("ETB").notNull(),
    transactionDate: date("transaction_date", { mode: "string" }).notNull(),
    description: text("description").notNull(),
    counterparty: text("counterparty"),
    paymentMethod: expensePaymentMethodEnum("payment_method"),
    externalReference: text("external_reference"),
    notes: text("notes"),
    idempotencyKey: text("idempotency_key").notNull(),
    requestHash: text("request_hash").notNull(),
    createdByUserId: uuid("created_by_user_id").notNull(),
    resultJournalEntryId: uuid("result_journal_entry_id"),
    postedByUserId: uuid("posted_by_user_id"),
    postedAt: timestamp("posted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("founder_finance_transactions_id_business_idx").on(
      table.id,
      table.businessId,
    ),
    uniqueIndex("founder_finance_transactions_business_idempotency_idx").on(
      table.businessId,
      table.idempotencyKey,
    ),
    uniqueIndex("founder_finance_transactions_active_reversal_idx")
      .on(table.businessId, table.relatedTransactionId)
      .where(
        sql`${table.transactionType} = 'reversal' AND ${table.status} IN ('pending_approval', 'posted')`,
      ),
    index("founder_finance_transactions_business_status_date_idx").on(
      table.businessId,
      table.status,
      table.transactionDate,
    ),
    index("founder_finance_transactions_business_founder_date_idx").on(
      table.businessId,
      table.founderUserId,
      table.transactionDate,
    ),
    foreignKey({
      columns: [table.businessId, table.founderUserId],
      foreignColumns: [businessMembers.businessId, businessMembers.userId],
      name: "founder_finance_transactions_founder_business_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.relatedTransactionId, table.businessId],
      foreignColumns: [table.id, table.businessId],
      name: "founder_finance_transactions_related_business_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.financialAccountId, table.businessId],
      foreignColumns: [financialAccounts.id, financialAccounts.businessId],
      name: "founder_finance_transactions_account_business_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.resultJournalEntryId, table.businessId],
      foreignColumns: [journalEntries.id, journalEntries.businessId],
      name: "founder_finance_transactions_journal_business_fk",
    }).onDelete("restrict"),
    check(
      "founder_finance_transactions_amount_positive_check",
      sql`${table.amount} > 0`,
    ),
    check(
      "founder_finance_transactions_currency_etb_check",
      sql`${table.currency} = 'ETB'`,
    ),
    check(
      "founder_finance_transactions_description_nonempty_check",
      sql`length(btrim(${table.description})) > 0`,
    ),
    check(
      "founder_finance_transactions_idempotency_check",
      sql`length(${table.idempotencyKey}) BETWEEN 1 AND 200 AND ${table.requestHash} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      "founder_finance_transactions_founder_required_check",
      sql`${table.transactionType} IN ('business_loan_received', 'business_loan_repayment', 'reversal') OR ${table.founderUserId} IS NOT NULL`,
    ),
    check(
      "founder_finance_transactions_related_required_check",
      sql`(${table.transactionType} IN ('business_loan_repayment', 'founder_loan_repayment', 'founder_advance_repayment', 'founder_salary_payment', 'reversal') AND ${table.relatedTransactionId} IS NOT NULL) OR (${table.transactionType} NOT IN ('business_loan_repayment', 'founder_loan_repayment', 'founder_advance_repayment', 'founder_salary_payment', 'reversal') AND ${table.relatedTransactionId} IS NULL)`,
    ),
    check(
      "founder_finance_transactions_account_required_check",
      sql`(${table.transactionType} IN ('founder_salary_accrual', 'reversal') AND ${table.financialAccountId} IS NULL AND ${table.paymentMethod} IS NULL) OR (${table.transactionType} NOT IN ('founder_salary_accrual', 'reversal') AND ${table.financialAccountId} IS NOT NULL AND ${table.paymentMethod} IS NOT NULL)`,
    ),
    check(
      "founder_finance_transactions_posted_state_check",
      sql`(${table.status} = 'pending_approval' AND ${table.resultJournalEntryId} IS NULL AND ${table.postedAt} IS NULL AND ${table.postedByUserId} IS NULL) OR (${table.status} = 'rejected' AND ${table.resultJournalEntryId} IS NULL AND ${table.postedAt} IS NULL AND ${table.postedByUserId} IS NULL) OR (${table.status} IN ('posted', 'reversed') AND ${table.resultJournalEntryId} IS NOT NULL AND ${table.postedAt} IS NOT NULL AND ${table.postedByUserId} IS NOT NULL)`,
    ),
  ],
);

export const founderFinanceApprovals = pgTable(
  "founder_finance_approvals",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    transactionId: uuid("transaction_id").notNull(),
    founderUserId: uuid("founder_user_id").notNull(),
    decision: founderFinanceApprovalDecisionEnum("decision")
      .default("pending")
      .notNull(),
    comment: text("comment"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("founder_finance_approvals_transaction_founder_idx").on(
      table.transactionId,
      table.founderUserId,
    ),
    uniqueIndex("founder_finance_approvals_id_business_idx").on(
      table.id,
      table.businessId,
    ),
    index("founder_finance_approvals_business_founder_decision_idx").on(
      table.businessId,
      table.founderUserId,
      table.decision,
    ),
    foreignKey({
      columns: [table.transactionId, table.businessId],
      foreignColumns: [
        founderFinanceTransactions.id,
        founderFinanceTransactions.businessId,
      ],
      name: "founder_finance_approvals_transaction_business_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.businessId, table.founderUserId],
      foreignColumns: [businessMembers.businessId, businessMembers.userId],
      name: "founder_finance_approvals_founder_business_fk",
    }).onDelete("restrict"),
    check(
      "founder_finance_approvals_decision_timestamp_check",
      sql`(${table.decision} = 'pending' AND ${table.decidedAt} IS NULL) OR (${table.decision} IN ('approved', 'rejected') AND ${table.decidedAt} IS NOT NULL)`,
    ),
  ],
);

export const suppliers = pgTable(
  "suppliers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    name: text("name").notNull(),
    status: supplierStatusEnum("status").default("active").notNull(),
    registrationNumber: text("registration_number"),
    taxNumber: text("tax_number"),
    email: text("email"),
    phone: text("phone"),
    notes: text("notes"),
    createdByUserId: uuid("created_by_user_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("suppliers_id_business_key").on(table.id, table.businessId),
    uniqueIndex("suppliers_business_name_idx").on(
      table.businessId,
      sql`lower(btrim(${table.name}))`,
    ),
    index("suppliers_business_status_idx").on(table.businessId, table.status),
    check("suppliers_name_nonempty_check", sql`length(btrim(${table.name})) > 0`),
  ],
);

export const supplierContacts = pgTable(
  "supplier_contacts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    supplierId: uuid("supplier_id").notNull(),
    fullName: text("full_name").notNull(),
    title: text("title"),
    email: text("email"),
    phone: text("phone"),
    isPrimary: boolean("is_primary").default(false).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("supplier_contacts_id_business_idx").on(table.id, table.businessId),
    index("supplier_contacts_supplier_idx").on(table.businessId, table.supplierId),
    foreignKey({
      columns: [table.supplierId, table.businessId],
      foreignColumns: [suppliers.id, suppliers.businessId],
      name: "supplier_contacts_supplier_business_fk",
    }).onDelete("restrict"),
    check(
      "supplier_contacts_name_nonempty_check",
      sql`length(btrim(${table.fullName})) > 0`,
    ),
  ],
);

export const supplierAddresses = pgTable(
  "supplier_addresses",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    supplierId: uuid("supplier_id").notNull(),
    addressType: supplierAddressTypeEnum("address_type").notNull(),
    line1: text("line1").notNull(),
    line2: text("line2"),
    city: text("city"),
    region: text("region"),
    postalCode: text("postal_code"),
    country: text("country").default("Ethiopia").notNull(),
    isPrimary: boolean("is_primary").default(false).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("supplier_addresses_id_business_idx").on(table.id, table.businessId),
    index("supplier_addresses_supplier_idx").on(table.businessId, table.supplierId),
    foreignKey({
      columns: [table.supplierId, table.businessId],
      foreignColumns: [suppliers.id, suppliers.businessId],
      name: "supplier_addresses_supplier_business_fk",
    }).onDelete("restrict"),
    check(
      "supplier_addresses_line1_nonempty_check",
      sql`length(btrim(${table.line1})) > 0`,
    ),
  ],
);

export const supplierDocuments = pgTable(
  "supplier_documents",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    supplierId: uuid("supplier_id").notNull(),
    documentType: text("document_type").notNull(),
    fileName: text("file_name").notNull(),
    storageKey: text("storage_key").notNull(),
    contentType: text("content_type").notNull(),
    fileSizeBytes: integer("file_size_bytes").notNull(),
    sha256: text("sha256"),
    uploadedByUserId: uuid("uploaded_by_user_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("supplier_documents_id_business_idx").on(table.id, table.businessId),
    uniqueIndex("supplier_documents_business_storage_key_idx").on(
      table.businessId,
      table.storageKey,
    ),
    index("supplier_documents_supplier_idx").on(table.businessId, table.supplierId),
    foreignKey({
      columns: [table.supplierId, table.businessId],
      foreignColumns: [suppliers.id, suppliers.businessId],
      name: "supplier_documents_supplier_business_fk",
    }).onDelete("restrict"),
    check(
      "supplier_documents_storage_key_check",
      sql`starts_with(${table.storageKey}, ${table.businessId}::text || '/suppliers/' || ${table.supplierId}::text || '/')`,
    ),
    check("supplier_documents_size_positive_check", sql`${table.fileSizeBytes} > 0`),
    check(
      "supplier_documents_sha256_check",
      sql`${table.sha256} IS NULL OR ${table.sha256} ~ '^[0-9a-f]{64}$'`,
    ),
  ],
);

export const inventoryItems = pgTable(
  "inventory_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    itemCode: text("item_code").notNull(),
    name: text("name").notNull(),
    description: text("description"),
    category: text("category").notNull(),
    baseUnit: text("base_unit").notNull(),
    isStockTracked: boolean("is_stock_tracked").default(true).notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("inventory_items_id_business_key").on(table.id, table.businessId),
    uniqueIndex("inventory_items_business_code_idx").on(
      table.businessId,
      table.itemCode,
    ),
    index("inventory_items_business_active_idx").on(
      table.businessId,
      table.isActive,
    ),
    check(
      "inventory_items_code_nonempty_check",
      sql`length(btrim(${table.itemCode})) > 0`,
    ),
    check(
      "inventory_items_name_nonempty_check",
      sql`length(btrim(${table.name})) > 0`,
    ),
    check(
      "inventory_items_base_unit_nonempty_check",
      sql`length(btrim(${table.baseUnit})) > 0`,
    ),
  ],
);

export const purchaseOrders = pgTable(
  "purchase_orders",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    supplierId: uuid("supplier_id"),
    orderNumber: text("order_number").notNull(),
    status: purchaseOrderStatusEnum("status")
      .default("pending_approval")
      .notNull(),
    orderDate: date("order_date", { mode: "string" }).notNull(),
    expectedDate: date("expected_date", { mode: "string" }),
    currency: char("currency", { length: 3 }).default("ETB").notNull(),
    subtotal: numeric("subtotal", { precision: 18, scale: 2 }).notNull(),
    discountAmount: numeric("discount_amount", {
      precision: 18,
      scale: 2,
    }).default("0.00").notNull(),
    taxAmount: numeric("tax_amount", { precision: 18, scale: 2 })
      .default("0.00")
      .notNull(),
    totalAmount: numeric("total_amount", { precision: 18, scale: 2 }).notNull(),
    notes: text("notes"),
    idempotencyKey: text("idempotency_key").notNull(),
    requestHash: text("request_hash").notNull(),
    createdByUserId: uuid("created_by_user_id").notNull(),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("purchase_orders_id_business_key").on(table.id, table.businessId),
    uniqueIndex("purchase_orders_business_order_number_idx").on(
      table.businessId,
      table.orderNumber,
    ),
    uniqueIndex("purchase_orders_business_idempotency_idx").on(
      table.businessId,
      table.idempotencyKey,
    ),
    index("purchase_orders_supplier_date_idx").on(
      table.businessId,
      table.supplierId,
      table.orderDate,
    ),
    index("purchase_orders_business_status_date_idx").on(
      table.businessId,
      table.status,
      table.orderDate,
    ),
    foreignKey({
      columns: [table.supplierId, table.businessId],
      foreignColumns: [suppliers.id, suppliers.businessId],
      name: "purchase_orders_supplier_business_fk",
    }).onDelete("restrict"),
    check("purchase_orders_currency_etb_check", sql`${table.currency} = 'ETB'`),
    check(
      "purchase_orders_amounts_check",
      sql`${table.subtotal} >= 0 AND ${table.discountAmount} >= 0 AND ${table.taxAmount} >= 0 AND ${table.totalAmount} > 0 AND ${table.discountAmount} <= ${table.subtotal} AND ${table.totalAmount} = ${table.subtotal} - ${table.discountAmount} + ${table.taxAmount}`,
    ),
    check(
      "purchase_orders_idempotency_check",
      sql`length(${table.idempotencyKey}) BETWEEN 1 AND 200 AND ${table.requestHash} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      "purchase_orders_order_number_nonempty_check",
      sql`length(btrim(${table.orderNumber})) > 0`,
    ),
  ],
);

export const purchaseOrderItems = pgTable(
  "purchase_order_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    purchaseOrderId: uuid("purchase_order_id").notNull(),
    lineNumber: integer("line_number").notNull(),
    category: text("category").notNull(),
    inventoryItemId: uuid("inventory_item_id"),
    ledgerAccountId: uuid("ledger_account_id").notNull(),
    description: text("description").notNull(),
    quantity: numeric("quantity", { precision: 14, scale: 3 }).notNull(),
    unit: text("unit").notNull(),
    unitPrice: numeric("unit_price", { precision: 18, scale: 2 }).notNull(),
    discountAmount: numeric("discount_amount", {
      precision: 18,
      scale: 2,
    }).default("0.00").notNull(),
    taxAmount: numeric("tax_amount", { precision: 18, scale: 2 })
      .default("0.00")
      .notNull(),
    lineTotal: numeric("line_total", { precision: 18, scale: 2 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("purchase_order_items_id_business_key").on(
      table.id,
      table.businessId,
    ),
    uniqueIndex("purchase_order_items_order_line_idx").on(
      table.purchaseOrderId,
      table.lineNumber,
    ),
    index("purchase_order_items_business_inventory_idx").on(
      table.businessId,
      table.inventoryItemId,
    ),
    foreignKey({
      columns: [table.purchaseOrderId, table.businessId],
      foreignColumns: [purchaseOrders.id, purchaseOrders.businessId],
      name: "purchase_order_items_order_business_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.inventoryItemId, table.businessId],
      foreignColumns: [inventoryItems.id, inventoryItems.businessId],
      name: "purchase_order_items_inventory_business_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.ledgerAccountId, table.businessId],
      foreignColumns: [chartOfAccounts.id, chartOfAccounts.businessId],
      name: "purchase_order_items_ledger_business_fk",
    }).onDelete("restrict"),
    check("purchase_order_items_line_number_check", sql`${table.lineNumber} > 0`),
    check("purchase_order_items_quantity_check", sql`${table.quantity} > 0`),
    check("purchase_order_items_unit_price_check", sql`${table.unitPrice} >= 0`),
    check(
      "purchase_order_items_amounts_check",
      sql`${table.discountAmount} >= 0 AND ${table.taxAmount} >= 0 AND ${table.discountAmount} <= ROUND(${table.quantity} * ${table.unitPrice}, 2) AND ${table.lineTotal} > 0 AND ${table.lineTotal} = ROUND(${table.quantity} * ${table.unitPrice}, 2) - ${table.discountAmount} + ${table.taxAmount}`,
    ),
    check(
      "purchase_order_items_description_check",
      sql`length(btrim(${table.description})) > 0 AND length(btrim(${table.unit})) > 0`,
    ),
  ],
);

export const purchaseOrderApprovals = pgTable(
  "purchase_order_approvals",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    purchaseOrderId: uuid("purchase_order_id").notNull(),
    founderUserId: uuid("founder_user_id").notNull(),
    ownershipSharesSnapshot: integer("ownership_shares_snapshot").notNull(),
    decision: procurementApprovalDecisionEnum("decision")
      .default("pending")
      .notNull(),
    comment: text("comment"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("purchase_order_approvals_order_founder_idx").on(
      table.purchaseOrderId,
      table.founderUserId,
    ),
    uniqueIndex("purchase_order_approvals_id_business_idx").on(
      table.id,
      table.businessId,
    ),
    foreignKey({
      columns: [table.purchaseOrderId, table.businessId],
      foreignColumns: [purchaseOrders.id, purchaseOrders.businessId],
      name: "purchase_order_approvals_order_business_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.businessId, table.founderUserId],
      foreignColumns: [businessMembers.businessId, businessMembers.userId],
      name: "purchase_order_approvals_founder_business_fk",
    }).onDelete("restrict"),
    check(
      "purchase_order_approvals_share_snapshot_check",
      sql`${table.ownershipSharesSnapshot} = 1`,
    ),
    check(
      "purchase_order_approvals_decision_timestamp_check",
      sql`(${table.decision} = 'pending' AND ${table.decidedAt} IS NULL) OR (${table.decision} IN ('approved', 'rejected') AND ${table.decidedAt} IS NOT NULL)`,
    ),
  ],
);

export const purchaseOrderCancellations = pgTable(
  "purchase_order_cancellations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    purchaseOrderId: uuid("purchase_order_id").notNull(),
    status: purchaseOrderCancellationStatusEnum("status")
      .default("pending_approval")
      .notNull(),
    reason: text("reason").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    requestHash: text("request_hash").notNull(),
    requestedByUserId: uuid("requested_by_user_id").notNull(),
    approvedAt: timestamp("approved_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("purchase_order_cancellations_id_business_key").on(
      table.id,
      table.businessId,
    ),
    uniqueIndex("purchase_order_cancellations_order_idx").on(
      table.purchaseOrderId,
    ),
    uniqueIndex("purchase_order_cancellations_business_idempotency_idx").on(
      table.businessId,
      table.idempotencyKey,
    ),
    foreignKey({
      columns: [table.purchaseOrderId, table.businessId],
      foreignColumns: [purchaseOrders.id, purchaseOrders.businessId],
      name: "purchase_order_cancellations_order_business_fk",
    }).onDelete("restrict"),
    check(
      "purchase_order_cancellations_reason_check",
      sql`length(btrim(${table.reason})) > 0`,
    ),
    check(
      "purchase_order_cancellations_idempotency_check",
      sql`length(${table.idempotencyKey}) BETWEEN 1 AND 200 AND ${table.requestHash} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      "purchase_order_cancellations_approved_state_check",
      sql`(${table.status} = 'approved' AND ${table.approvedAt} IS NOT NULL) OR (${table.status} <> 'approved' AND ${table.approvedAt} IS NULL)`,
    ),
  ],
);

export const purchaseOrderCancellationApprovals = pgTable(
  "purchase_order_cancellation_approvals",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    cancellationId: uuid("cancellation_id").notNull(),
    founderUserId: uuid("founder_user_id").notNull(),
    decision: procurementApprovalDecisionEnum("decision")
      .default("pending")
      .notNull(),
    comment: text("comment"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("purchase_order_cancellation_approvals_founder_idx").on(
      table.cancellationId,
      table.founderUserId,
    ),
    foreignKey({
      columns: [table.cancellationId, table.businessId],
      foreignColumns: [
        purchaseOrderCancellations.id,
        purchaseOrderCancellations.businessId,
      ],
      name: "purchase_order_cancellation_approvals_request_business_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.businessId, table.founderUserId],
      foreignColumns: [businessMembers.businessId, businessMembers.userId],
      name: "purchase_order_cancellation_approvals_founder_business_fk",
    }).onDelete("restrict"),
    check(
      "purchase_order_cancellation_approvals_timestamp_check",
      sql`(${table.decision} = 'pending' AND ${table.decidedAt} IS NULL) OR (${table.decision} IN ('approved', 'rejected') AND ${table.decidedAt} IS NOT NULL)`,
    ),
  ],
);

export const supplierGoodsReceipts = pgTable(
  "supplier_goods_receipts",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    purchaseOrderId: uuid("purchase_order_id").notNull(),
    receiptDate: date("receipt_date", { mode: "string" }).notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    requestHash: text("request_hash").notNull(),
    journalEntryId: uuid("journal_entry_id").notNull(),
    receivedByUserId: uuid("received_by_user_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("supplier_goods_receipts_id_business_key").on(
      table.id,
      table.businessId,
    ),
    uniqueIndex("supplier_goods_receipts_business_idempotency_idx").on(
      table.businessId,
      table.idempotencyKey,
    ),
    uniqueIndex("supplier_goods_receipts_journal_business_idx").on(
      table.journalEntryId,
      table.businessId,
    ),
    index("supplier_goods_receipts_order_date_idx").on(
      table.businessId,
      table.purchaseOrderId,
      table.receiptDate,
    ),
    foreignKey({
      columns: [table.purchaseOrderId, table.businessId],
      foreignColumns: [purchaseOrders.id, purchaseOrders.businessId],
      name: "supplier_goods_receipts_order_business_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.journalEntryId, table.businessId],
      foreignColumns: [journalEntries.id, journalEntries.businessId],
      name: "supplier_goods_receipts_journal_business_fk",
    }).onDelete("restrict"),
    check(
      "supplier_goods_receipts_idempotency_check",
      sql`length(${table.idempotencyKey}) BETWEEN 1 AND 200 AND ${table.requestHash} ~ '^[0-9a-f]{64}$'`,
    ),
  ],
);

export const supplierGoodsReceiptItems = pgTable(
  "supplier_goods_receipt_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    receiptId: uuid("receipt_id").notNull(),
    purchaseOrderItemId: uuid("purchase_order_item_id").notNull(),
    inventoryItemId: uuid("inventory_item_id"),
    quantityReceived: numeric("quantity_received", {
      precision: 14,
      scale: 3,
    }).notNull(),
    unit: text("unit").notNull(),
    recognizedAmount: numeric("recognized_amount", {
      precision: 18,
      scale: 2,
    }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("supplier_goods_receipt_items_id_business_key").on(
      table.id,
      table.businessId,
    ),
    index("supplier_goods_receipt_items_order_item_idx").on(
      table.businessId,
      table.purchaseOrderItemId,
    ),
    foreignKey({
      columns: [table.receiptId, table.businessId],
      foreignColumns: [supplierGoodsReceipts.id, supplierGoodsReceipts.businessId],
      name: "supplier_goods_receipt_items_receipt_business_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.purchaseOrderItemId, table.businessId],
      foreignColumns: [purchaseOrderItems.id, purchaseOrderItems.businessId],
      name: "supplier_goods_receipt_items_order_item_business_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.inventoryItemId, table.businessId],
      foreignColumns: [inventoryItems.id, inventoryItems.businessId],
      name: "supplier_goods_receipt_items_inventory_business_fk",
    }).onDelete("restrict"),
    check(
      "supplier_goods_receipt_items_quantity_check",
      sql`${table.quantityReceived} > 0`,
    ),
    check(
      "supplier_goods_receipt_items_amount_check",
      sql`${table.recognizedAmount} >= 0`,
    ),
  ],
);

export const inventoryStockMovements = pgTable(
  "inventory_stock_movements",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    inventoryItemId: uuid("inventory_item_id").notNull(),
    sourceType: text("source_type").notNull(),
    sourceId: uuid("source_id").notNull(),
    movementType: text("movement_type").default("goods_receipt").notNull(),
    quantityDelta: numeric("quantity_delta", { precision: 14, scale: 3 }).notNull(),
    unit: text("unit").notNull(),
    reason: text("reason"),
    reference: text("reference"),
    unitCost: numeric("unit_cost", { precision: 18, scale: 2 }),
    totalCost: numeric("total_cost", { precision: 18, scale: 2 }),
    balanceBefore: numeric("balance_before", { precision: 14, scale: 3 }),
    balanceAfter: numeric("balance_after", { precision: 14, scale: 3 }),
    journalEntryId: uuid("journal_entry_id"),
    requestHash: text("request_hash"),
    idempotencyKey: text("idempotency_key").notNull(),
    createdByUserId: uuid("created_by_user_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("inventory_stock_movements_id_business_idx").on(
      table.id,
      table.businessId,
    ),
    uniqueIndex("inventory_stock_movements_source_idx").on(
      table.businessId,
      table.sourceType,
      table.sourceId,
    ),
    uniqueIndex("inventory_stock_movements_business_idempotency_idx").on(
      table.businessId,
      table.idempotencyKey,
    ),
    uniqueIndex("inventory_stock_movements_opening_unique_idx")
      .on(table.businessId, table.inventoryItemId)
      .where(sql`${table.sourceType} = 'opening_stock'`),
    index("inventory_stock_movements_item_date_idx").on(
      table.businessId,
      table.inventoryItemId,
      table.createdAt,
    ),
    foreignKey({
      columns: [table.inventoryItemId, table.businessId],
      foreignColumns: [inventoryItems.id, inventoryItems.businessId],
      name: "inventory_stock_movements_item_business_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.journalEntryId, table.businessId],
      foreignColumns: [journalEntries.id, journalEntries.businessId],
      name: "inventory_stock_movements_journal_business_fk",
    }).onDelete("restrict"),
    check(
      "inventory_stock_movements_source_check",
      sql`${table.sourceType} IN ('supplier_goods_receipt', 'opening_stock', 'stock_adjustment', 'stock_consumption', 'stock_movement_reversal')`,
    ),
    check(
      "inventory_stock_movements_movement_type_check",
      sql`${table.movementType} IN ('goods_receipt', 'opening_stock', 'adjustment_increase', 'adjustment_decrease', 'consumption', 'reversal')`,
    ),
    check(
      "inventory_stock_movements_quantity_check",
      sql`${table.quantityDelta} <> 0 AND length(btrim(${table.unit})) > 0 AND (${table.balanceAfter} IS NULL OR ${table.balanceAfter} >= 0) AND (${table.unitCost} IS NULL OR ${table.unitCost} >= 0) AND (${table.totalCost} IS NULL OR ${table.totalCost} >= 0)`,
    ),
  ],
);

export const supplierInvoices = pgTable(
  "supplier_invoices",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    supplierId: uuid("supplier_id").notNull(),
    purchaseOrderId: uuid("purchase_order_id").notNull(),
    invoiceNumber: text("invoice_number").notNull(),
    invoiceDate: date("invoice_date", { mode: "string" }).notNull(),
    dueDate: date("due_date", { mode: "string" }),
    currency: char("currency", { length: 3 }).default("ETB").notNull(),
    subtotal: numeric("subtotal", { precision: 18, scale: 2 }).notNull(),
    discountAmount: numeric("discount_amount", {
      precision: 18,
      scale: 2,
    }).default("0.00").notNull(),
    taxAmount: numeric("tax_amount", { precision: 18, scale: 2 })
      .default("0.00")
      .notNull(),
    totalAmount: numeric("total_amount", { precision: 18, scale: 2 }).notNull(),
    status: supplierInvoiceStatusEnum("status").default("open").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    requestHash: text("request_hash").notNull(),
    journalEntryId: uuid("journal_entry_id").notNull(),
    createdByUserId: uuid("created_by_user_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("supplier_invoices_id_business_key").on(
      table.id,
      table.businessId,
    ),
    uniqueIndex("supplier_invoices_business_supplier_number_idx").on(
      table.businessId,
      table.supplierId,
      table.invoiceNumber,
    ),
    uniqueIndex("supplier_invoices_business_idempotency_idx").on(
      table.businessId,
      table.idempotencyKey,
    ),
    uniqueIndex("supplier_invoices_journal_business_idx").on(
      table.journalEntryId,
      table.businessId,
    ),
    index("supplier_invoices_supplier_date_idx").on(
      table.businessId,
      table.supplierId,
      table.invoiceDate,
    ),
    foreignKey({
      columns: [table.supplierId, table.businessId],
      foreignColumns: [suppliers.id, suppliers.businessId],
      name: "supplier_invoices_supplier_business_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.purchaseOrderId, table.businessId],
      foreignColumns: [purchaseOrders.id, purchaseOrders.businessId],
      name: "supplier_invoices_order_business_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.journalEntryId, table.businessId],
      foreignColumns: [journalEntries.id, journalEntries.businessId],
      name: "supplier_invoices_journal_business_fk",
    }).onDelete("restrict"),
    check("supplier_invoices_currency_etb_check", sql`${table.currency} = 'ETB'`),
    check(
      "supplier_invoices_amounts_check",
      sql`${table.subtotal} >= 0 AND ${table.discountAmount} >= 0 AND ${table.taxAmount} >= 0 AND ${table.totalAmount} > 0 AND ${table.discountAmount} <= ${table.subtotal} AND ${table.totalAmount} = ${table.subtotal} - ${table.discountAmount} + ${table.taxAmount}`,
    ),
    check(
      "supplier_invoices_idempotency_check",
      sql`length(${table.idempotencyKey}) BETWEEN 1 AND 200 AND ${table.requestHash} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      "supplier_invoices_number_nonempty_check",
      sql`length(btrim(${table.invoiceNumber})) > 0`,
    ),
  ],
);

export const supplierInvoiceItems = pgTable(
  "supplier_invoice_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    invoiceId: uuid("invoice_id").notNull(),
    goodsReceiptItemId: uuid("goods_receipt_item_id").notNull(),
    quantity: numeric("quantity", { precision: 14, scale: 3 }).notNull(),
    unit: text("unit").notNull(),
    unitPrice: numeric("unit_price", { precision: 18, scale: 2 }).notNull(),
    discountAmount: numeric("discount_amount", {
      precision: 18,
      scale: 2,
    }).default("0.00").notNull(),
    taxAmount: numeric("tax_amount", { precision: 18, scale: 2 })
      .default("0.00")
      .notNull(),
    lineTotal: numeric("line_total", { precision: 18, scale: 2 }).notNull(),
    accruedAmount: numeric("accrued_amount", {
      precision: 18,
      scale: 2,
    }).notNull(),
    ledgerAccountId: uuid("ledger_account_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("supplier_invoice_items_id_business_idx").on(
      table.id,
      table.businessId,
    ),
    uniqueIndex("supplier_invoice_items_invoice_receipt_item_idx").on(
      table.invoiceId,
      table.goodsReceiptItemId,
    ),
    index("supplier_invoice_items_receipt_item_idx").on(
      table.businessId,
      table.goodsReceiptItemId,
    ),
    foreignKey({
      columns: [table.invoiceId, table.businessId],
      foreignColumns: [supplierInvoices.id, supplierInvoices.businessId],
      name: "supplier_invoice_items_invoice_business_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.goodsReceiptItemId, table.businessId],
      foreignColumns: [
        supplierGoodsReceiptItems.id,
        supplierGoodsReceiptItems.businessId,
      ],
      name: "supplier_invoice_items_receipt_item_business_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.ledgerAccountId, table.businessId],
      foreignColumns: [chartOfAccounts.id, chartOfAccounts.businessId],
      name: "supplier_invoice_items_ledger_business_fk",
    }).onDelete("restrict"),
    check("supplier_invoice_items_quantity_check", sql`${table.quantity} > 0`),
    check("supplier_invoice_items_unit_price_check", sql`${table.unitPrice} >= 0`),
    check(
      "supplier_invoice_items_amounts_check",
      sql`${table.discountAmount} >= 0 AND ${table.taxAmount} >= 0 AND ${table.accruedAmount} >= 0 AND ${table.discountAmount} <= ROUND(${table.quantity} * ${table.unitPrice}, 2) AND ${table.lineTotal} = ROUND(${table.quantity} * ${table.unitPrice}, 2) - ${table.discountAmount} + ${table.taxAmount}`,
    ),
    check(
      "supplier_invoice_items_unit_nonempty_check",
      sql`length(btrim(${table.unit})) > 0`,
    ),
  ],
);

export const supplierPayments = pgTable(
  "supplier_payments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    supplierId: uuid("supplier_id").notNull(),
    financialAccountId: uuid("financial_account_id").notNull(),
    paymentDate: date("payment_date", { mode: "string" }).notNull(),
    paymentMethod: expensePaymentMethodEnum("payment_method").notNull(),
    amount: numeric("amount", { precision: 18, scale: 2 }).notNull(),
    status: supplierPaymentStatusEnum("status").default("completed").notNull(),
    externalReference: text("external_reference"),
    notes: text("notes"),
    idempotencyKey: text("idempotency_key").notNull(),
    requestHash: text("request_hash").notNull(),
    journalEntryId: uuid("journal_entry_id").notNull(),
    createdByUserId: uuid("created_by_user_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    unique("supplier_payments_id_business_key").on(
      table.id,
      table.businessId,
    ),
    uniqueIndex("supplier_payments_business_idempotency_idx").on(
      table.businessId,
      table.idempotencyKey,
    ),
    uniqueIndex("supplier_payments_journal_business_idx").on(
      table.journalEntryId,
      table.businessId,
    ),
    index("supplier_payments_supplier_date_idx").on(
      table.businessId,
      table.supplierId,
      table.paymentDate,
    ),
    foreignKey({
      columns: [table.supplierId, table.businessId],
      foreignColumns: [suppliers.id, suppliers.businessId],
      name: "supplier_payments_supplier_business_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.financialAccountId, table.businessId],
      foreignColumns: [financialAccounts.id, financialAccounts.businessId],
      name: "supplier_payments_financial_account_business_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.journalEntryId, table.businessId],
      foreignColumns: [journalEntries.id, journalEntries.businessId],
      name: "supplier_payments_journal_business_fk",
    }).onDelete("restrict"),
    check("supplier_payments_amount_positive_check", sql`${table.amount} > 0`),
    check(
      "supplier_payments_idempotency_check",
      sql`length(${table.idempotencyKey}) BETWEEN 1 AND 200 AND ${table.requestHash} ~ '^[0-9a-f]{64}$'`,
    ),
  ],
);

export const supplierPaymentAllocations = pgTable(
  "supplier_payment_allocations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    paymentId: uuid("payment_id").notNull(),
    invoiceId: uuid("invoice_id").notNull(),
    amount: numeric("amount", { precision: 18, scale: 2 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("supplier_payment_allocations_id_business_idx").on(
      table.id,
      table.businessId,
    ),
    uniqueIndex("supplier_payment_allocations_payment_invoice_idx").on(
      table.paymentId,
      table.invoiceId,
    ),
    index("supplier_payment_allocations_invoice_idx").on(
      table.businessId,
      table.invoiceId,
    ),
    foreignKey({
      columns: [table.paymentId, table.businessId],
      foreignColumns: [supplierPayments.id, supplierPayments.businessId],
      name: "supplier_payment_allocations_payment_business_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.invoiceId, table.businessId],
      foreignColumns: [supplierInvoices.id, supplierInvoices.businessId],
      name: "supplier_payment_allocations_invoice_business_fk",
    }).onDelete("restrict"),
    check("supplier_payment_allocations_amount_check", sql`${table.amount} > 0`),
  ],
);

export const supplierPaymentReversals = pgTable(
  "supplier_payment_reversals",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    paymentId: uuid("payment_id").notNull(),
    reversalJournalEntryId: uuid("reversal_journal_entry_id").notNull(),
    reason: text("reason").notNull(),
    idempotencyKey: text("idempotency_key").notNull(),
    requestHash: text("request_hash").notNull(),
    reversedByUserId: uuid("reversed_by_user_id").notNull(),
    reversedAt: timestamp("reversed_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("supplier_payment_reversals_id_business_idx").on(
      table.id,
      table.businessId,
    ),
    uniqueIndex("supplier_payment_reversals_payment_idx").on(
      table.paymentId,
      table.businessId,
    ),
    uniqueIndex("supplier_payment_reversals_business_idempotency_idx").on(
      table.businessId,
      table.idempotencyKey,
    ),
    foreignKey({
      columns: [table.paymentId, table.businessId],
      foreignColumns: [supplierPayments.id, supplierPayments.businessId],
      name: "supplier_payment_reversals_payment_business_fk",
    }).onDelete("restrict"),
    foreignKey({
      columns: [table.reversalJournalEntryId, table.businessId],
      foreignColumns: [journalEntries.id, journalEntries.businessId],
      name: "supplier_payment_reversals_journal_business_fk",
    }).onDelete("restrict"),
    check(
      "supplier_payment_reversals_reason_check",
      sql`length(btrim(${table.reason})) > 0`,
    ),
    check(
      "supplier_payment_reversals_idempotency_check",
      sql`length(${table.idempotencyKey}) BETWEEN 1 AND 200 AND ${table.requestHash} ~ '^[0-9a-f]{64}$'`,
    ),
  ],
);

// --------------------------------------------------
// Expense receipts (photos of paper receipts attached to an expense)
// --------------------------------------------------

const bytea = customType<{ data: Buffer; driverData: Buffer }>({
  dataType() {
    return "bytea";
  },
});

export const expenseAttachments = pgTable(
  "expense_attachments",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    expenseId: uuid("expense_id").notNull(),
    /** Chosen by the phone; makes a repeated upload (after a lost reply) safe. */
    clientUploadId: uuid("client_upload_id").notNull(),
    fileName: text("file_name").notNull(),
    contentType: text("content_type").notNull(),
    fileSizeBytes: integer("file_size_bytes").notNull(),
    sha256: text("sha256").notNull(),
    data: bytea("data").notNull(),
    uploadedByUserId: uuid("uploaded_by_user_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true })
      .defaultNow()
      .notNull(),
  },
  (table) => [
    uniqueIndex("expense_attachments_business_client_upload_idx").on(
      table.businessId,
      table.clientUploadId,
    ),
    index("expense_attachments_expense_idx").on(table.businessId, table.expenseId),
    foreignKey({
      columns: [table.expenseId, table.businessId],
      foreignColumns: [expenses.id, expenses.businessId],
      name: "expense_attachments_expense_business_fk",
    }).onDelete("restrict"),
    check(
      "expense_attachments_content_type_check",
      sql`${table.contentType} IN ('image/jpeg', 'image/png', 'image/webp')`,
    ),
    check(
      "expense_attachments_size_check",
      sql`${table.fileSizeBytes} > 0 AND ${table.fileSizeBytes} <= 1310720 AND octet_length(${table.data}) = ${table.fileSizeBytes}`,
    ),
    check(
      "expense_attachments_sha256_check",
      sql`${table.sha256} ~ '^[0-9a-f]{64}$'`,
    ),
    check(
      "expense_attachments_file_name_check",
      sql`length(btrim(${table.fileName})) BETWEEN 1 AND 200`,
    ),
  ],
);

// --------------------------------------------------
// Communication: conversations, messages, announcements, notifications
// --------------------------------------------------

export const conversations = pgTable(
  "conversations",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    kind: text("kind").notNull(),
    title: text("title"),
    createdByUserId: uuid("created_by_user_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    lastMessageAt: timestamp("last_message_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("conversations_id_business_idx").on(table.id, table.businessId),
    index("conversations_business_activity_idx").on(table.businessId, table.lastMessageAt),
    check("conversations_kind_check", sql`${table.kind} IN ('direct', 'group')`),
    check(
      "conversations_title_check",
      sql`${table.title} IS NULL OR length(btrim(${table.title})) BETWEEN 1 AND 120`,
    ),
  ],
);

export const conversationParticipants = pgTable(
  "conversation_participants",
  {
    conversationId: uuid("conversation_id").notNull(),
    businessId: uuid("business_id").notNull(),
    userId: uuid("user_id").notNull(),
    joinedAt: timestamp("joined_at", { withTimezone: true }).defaultNow().notNull(),
    lastReadAt: timestamp("last_read_at", { withTimezone: true }),
  },
  (table) => [
    primaryKey({ columns: [table.conversationId, table.userId] }),
    index("conversation_participants_user_idx").on(table.businessId, table.userId),
    foreignKey({
      columns: [table.conversationId, table.businessId],
      foreignColumns: [conversations.id, conversations.businessId],
      name: "conversation_participants_conversation_fk",
    }).onDelete("restrict"),
  ],
);

export const messages = pgTable(
  "messages",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id").notNull(),
    conversationId: uuid("conversation_id").notNull(),
    senderUserId: uuid("sender_user_id").notNull(),
    body: text("body").notNull(),
    /** Chosen by the phone; a resend after a lost reply returns the original. */
    clientMessageId: uuid("client_message_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("messages_business_client_message_idx").on(table.businessId, table.clientMessageId),
    index("messages_conversation_created_idx").on(table.conversationId, table.createdAt),
    foreignKey({
      columns: [table.conversationId, table.businessId],
      foreignColumns: [conversations.id, conversations.businessId],
      name: "messages_conversation_fk",
    }).onDelete("restrict"),
    check("messages_body_check", sql`length(btrim(${table.body})) BETWEEN 1 AND 4000`),
  ],
);

export const announcements = pgTable(
  "announcements",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    title: text("title").notNull(),
    body: text("body").notNull(),
    priority: text("priority").default("normal").notNull(),
    authorUserId: uuid("author_user_id").notNull(),
    clientRequestId: uuid("client_request_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    archivedAt: timestamp("archived_at", { withTimezone: true }),
  },
  (table) => [
    uniqueIndex("announcements_id_business_idx").on(table.id, table.businessId),
    uniqueIndex("announcements_business_client_request_idx").on(
      table.businessId,
      table.clientRequestId,
    ),
    index("announcements_business_created_idx").on(table.businessId, table.createdAt),
    check("announcements_priority_check", sql`${table.priority} IN ('normal', 'important', 'urgent')`),
    check("announcements_title_check", sql`length(btrim(${table.title})) BETWEEN 1 AND 200`),
    check("announcements_body_check", sql`length(btrim(${table.body})) BETWEEN 1 AND 10000`),
  ],
);

export const announcementReads = pgTable(
  "announcement_reads",
  {
    announcementId: uuid("announcement_id").notNull(),
    businessId: uuid("business_id").notNull(),
    userId: uuid("user_id").notNull(),
    readAt: timestamp("read_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    primaryKey({ columns: [table.announcementId, table.userId] }),
    foreignKey({
      columns: [table.announcementId, table.businessId],
      foreignColumns: [announcements.id, announcements.businessId],
      name: "announcement_reads_announcement_fk",
    }).onDelete("restrict"),
  ],
);

export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    recipientUserId: uuid("recipient_user_id").notNull(),
    kind: text("kind").notNull(),
    title: text("title").notNull(),
    body: text("body"),
    linkType: text("link_type"),
    linkId: uuid("link_id"),
    dedupeKey: text("dedupe_key"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    readAt: timestamp("read_at", { withTimezone: true }),
  },
  (table) => [
    index("notifications_recipient_idx").on(table.businessId, table.recipientUserId, table.createdAt),
    check("notifications_kind_check", sql`${table.kind} IN ('announcement', 'system')`),
  ],
);

// Item categories each business manages (starts with the original eight).
export const itemCategories = pgTable(
  "item_categories",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    key: text("key").notNull(),
    name: text("name").notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    createdByUserId: uuid("created_by_user_id"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("item_categories_business_key_idx").on(table.businessId, table.key),
    uniqueIndex("item_categories_business_name_idx").on(
      table.businessId,
      sql`lower(btrim(${table.name}))`,
    ),
    check("item_categories_key_check", sql`length(${table.key}) BETWEEN 1 AND 60`),
    check("item_categories_name_check", sql`length(btrim(${table.name})) BETWEEN 1 AND 60`),
  ],
);

// --------------------------------------------------
// SALES OPERATOR — PHASE 1 (products, prices, invitations)
// --------------------------------------------------

/** A finished product the business sells (one row per size), linked to its inventory item. */
export const sellableProducts = pgTable(
  "sellable_products",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    inventoryItemId: uuid("inventory_item_id")
      .references(() => inventoryItems.id, { onDelete: "restrict" })
      .notNull(),
    name: text("name").notNull(),
    sizeLabel: text("size_label").notNull(),
    unitLabel: text("unit_label").default("jar").notNull(),
    isActive: boolean("is_active").default(true).notNull(),
    createdByUserId: uuid("created_by_user_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("sellable_products_item_idx").on(table.inventoryItemId),
    uniqueIndex("sellable_products_name_size_idx").on(
      table.businessId,
      sql`lower(btrim(${table.name}))`,
      sql`lower(btrim(${table.sizeLabel}))`,
    ),
    check("sellable_products_name_check", sql`length(btrim(${table.name})) BETWEEN 1 AND 120`),
    check("sellable_products_size_check", sql`length(btrim(${table.sizeLabel})) BETWEEN 1 AND 40`),
  ],
);

/** Append-only price history. The current price is the latest row already in effect. */
export const productPrices = pgTable(
  "product_prices",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    productId: uuid("product_id")
      .references(() => sellableProducts.id, { onDelete: "restrict" })
      .notNull(),
    price: numeric("price", { precision: 18, scale: 2 }).notNull(),
    currency: text("currency").default("ETB").notNull(),
    effectiveFrom: timestamp("effective_from", { withTimezone: true }).defaultNow().notNull(),
    createdByUserId: uuid("created_by_user_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("product_prices_product_idx").on(table.productId, table.effectiveFrom),
    check("product_prices_price_check", sql`${table.price} > 0`),
  ],
);

/** Single-use invitation codes. Only a hash of the code is stored. */
export const operatorInvites = pgTable(
  "operator_invites",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    role: text("role").default("sales_operator").notNull(),
    label: text("label"),
    codeHash: text("code_hash").notNull(),
    codeHint: text("code_hint").notNull(),
    createdByUserId: uuid("created_by_user_id").notNull(),
    expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
    acceptedByUserId: uuid("accepted_by_user_id"),
    acceptedAt: timestamp("accepted_at", { withTimezone: true }),
    revokedAt: timestamp("revoked_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("operator_invites_code_hash_idx").on(table.codeHash),
    index("operator_invites_business_idx").on(table.businessId, table.createdAt),
    check("operator_invites_role_check", sql`${table.role} = 'sales_operator'`),
  ],
);

/** A confirmed sale. Never edited or deleted; corrections are voids with their own entries. */
export const sales = pgTable(
  "sales",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    saleNumber: bigint("sale_number", { mode: "number" }).generatedAlwaysAsIdentity().notNull(),
    clientSaleId: uuid("client_sale_id").notNull(),
    requestHash: text("request_hash").notNull(),
    operatorUserId: uuid("operator_user_id").notNull(),
    paymentMethod: text("payment_method").notNull(),
    totalAmount: numeric("total_amount", { precision: 18, scale: 2 }).notNull(),
    status: text("status").default("confirmed").notNull(),
    soldAt: timestamp("sold_at", { withTimezone: true }).notNull(),
    recordedAt: timestamp("recorded_at", { withTimezone: true }).defaultNow().notNull(),
    journalEntryId: uuid("journal_entry_id").notNull(),
    cogsStatus: text("cogs_status").notNull(),
    cogsAmount: numeric("cogs_amount", { precision: 18, scale: 2 }),
    cogsJournalEntryId: uuid("cogs_journal_entry_id"),
    cogsPostedAt: timestamp("cogs_posted_at", { withTimezone: true }),
    voidedAt: timestamp("voided_at", { withTimezone: true }),
    voidedByUserId: uuid("voided_by_user_id"),
    voidReason: text("void_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("sales_id_business_idx").on(table.id, table.businessId),
    uniqueIndex("sales_business_client_sale_idx").on(table.businessId, table.clientSaleId),
    uniqueIndex("sales_business_number_idx").on(table.businessId, table.saleNumber),
    uniqueIndex("sales_journal_entry_idx").on(table.journalEntryId),
    index("sales_operator_date_idx").on(table.businessId, table.operatorUserId, table.soldAt),
  ],
);

/** What was sold in a sale. Price and product name are copied at the moment of sale. */
export const saleLines = pgTable(
  "sale_lines",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    saleId: uuid("sale_id").notNull(),
    productId: uuid("product_id")
      .references(() => sellableProducts.id, { onDelete: "restrict" })
      .notNull(),
    inventoryItemId: uuid("inventory_item_id")
      .references(() => inventoryItems.id, { onDelete: "restrict" })
      .notNull(),
    productName: text("product_name").notNull(),
    sizeLabel: text("size_label").notNull(),
    quantity: numeric("quantity", { precision: 14, scale: 3 }).notNull(),
    unitPrice: numeric("unit_price", { precision: 18, scale: 2 }).notNull(),
    lineTotal: numeric("line_total", { precision: 18, scale: 2 }).notNull(),
    inventoryMovementId: uuid("inventory_movement_id")
      .references(() => inventoryStockMovements.id, { onDelete: "restrict" })
      .notNull(),
    unitCost: numeric("unit_cost", { precision: 18, scale: 4 }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index("sale_lines_sale_idx").on(table.businessId, table.saleId),
    uniqueIndex("sale_lines_movement_idx").on(table.inventoryMovementId),
  ],
);

/** One production run. Draft until completed; completed batches are never edited or deleted. */
export const productionBatches = pgTable(
  "production_batches",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    batchNumber: bigint("batch_number", { mode: "number" }).generatedAlwaysAsIdentity().notNull(),
    clientBatchId: uuid("client_batch_id").notNull(),
    contentHash: text("content_hash").notNull(),
    productName: text("product_name").notNull(),
    productionDate: date("production_date").notNull(),
    notes: text("notes"),
    responsibleName: text("responsible_name").notNull(),
    status: text("status").default("draft").notNull(),
    costStatus: text("cost_status"),
    materialCost: numeric("material_cost", { precision: 18, scale: 2 }),
    lossJournalEntryId: uuid("loss_journal_entry_id"),
    createdByUserId: uuid("created_by_user_id").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
    completedByUserId: uuid("completed_by_user_id"),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    reversedByUserId: uuid("reversed_by_user_id"),
    reversedAt: timestamp("reversed_at", { withTimezone: true }),
    reversalReason: text("reversal_reason"),
    reversalJournalEntryId: uuid("reversal_journal_entry_id"),
  },
  (table) => [
    uniqueIndex("production_batches_id_business_idx").on(table.id, table.businessId),
    uniqueIndex("production_batches_client_idx").on(table.businessId, table.clientBatchId),
    uniqueIndex("production_batches_number_idx").on(table.businessId, table.batchNumber),
  ],
);

export const productionMaterials = pgTable(
  "production_materials",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    batchId: uuid("batch_id").notNull(),
    inventoryItemId: uuid("inventory_item_id")
      .references(() => inventoryItems.id, { onDelete: "restrict" })
      .notNull(),
    itemName: text("item_name").notNull(),
    quantity: numeric("quantity", { precision: 14, scale: 3 }).notNull(),
    unit: text("unit").notNull(),
    movementId: uuid("movement_id"),
    totalCost: numeric("total_cost", { precision: 18, scale: 2 }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex("production_materials_item_idx").on(table.batchId, table.inventoryItemId)],
);

export const productionOutputs = pgTable(
  "production_outputs",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    batchId: uuid("batch_id").notNull(),
    productId: uuid("product_id")
      .references(() => sellableProducts.id, { onDelete: "restrict" })
      .notNull(),
    inventoryItemId: uuid("inventory_item_id")
      .references(() => inventoryItems.id, { onDelete: "restrict" })
      .notNull(),
    productName: text("product_name").notNull(),
    sizeLabel: text("size_label").notNull(),
    containers: numeric("containers", { precision: 14, scale: 3 }).notNull(),
    totalWeightKg: numeric("total_weight_kg", { precision: 14, scale: 3 }).notNull(),
    notes: text("notes"),
    movementId: uuid("movement_id"),
    totalCost: numeric("total_cost", { precision: 18, scale: 2 }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex("production_outputs_product_idx").on(table.batchId, table.productId)],
);

export const productionLosses = pgTable(
  "production_losses",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    batchId: uuid("batch_id").notNull(),
    lossType: text("loss_type").notNull(),
    inventoryItemId: uuid("inventory_item_id").references(() => inventoryItems.id, { onDelete: "restrict" }),
    label: text("label").notNull(),
    quantity: numeric("quantity", { precision: 14, scale: 3 }).notNull(),
    unit: text("unit").notNull(),
    reason: text("reason").notNull(),
    notes: text("notes"),
    movementId: uuid("movement_id"),
    totalCost: numeric("total_cost", { precision: 18, scale: 2 }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [index("production_losses_batch_idx").on(table.batchId)],
);

// --------------------------------------------------
// STOCK REQUESTS (Module 4)
// --------------------------------------------------

export const stockRequests = pgTable(
  "stock_requests",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    requestNumber: bigint("request_number", { mode: "number" }).generatedAlwaysAsIdentity().notNull(),
    clientRequestId: uuid("client_request_id").notNull(),
    contentHash: text("content_hash").notNull(),
    requesterUserId: uuid("requester_user_id").notNull(),
    requesterName: text("requester_name").notNull(),
    requestDate: date("request_date").notNull(),
    priority: text("priority").default("normal").notNull(),
    reason: text("reason").notNull(),
    notes: text("notes"),
    status: text("status").default("draft").notNull(),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    decidedByUserId: uuid("decided_by_user_id"),
    decidedByName: text("decided_by_name"),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    decisionComment: text("decision_comment"),
    cancelledByUserId: uuid("cancelled_by_user_id"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelReason: text("cancel_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("stock_requests_client_idx").on(table.businessId, table.clientRequestId),
    index("stock_requests_status_idx").on(table.businessId, table.status, table.createdAt),
    index("stock_requests_requester_idx").on(table.businessId, table.requesterUserId, table.createdAt),
  ],
);

export const stockRequestItems = pgTable(
  "stock_request_items",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    requestId: uuid("request_id")
      .references(() => stockRequests.id, { onDelete: "restrict" })
      .notNull(),
    inventoryItemId: uuid("inventory_item_id")
      .references(() => inventoryItems.id, { onDelete: "restrict" })
      .notNull(),
    itemName: text("item_name").notNull(),
    category: text("category").notNull(),
    unit: text("unit").notNull(),
    requestedQuantity: numeric("requested_quantity", { precision: 18, scale: 3 }).notNull(),
    approvedQuantity: numeric("approved_quantity", { precision: 18, scale: 3 }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [uniqueIndex("stock_request_items_once_idx").on(table.requestId, table.inventoryItemId)],
);

export const stockRequestDecisions = pgTable("stock_request_decisions", {
  id: uuid("id").defaultRandom().primaryKey(),
  businessId: uuid("business_id")
    .references(() => businesses.id, { onDelete: "restrict" })
    .notNull(),
  requestId: uuid("request_id")
    .references(() => stockRequests.id, { onDelete: "restrict" })
    .notNull(),
  decision: text("decision").notNull(),
  decidedByUserId: uuid("decided_by_user_id").notNull(),
  decidedByName: text("decided_by_name").notNull(),
  decidedAt: timestamp("decided_at", { withTimezone: true }).defaultNow().notNull(),
  comment: text("comment"),
  lines: jsonb("lines").notNull(),
});

export const stockRequestFulfillments = pgTable("stock_request_fulfillments", {
  id: uuid("id").defaultRandom().primaryKey(),
  businessId: uuid("business_id")
    .references(() => businesses.id, { onDelete: "restrict" })
    .notNull(),
  requestId: uuid("request_id")
    .references(() => stockRequests.id, { onDelete: "restrict" })
    .notNull(),
  fulfillmentNumber: integer("fulfillment_number").notNull(),
  clientFulfillmentId: uuid("client_fulfillment_id").notNull(),
  contentHash: text("content_hash").notNull(),
  fulfilledOn: date("fulfilled_on").notNull(),
  issuedByUserId: uuid("issued_by_user_id").notNull(),
  issuedByName: text("issued_by_name").notNull(),
  receivedByName: text("received_by_name").notNull(),
  notes: text("notes"),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
  confirmedByUserId: uuid("confirmed_by_user_id"),
  confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
  confirmationNote: text("confirmation_note"),
});

export const stockRequestFulfillmentItems = pgTable("stock_request_fulfillment_items", {
  id: uuid("id").defaultRandom().primaryKey(),
  businessId: uuid("business_id")
    .references(() => businesses.id, { onDelete: "restrict" })
    .notNull(),
  fulfillmentId: uuid("fulfillment_id")
    .references(() => stockRequestFulfillments.id, { onDelete: "restrict" })
    .notNull(),
  requestItemId: uuid("request_item_id")
    .references(() => stockRequestItems.id, { onDelete: "restrict" })
    .notNull(),
  inventoryItemId: uuid("inventory_item_id")
    .references(() => inventoryItems.id, { onDelete: "restrict" })
    .notNull(),
  quantity: numeric("quantity", { precision: 18, scale: 3 }).notNull(),
  unit: text("unit").notNull(),
  movementId: uuid("movement_id")
    .references(() => inventoryStockMovements.id, { onDelete: "restrict" })
    .notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

// --------------------------------------------------
// DAILY CLOSINGS AND CASH HANDOVERS (Modules 5 and 6)
// --------------------------------------------------

export const dailyClosings = pgTable(
  "daily_closings",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    closingNumber: bigint("closing_number", { mode: "number" }).generatedAlwaysAsIdentity().notNull(),
    clientClosingId: uuid("client_closing_id").notNull(),
    operatorUserId: uuid("operator_user_id").notNull(),
    operatorName: text("operator_name").notNull(),
    businessDate: date("business_date").notNull(),
    status: text("status").default("draft").notNull(),
    version: integer("version").default(0).notNull(),
    salesCount: integer("sales_count"),
    totalSales: numeric("total_sales", { precision: 18, scale: 2 }),
    cashSales: numeric("cash_sales", { precision: 18, scale: 2 }),
    transferSales: numeric("transfer_sales", { precision: 18, scale: 2 }),
    mobileSales: numeric("mobile_sales", { precision: 18, scale: 2 }),
    voidedCount: integer("voided_count"),
    voidedTotal: numeric("voided_total", { precision: 18, scale: 2 }),
    expectedCash: numeric("expected_cash", { precision: 18, scale: 2 }),
    countedCash: numeric("counted_cash", { precision: 18, scale: 2 }),
    cashDifference: numeric("cash_difference", { precision: 18, scale: 2 }),
    explanation: text("explanation"),
    notes: text("notes"),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    reviewedByUserId: uuid("reviewed_by_user_id"),
    reviewedByName: text("reviewed_by_name"),
    reviewedAt: timestamp("reviewed_at", { withTimezone: true }),
    reviewComment: text("review_comment"),
    flagged: boolean("flagged").default(false).notNull(),
    adjustmentAmount: numeric("adjustment_amount", { precision: 18, scale: 2 }),
    adjustmentJournalEntryId: uuid("adjustment_journal_entry_id"),
    adjustedByUserId: uuid("adjusted_by_user_id"),
    adjustedAt: timestamp("adjusted_at", { withTimezone: true }),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("daily_closings_operator_date_idx").on(table.businessId, table.operatorUserId, table.businessDate),
    uniqueIndex("daily_closings_client_idx").on(table.businessId, table.clientClosingId),
  ],
);

export const dailyClosingSales = pgTable("daily_closing_sales", {
  id: uuid("id").defaultRandom().primaryKey(),
  businessId: uuid("business_id")
    .references(() => businesses.id, { onDelete: "restrict" })
    .notNull(),
  closingId: uuid("closing_id")
    .references(() => dailyClosings.id, { onDelete: "restrict" })
    .notNull(),
  version: integer("version").notNull(),
  saleId: uuid("sale_id")
    .references(() => sales.id, { onDelete: "restrict" })
    .notNull(),
  saleNumber: bigint("sale_number", { mode: "number" }).notNull(),
  paymentMethod: text("payment_method").notNull(),
  amount: numeric("amount", { precision: 18, scale: 2 }).notNull(),
  saleStatus: text("sale_status").notNull(),
  soldAt: timestamp("sold_at", { withTimezone: true }).notNull(),
  createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
});

export const dailyClosingRevisions = pgTable("daily_closing_revisions", {
  id: uuid("id").defaultRandom().primaryKey(),
  businessId: uuid("business_id")
    .references(() => businesses.id, { onDelete: "restrict" })
    .notNull(),
  closingId: uuid("closing_id")
    .references(() => dailyClosings.id, { onDelete: "restrict" })
    .notNull(),
  version: integer("version").notNull(),
  snapshot: jsonb("snapshot").notNull(),
  submittedByUserId: uuid("submitted_by_user_id").notNull(),
  submittedAt: timestamp("submitted_at", { withTimezone: true }).defaultNow().notNull(),
});

export const cashHandovers = pgTable(
  "cash_handovers",
  {
    id: uuid("id").defaultRandom().primaryKey(),
    businessId: uuid("business_id")
      .references(() => businesses.id, { onDelete: "restrict" })
      .notNull(),
    handoverNumber: bigint("handover_number", { mode: "number" }).generatedAlwaysAsIdentity().notNull(),
    clientHandoverId: uuid("client_handover_id").notNull(),
    contentHash: text("content_hash").notNull(),
    operatorUserId: uuid("operator_user_id").notNull(),
    operatorName: text("operator_name").notNull(),
    receivingFounderId: uuid("receiving_founder_id").notNull(),
    receivingFounderName: text("receiving_founder_name").notNull(),
    declaredAmount: numeric("declared_amount", { precision: 18, scale: 2 }).notNull(),
    handoverAt: timestamp("handover_at", { withTimezone: true }).notNull(),
    businessDate: date("business_date"),
    closingId: uuid("closing_id").references(() => dailyClosings.id, { onDelete: "restrict" }),
    notes: text("notes"),
    status: text("status").default("draft").notNull(),
    submittedAt: timestamp("submitted_at", { withTimezone: true }),
    receivedAmount: numeric("received_amount", { precision: 18, scale: 2 }),
    confirmedByUserId: uuid("confirmed_by_user_id"),
    confirmedAt: timestamp("confirmed_at", { withTimezone: true }),
    confirmationNote: text("confirmation_note"),
    journalEntryId: uuid("journal_entry_id"),
    disputedAt: timestamp("disputed_at", { withTimezone: true }),
    disputeReason: text("dispute_reason"),
    cancelledAt: timestamp("cancelled_at", { withTimezone: true }),
    cancelReason: text("cancel_reason"),
    createdAt: timestamp("created_at", { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex("cash_handovers_client_idx").on(table.businessId, table.clientHandoverId),
    index("cash_handovers_operator_idx").on(table.businessId, table.operatorUserId, table.createdAt),
  ],
);
