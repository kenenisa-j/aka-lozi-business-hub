import {
  pgTable,
  pgEnum,
  uuid,
  text,
  timestamp,
  integer,
  numeric,
  boolean,
  date,
  char,
  jsonb,
  primaryKey,
  uniqueIndex,
  index,
  check,
  foreignKey,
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

export const financialAccountTypeEnum = pgEnum("financial_account_type", [
  "cash",
  "bank",
  "mobile_wallet",
  "other",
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
    index("financial_accounts_business_active_idx").on(
      table.businessId,
      table.isActive,
    ),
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
