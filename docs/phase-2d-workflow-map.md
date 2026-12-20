# Phase 2D — Workflow & API Map

## Handoff Lifecycle (Single Canonical Matrix)
`draft → sent → received → accepted → in_progress → completed`
Alternative transitions requiring explicit `reason`: `reject`, `return`, `reassign`, `cancel`.
- Direct stage jump endpoint `PATCH /api/os/handoffs/:itemId/stage` is deprecated (`410 ENDPOINT_DEPRECATED`).
- Canonical endpoint: `POST /api/work-center/handoffs/:id/{accept,reject,reassign,return,start,complete,cancel}` with `Idempotency-Key` and immutable `audit_logs`.

## Canonical Task Sync
- Single source of truth: `work_tasks` table.
- Read/mutated consistently across Work Center (`WorkCenterView`), Personal Workspace (`MyDeskView`), Home (`homeAggregation.ts`), and Daily Closing (`DailyClosingSheet`).

## Experience OS API Surface (Migration 013)
- `GET /api/experience/onboarding` — Auto-detects business profile, activity type, warehouses, team, initial data, and preferences merged with persisted skips/dismissal.
- `PUT /api/experience/onboarding` — Restricted to `admin` / `accountant`; idempotent & audit-logged.
- `GET /api/experience/daily-closing?date=YYYY-MM-DD` — Deterministic role-scoped closing summary (tasks completed/open/overdue, approvals, OCR queue, AI missions, open risks, tomorrow priorities, saved log).
- `POST /api/experience/daily-closing/action` — Supports `complete_task`, `defer_task_tomorrow`, and `save_closing` with `Idempotency-Key` and audit log.
- `GET /api/experience/pod-sla` — Live per-pod open/overdue/completed counts, average cycle hours, bottleneck stage, and clearing status (`healthy | watch | congested`), scoped by pod membership.
