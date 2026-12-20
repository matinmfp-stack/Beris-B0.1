# Phase 2D — Beris Experience OS

## 1. Real Audit Summary (Verified From Code)

### Active & Real in Production
- **Phase 2A Shell & Navigation:** `src/components/OsShellLayout.tsx`, `src/navigation/navigationRegistry.ts`, `src/contexts/WorkspaceContext.tsx`, `src/components/CommandPaletteModal.tsx`, `src/components/QuickCreateMenu.tsx`, `src/components/os/ContextualPanel.tsx`, `src/components/PersonalizeSheet.tsx`.
- **Distinct Visual Identity System:** `src/lib/workspaceTheme.ts`, `src/components/os/IdentityAvatar.tsx`, and dual-theme accent tokens in `src/index.css` (defaulting to distinct color per job role, with switchable unique color per person, per workspace pillar, or 10 manual palettes).
- **Phase 2B Home & Personal Workspace:** `src/components/TodayPulseView.tsx`, `src/components/MyDeskView.tsx`, `src/services/homeAggregation.ts`, `src/components/home/KpiDetailPanel.tsx`, `src/components/home/AiBriefingCard.tsx`, role-scoped `GET /api/ai/briefing`.
- **Phase 2C & 2C.1 Unified Work Center + Security Hardening:** `src/components/workcenter/WorkCenterView.tsx`, `WorkCenterDetailPanel.tsx`, `server/services/workCenterService.ts`, `server/services/workspaceScopeService.ts`, `server/routes/workCenter.ts`, unified handoff transition matrix (`POST /api/work-center/handoffs/:id/:op`), deprecated `PATCH /api/os/handoffs/:itemId/stage` (`410`), Bearer auth + `Idempotency-Key` + immutable `audit_logs`.
- **Phase 2D AI Command Center:** `server/ai/commandCenter/{types,contextResolver,intentParser,toolRegistry,commandEngine}.ts`, `server/routes/aiCommandCenter.ts`, `src/components/ai/AiCommandCenterPanel.tsx`, migration `012_ai_command_center_observability`.
- **Phase 2D Experience OS Additions (This Turn):**
  - Migration `013_experience_os_onboarding_and_closing` (`business_onboarding_state`, `daily_closing_logs`).
  - `server/services/experienceOsService.ts` + `server/routes/experienceOs.ts`:
    - `GET /api/experience/onboarding` & `PUT /api/experience/onboarding`
    - `GET /api/experience/daily-closing` & `POST /api/experience/daily-closing/action`
    - `GET /api/experience/pod-sla`
  - UI components:
    - `src/components/experience/DailyClosingSheet.tsx`
    - `src/components/experience/OnboardingGuideCard.tsx`
    - `src/components/experience/PodSlaClearingStrip.tsx`

### Prototype Only (Strictly Isolated)
- `?prototype=1` and `src/prototype/*` remain isolated mock-data environments and are never imported into production flows.

### Deferred to Phase 2E
- Full historical data migration from external accounting software (**Beris Migration Studio**). Only entry points and Excel/CSV import preview exist today.

## 2. Non-Negotiable Architecture Rules
- Deterministic financial, tax, inventory, and status calculations on the server.
- Zero mock data in production routes.
- Strict tenant isolation via `getUserScopedWorkspaceSnapshot`.
- In-memory Bearer token (`Authorization: Bearer <token>`) — never stored in `localStorage`.
- `Idempotency-Key`, transactional SQLite writes, and immutable `audit_logs` on all mutations.
