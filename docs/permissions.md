# AKA LOZI — Role & Permission Matrix

All three founding partners (**Kenenisa Jaleto**, **Abdurahman Kero**, **Abdisa**) hold the `partner` role with equal permissions and **1 ownership share each** (3 total shares = exact 1/3 each).

> **Important:** Expense approvals are enforced independently of `role_permissions`: every expense requires explicit approval from **all three partners**, including the creator if they are a partner. No partner can approve on behalf of another.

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
