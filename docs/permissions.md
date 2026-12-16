# AKA LOZI — Role & Permission Matrix

All three founding partners (**Kenenisa Jaleto**, **Abdurahman Kero**, **Abdisa**) hold the `partner` role with equal permissions and **1 ownership share each** (3 total shares = exact 1/3 each).

> **Important:** Expense approvals are enforced independently of `role_permissions`: every expense requires explicit approval from **all three partners**, including the creator if they are a partner. No partner can approve on behalf of another.

## Founder finance

Founder finance writes are restricted to active partners and require explicit approval from all three active, equal-share founders, including the creator. Approval records are immutable after a decision. A transaction is posted to the ledger only after all three approvals; rejection leaves it unposted.

Amounts are exact ETB decimals with two fractional digits. Capital contributions, founder loans, reimbursement payables, founder advances receivable, business loans payable, salary payables, withdrawals, and distributions use separate chart-of-accounts treatment. Loan repayments and salary payments must reference their originating transaction and cannot exceed its remaining balance.

Reversals are full-value, unanimous-approval requests. They append a compensating journal entry and preserve the original transaction and approvals. Corrections are made as new transactions rather than edits to posted history. No opening balances are inferred.

| Endpoint | Access |
|---|---|
| `GET /api/v1/businesses/{businessId}/founder-finance-transactions` | `finance.view` |
| `POST /api/v1/businesses/{businessId}/founder-finance-transactions` | Active partner; `Idempotency-Key` required |
| `GET /api/v1/businesses/{businessId}/founder-finance-transactions/{transactionId}` | `finance.view` |
| `POST /api/v1/businesses/{businessId}/founder-finance-transactions/{transactionId}/approvals` | Assigned active founder approver |
| `POST /api/v1/businesses/{businessId}/founder-finance-transactions/{transactionId}/reversals` | Active partner; `Idempotency-Key` required |
| `GET /api/v1/businesses/{businessId}/founder-balances` | `finance.view` |

## Suppliers & procurement

Supplier, contact, address, document-metadata, inventory-item, and purchase-order management requires `procurement.manage`. Read-only supplier, purchase-order, receipt, invoice, payment, and transaction-history access requires `procurement.view`.

Purchase orders require explicit approval from all three active, equal-share founders before they can be received. Cancellations also require unanimous founder approval. Goods receipts, supplier invoices, payments, and payment reversals are idempotent, transactional, audited, and recorded with balanced ledger entries. Posted purchasing records are preserved; corrections and payment reversals append new records. Supplier document registration stores metadata and a business-scoped storage key; binary upload and download are not provided by these endpoints.

| Endpoint | Access |
|---|---|
| `GET /api/v1/businesses/{businessId}/suppliers` | `procurement.view` |
| `POST /api/v1/businesses/{businessId}/suppliers` | `procurement.manage` |
| `GET /api/v1/businesses/{businessId}/suppliers/{supplierId}` | `procurement.view` |
| `PATCH /api/v1/businesses/{businessId}/suppliers/{supplierId}` | `procurement.manage` |
| `GET /api/v1/businesses/{businessId}/suppliers/{supplierId}/balance` | `procurement.view` |
| `GET /api/v1/businesses/{businessId}/suppliers/{supplierId}/transactions` | `procurement.view` |
| `POST /api/v1/businesses/{businessId}/suppliers/{supplierId}/contacts` | `procurement.manage` |
| `POST /api/v1/businesses/{businessId}/suppliers/{supplierId}/addresses` | `procurement.manage` |
| `POST /api/v1/businesses/{businessId}/suppliers/{supplierId}/documents` | `procurement.manage` |
| `GET /api/v1/businesses/{businessId}/inventory-items` | `procurement.view` |
| `POST /api/v1/businesses/{businessId}/inventory-items` | `procurement.manage` |
| `GET /api/v1/businesses/{businessId}/inventory-items/{itemId}` | `inventory.view` |
| `PATCH /api/v1/businesses/{businessId}/inventory-items/{itemId}` | `inventory.manage` |
| `POST /api/v1/businesses/{businessId}/inventory-items/{itemId}/opening-stock` | `inventory.manage`; `Idempotency-Key` required |
| `POST /api/v1/businesses/{businessId}/inventory-items/{itemId}/adjustments` | `inventory.manage`; `Idempotency-Key` required |
| `POST /api/v1/businesses/{businessId}/inventory-items/{itemId}/consumptions` | `inventory.manage`; `Idempotency-Key` required |
| `GET /api/v1/businesses/{businessId}/inventory-items/{itemId}/stock-movements` | `inventory.view` |
| `GET /api/v1/businesses/{businessId}/purchase-orders` | `procurement.view` |
| `POST /api/v1/businesses/{businessId}/purchase-orders` | `procurement.manage`; `Idempotency-Key` required |
| `GET /api/v1/businesses/{businessId}/purchase-orders/{purchaseOrderId}` | `procurement.view` |
| `POST /api/v1/businesses/{businessId}/purchase-orders/{purchaseOrderId}/approvals` | Assigned active founder approver |
| `POST /api/v1/businesses/{businessId}/purchase-orders/{purchaseOrderId}/receipts` | `procurement.manage`; `Idempotency-Key` required |
| `POST /api/v1/businesses/{businessId}/purchase-orders/{purchaseOrderId}/cancellations` | `procurement.manage`; `Idempotency-Key` required |
| `POST /api/v1/businesses/{businessId}/purchase-order-cancellations/{cancellationId}/approvals` | Assigned active founder approver |
| `GET /api/v1/businesses/{businessId}/supplier-invoices` | `procurement.view` |
| `POST /api/v1/businesses/{businessId}/supplier-invoices` | `procurement.manage`; `Idempotency-Key` required |
| `GET /api/v1/businesses/{businessId}/supplier-payments` | `procurement.view` |
| `POST /api/v1/businesses/{businessId}/supplier-payments` | `procurement.manage`; `Idempotency-Key` required |
| `POST /api/v1/businesses/{businessId}/supplier-payments/{paymentId}/reversals` | `procurement.manage`; `Idempotency-Key` required |

| Permission Key | Partner | Manager | Accountant | Staff |
|---|---|---|---|---|
| `business.view` | Yes | Yes | Yes | Yes |
| `business.manage` | Yes | No | No | No |
| `members.view` | Yes | Yes | Yes | No |
| `members.manage` | Yes | No | No | No |
| `expenses.view` | Yes | Yes | Yes | No |
| `expenses.create` | Yes | Yes | Yes | Yes |
| `expenses.approve` | Yes | No | No | No |
| `expenses.post` | Yes | No | No | No |
| `finance.view` | Yes | Yes | Yes | No |
| `finance.manage` | Yes | No | No | No |
| `procurement.view` | Yes | Yes | Yes | Yes |
| `procurement.manage` | Yes | Yes | Yes | No |
| `inventory.view` | Yes | Yes | No | Yes |
| `inventory.manage` | Yes | Yes | No | No |
| `production.view` | Yes | Yes | No | Yes |
| `production.manage` | Yes | Yes | No | No |
| `sales.view` | Yes | Yes | Yes | No |
| `sales.manage` | Yes | Yes | No | No |
| `reports.view` | Yes | Yes | Yes | No |
| `documents.view` | Yes | Yes | Yes | Yes |
| `documents.manage` | Yes | Yes | Yes | No |
| `chat.view` | Yes | Yes | Yes | Yes |
| `chat.send` | Yes | Yes | Yes | Yes |
