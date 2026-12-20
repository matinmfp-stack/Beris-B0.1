# Beris V2.0 — Module Completion Matrix

Completion scale: **0** Missing · **1** Visual shell · **2** Basic CRUD · **3** Validated workflow · **4** End-to-end with approvals, exceptions, audit & cross-module integration · **5** Level 4 + automation/analytics/controlled AI.

| Module | Level | Status | Notes / Dependencies |
| --- | --- | --- | --- |
| Identity, Auth, Sessions & Revocation | **4** | Implemented | HMAC + DB `user_sessions`, role-change invalidation, fail-closed `restricted` role |
| Granular Authorization & Fail-Closed Scopes | **4** | Implemented | `src/engine/authorization.ts`, `authorizationService.ts`, `/api/auth/effective-permissions`, `requirePermission`, AI scope parity |
| Multi-Position Org Structure & Delegations | **4** | Implemented | Departments, positions, multi-assignments, time-bounded delegations, revocation invalidates sessions |
| Sales Orders, Reservations & Delivery/PoD | **4** | Implemented | Draft SO safe, explicit reservation, partial/full dispatch, `inventory_movements`, PoD |
| Procurement (PR→PO→GRN→QC→3-Way Match) | **4** | Implemented | Segregation of duties, zero-stock PO, quarantine QC, unique 3-way match |
| Independent Mixed Settlements & Allocations | **4** | Implemented | Cash+bank+cheque mixed payments, multi-invoice allocation, unallocated credit, balanced reversal |
| Treasury & Multi-Signal Bank Reconciliation | **4** | Implemented | Accounts, import, explainable multi-signal scoring, duplicate guard, reversal (live bank API sync requires external credentials) |
| Payroll Accounting & Maker-Checker | **4** | Implemented | Gross/tax+insurance/advance/net balanced journal + self-approval guard (statutory tax/insurance table updates require legal certification) |
| Support Tickets (SLA) & Quarantine Returns | **4** | Implemented | Priority SLA due date, resolution tracking, return routed to QC quarantine |
| Unified Versioned Document Center | **4** | Implemented | Version history, expiry alerts, restricted access enforcement on read & version write |
| Unified Work Center & Human-AI Operations | **4** | Implemented | Tasks, approvals, handoffs, SLA, notifications, AI missions, audit trail |
| AI Command Center (Controlled Tools) | **4** | Implemented | Plan→preview→approve→execute→verify→audit, fail-closed warehouse & customer scoping |
| Role-Centered Workspaces & Theme Identity | **4** | Implemented | Role-default accent identity, server-derived nav permissions, fail-closed context defaults |
| External Live Integrations (Bank / SMS / Moadian) | **1** | Blocked by external credentials | Requires live merchant/gateway API keys & regulatory onboarding |
| Native Mobile Camera / Offline Barcode Hardware | **2** | Partially implemented | Web/PWA capture & review queue exist; native hardware SDK not bundled |
