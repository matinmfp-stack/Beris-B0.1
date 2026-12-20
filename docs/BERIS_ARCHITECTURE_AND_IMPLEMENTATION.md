# Beris V2.0 — Architecture & Implementation

## Stack
- **Frontend:** React 19, TypeScript, Vite, Tailwind CSS, Lucide icons, RTL/LTR & Persian/English i18n, Jalali calendar helpers.
- **Backend:** Express (`server.ts`), SQLite (`node:sqlite` / `DatabaseSync`) with incremental idempotent migrations (`001`–`015`).
- **Domain Engines:** Pure deterministic modules in `src/engine/` (`accounting.ts`, `inventory.ts`, `policies.ts`, `authorization.ts`, `governance.ts`, `money.ts`, `jalali.ts`).

## Key V2.0 Architectural Changes
1. **Centralized Granular Authorization (`src/engine/authorization.ts` + `server/services/authorizationService.ts`):**
   - Replaced scattered role-string checks and broad frontend permission assumptions with canonical `RESOURCE.ACTION` codes (`finance.journal.read`, `finance.bank_reconciliation.manage`, `inventory.receipt.confirm`, `system.permissions.manage`, `module.medical.use`, etc.).
   - Introduced `EffectivePermissionContext` generated authoritatively on the server, exposed via `GET /api/auth/effective-permissions`, and attached to `WorkspaceSnapshot.authContext`.
   - Added Express middleware `requirePermission(permission, opts)` with server-side scope checks and automatic denial audit logging.
2. **Fail-Closed Identity Mapping (`src/engine/types.ts`, `src/engine/osContracts.ts`, `src/engine/policies.ts`):**
   - Added `'hr'` and `'restricted'` to `UserRole` and `'restricted'` to `RoleId`.
   - `userRoleToRoleId(unknown)` now fails closed to `'restricted'` (never `'admin'`).
   - `roleIdToUserRole('hr')` maps to `'hr'` (never `'owner'`).
   - `roleIdToUserRole('medical_plugin')` maps to `'salesperson'` (module entitlement only — never `'owner'`).
3. **Fail-Closed Data Scoping (`server/services/workspaceScopeService.ts`, `server/ai/commandCenter/contextResolver.ts`, `toolRegistry.ts`):**
   - Empty `allowedWarehouseIds` for non-privileged roles now yields **zero** warehouse access instead of unrestricted access.
   - Records with missing/null `warehouseId` no longer bypass warehouse restrictions.
   - Sales and medical plugin users see strictly customers assigned to their `userId`.
   - Product `costPriceRial` is stripped for sales and warehouse roles.
   - `payroll` navigation and journal entries are hidden from accountants unless `canAccessPayroll === true` is explicitly granted.
4. **Full Double-Entry Payroll Accounting (`server/services/osOperationsService.ts`):**
   - Replaced net-only payroll posting with balanced gross expense (`6100`), tax/insurance liability (`2100`), advance/loan recovery (`1100`), and net bank payable (`1020`), plus maker-checker separation preventing non-owner self-approval.
5. **Enterprise Operations Suite (Migrations `014` & `015`):**
   - Sales Orders, explicit Inventory Reservations, Partial Delivery Dispatch & PoD.
   - Purchase Requisitions, Purchase Orders (zero stock impact until GRN), GRNs, Quarantine Quality Control, and 3-Way Match uniqueness.
   - Independent Mixed Settlements, Multi-Invoice Allocations, Unallocated Credits & Balanced Reversals.
   - Treasury bank/cash/petty-cash accounts, Statement Import & Multi-Signal Reconciliation Engine.
   - Support Tickets with SLA and Quarantine Customer Returns.
   - Unified Versioned Document Center with access scopes & expiring-soon detection.
   - Multi-position Organization Structure, Delegations & Session Revocation.
