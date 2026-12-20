# Phase 2D — Innovation Roadmap (All 14 Beris Differentiators)

## Priority Implemented & Connected in Phase 2D
1. **Inline Decision Twin** — Connected in `TodayPulseView` & `ApprovalInboxView` using live liquidity, inventory, and invoice line deltas.
2. **Dynamic AI Authority Contract** — Enforced server-side in `server/ai/commandCenter/toolRegistry.ts` (levels 0–4) and surfaced in `OsShellLayout` & `AiCommandCenterPanel`.
3. **Internal Work-Pod SLA Clearing** — Live analytics endpoint `GET /api/experience/pod-sla` + `PodSlaClearingStrip` in `WorkCenterView`.
4. **Approval Fatigue Detector** — Deterministic `checkApprovalFatigue` in `src/engine/policies.ts`, wired into `ApprovalInboxView` and `App.tsx` confirmation flow.
5. **Zero-Trust Number Provenance Graph** — `SourceTraceButton`, `KpiDetailPanel`, and invoice/KPI source trace drawers backed by deterministic calculation traces.

## Architectural Backlog (Future Phases — Not Faked in Production)
| # | Innovation | Target Phase | Key Dependency |
|---|---|---|---|
| 6 | Silent Collusion Radar | Phase 3 | Explainable anomaly rules, strict RBAC, human-review-only workflow (no covert surveillance) |
| 7 | Exit-Proof Institutional Memory | Phase 2E/3 | Cross-entity decision timeline & structured handoff notes |
| 8 | Behavioral Guardrails for Sales | Phase 3 | Explainable discount/credit threshold rules per policy |
| 9 | Pre-Flight Tax & Audit Dry-Run | Phase 2E | Deterministic Moadian schema validator & closing checklist |
| 10 | Trust-Ledger Handshake | Phase 3 | Signed party confirmation links & audit receipts |
| 11 | Time-Cost Profitability Ledger | Phase 3 | Task duration tracking linked to invoice/project cost centers |
| 12 | Organizational Time-Machine Replay | Phase 3 | Event-sourced snapshot queries from immutable `audit_logs` |
| 13 | Dual-Voice Devil's Advocate Mode | Phase 2E/3 | Structured counter-argument prompt against real KPI evidence |
| 14 | Conversational Policy Compiler | Phase 2E | Deterministic policy AST parser + owner explicit confirmation |
