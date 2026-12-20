# Phase 2D — The Beris Daily Journey (7 Moments)

| # | Moment | Implementation | Status |
|---|---|---|---|
| 1 | Login & Guided Onboarding | `OnboardingGuideCard` + `/api/experience/onboarding` (auto-detected DB state, resumable, skip/dismiss, Phase 2E Migration Studio note) | Active & Connected |
| 2 | Home & Start of Day | `TodayPulseView` (Business Pulse KPIs, Role-Scoped Quick Actions, Critical Alerts, AI Briefing, Simple/Pro mode, Source Trace) | Active & Connected |
| 3 | Personal Role Workspace | `MyDeskView` (role-aware tasks, incoming handoffs, canonical `work_tasks`, personal density & theme preferences, distinct per-role/person colors) | Active & Connected |
| 4 | Unified Work Center | `WorkCenterView` + `WorkCenterDetailPanel` (single operational inbox for tasks, approvals, handoffs, AI missions, notifications, activity) | Active & Connected |
| 5 | Work Pods & Handoffs | `WorkPodBoardView` + `/api/work-center/handoffs/:id/:op` + live `PodSlaClearingStrip` (`/api/experience/pod-sla`) | Active & Connected |
| 6 | AI Command Center | `AiCommandCenterPanel` + `/api/ai/command/*` (plan → preview → confirm → execute → verify → audit) | Active & Connected |
| 7 | Daily Closing Brief | `DailyClosingSheet` + `/api/experience/daily-closing` & `/action` (complete, defer to tomorrow, note save, export summary) | Active & Connected |

## Role-Aware Scoping Guarantees
- **Owner / Admin:** Full business pulse, financial deltas, approvals, SLA across all pods, onboarding edit access.
- **Accountant:** Financial documents, checks, receivables, approvals; payroll requires explicit `canAccessPayroll` grant.
- **Sales:** Assigned customers, sales invoices, targets, receivables follow-ups; no full profit/payroll leakage.
- **Buyer:** Suppliers, purchase drafts, reorder alerts.
- **Warehouse:** Scoped warehouses, stock/batches/expiry, OCR purchase items; no cash/profit/sales/payroll leakage.
- **HR:** Payroll & HR workflows without unrestricted commercial financials.
