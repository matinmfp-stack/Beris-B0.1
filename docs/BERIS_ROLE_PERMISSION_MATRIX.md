# Beris V2.0 — Role & Permission Matrix

| RoleId | Base UserRole | Default Scope | Key Permissions | Explicitly Denied by Default |
| --- | --- | --- | --- | --- |
| `admin` | `owner` | `all` (business) | Full governance, finance, ops, org, audit, settings (`module.medical.use` gated by entitlement) | None within tenant |
| `accountant` | `accountant` | `all` (finance & verification) | `finance.*` (journal, bank, recon, settlements, checks, reports, period lock), `procurement.three_way_match.manage`, read-only source docs | `system.users.manage`, `system.permissions.manage`, `hr.*`, `finance.payroll.*` (unless `canAccessPayroll`), unrestricted `sales.invoice.create` / `procurement.purchase_order.create` |
| `sales` | `salesperson` | `assigned_customers`, `explicit_only` warehouses | `sales.*`, `support.ticket.manage`, `inventory.item.read`, `finance.check.read`, `finance.settlement.read` | `inventory.cost.read`, unassigned customers, `finance.journal.*`, `hr.*`, `system.*` |
| `buyer` | `buyer` | `explicit_only` warehouses | `procurement.supplier.read`, `procurement.request.create`, `procurement.purchase_order.create`, `inventory.item.read`, `inventory.cost.read` | `finance.journal.*`, `finance.bank_*`, `hr.*`, `system.*`, self-approval of own PR |
| `warehouse` | `warehouse` | `explicit_only` warehouses (fail-closed) | `inventory.item.read`, `inventory.receipt.confirm`, `inventory.movement.create`, `inventory.transfer.create`, `inventory.adjustment.create`, `inventory.quality.resolve` | `inventory.cost.read`, `finance.*`, `hr.*`, `system.*`, null/unassigned warehouses |
| `hr` | `hr` | `none` warehouses/customers | `hr.employee.*`, `hr.payroll.read`, `hr.payroll.prepare`, `documents.internal.*` | `owner` privileges, `finance.journal.*`, `finance.bank_*`, `sales.*`, `inventory.*`, `system.*` |
| `medical_plugin` | `salesperson` | `assigned_customers` + entitlement | `module.medical.use` (only when `medical_supplies` enabled), scoped `sales.customer.read`, `inventory.item.read` | `owner` privileges, `finance.journal.*`, `hr.*`, `system.*` |
| `restricted` | `restricted` | `none` | `work.task.read` only | Everything else (fail-closed default for unrecognized roles) |

## Enforcement Layers
1. **Database & Session Validation (`server/auth.ts`):** Verifies HMAC token, active DB session row (`user_sessions`), matching DB role, and `user_policies.active`.
2. **Centralized Middleware (`server/services/authorizationService.ts`):** `requirePermission(...)` validates tenant membership, effective permissions, multi-position authorities, active delegations, and scopes; logs denials to `audit_logs`.
3. **Scoped DTO Builder (`server/services/workspaceScopeService.ts`):** Strips unauthorized entities and sensitive fields (e.g., `costPriceRial`, payroll journals, raw audit diffs) before data leaves the server.
4. **AI Tool Parity (`server/ai/commandCenter/`):** AI context resolver and tool registry apply the exact same fail-closed warehouse, customer, and payroll scopes as the user.
