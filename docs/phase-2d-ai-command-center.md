# Phase 2D — AI Command Center Architecture

## Standard Execution Pipeline
`Understand Intent → Resolve Context → Check Permission → Build Plan → Validate → Preview → Authorize → Execute → Verify → Explain`

## Core Modules
- `server/ai/commandCenter/types.ts` — Shared contracts for intents, authority levels (0–4), plans, previews, and observability.
- `server/ai/commandCenter/contextResolver.ts` — Resolves tenant, user role, active policy, warehouse scope, pod membership, and shift status.
- `server/ai/commandCenter/intentParser.ts` — Deterministic Persian/English intent parser with injection blocking and optional Gemini structured extraction.
- `server/ai/commandCenter/toolRegistry.ts` — Unified Tool Registry enforcing `scopeResolver`, `validate`, `approvalPolicy`, `idempotencyPolicy`, `timeoutMs`, and post-execution `verify`.
- `server/ai/commandCenter/commandEngine.ts` — Orchestrates mission planning, preview generation, confirmation execution, cancellation, and real observability metrics (`ai_command_metrics`).
- `server/routes/aiCommandCenter.ts` — Express routes (`/plan`, `/missions/:id/execute`, `/missions/:id/cancel`, `/tools`, `/missions`, `/metrics`).
- `src/components/ai/AiCommandCenterPanel.tsx` — Console, editable preview, explicit confirm/cancel gate, mission history, and observability view.

## Safety Boundaries
- Zero direct SQL generation or unrestricted DB access.
- Level 0 (Read Only) executes strictly inside `getUserScopedWorkspaceSnapshot`.
- Level 1–3 (Drafts / Controlled mutations) require explicit `confirmed: true` + fresh policy check + `Idempotency-Key` + audit log.
- Level 4 (Prohibited: direct ledger posting, payroll mutation, unapproved stock edits) is blocked server-side.
