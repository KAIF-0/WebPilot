# WebPilot Architectural Decisions

## D001 — Docs-first before refactor
- **Date:** 2026-03-12
- **Decision:** Create `PLAN.md`, `CHECKLIST.md`, `ARCHITECTURE.md`, `DECISIONS.md` before large refactor.
- **Why:** The requested re-engineering is cross-cutting (orchestrator/state/tools/UI/safety). Docs provide a resumable source of truth across sessions.
- **Status:** accepted.

## D002 — Preserve local-first extension architecture
- **Date:** 2026-03-12
- **Decision:** Keep MV3 extension + sidepanel + background + content script; no backend/remote agent server.
- **Why:** Matches product constraints and existing working setup; keeps credentials local.
- **Status:** accepted.

## D003 — Preserve Agent Mode and General Chat as separate modes
- **Date:** 2026-03-12
- **Decision:** Keep both modes and separate tool allowlists/dispatch paths.
- **Why:** Different trust/capability profiles. General Chat must remain read-only even with page context.
- **Status:** accepted.

## D004 — LLM-driven decisions, deterministic execution
- **Date:** 2026-03-12
- **Decision:** Use LLM for intent/planning/next-decision/evaluation/synthesis; use deterministic code for validation, execution, budgets, permissions, state transitions.
- **Why:** Delivers adaptive behavior without unnecessary model calls or unsafe autonomy.
- **Status:** accepted.

## D005 — Authoritative state + reducer
- **Date:** 2026-03-12
- **Decision:** Move to a single authoritative per-tab agent state updated via reducer/helpers.
- **Why:** Current state is fragmented across task/session/messages/local vars causing context loss and inconsistent UI.
- **Status:** proposed (implement Milestone 2).

## D006 — Capability registry as single source
- **Date:** 2026-03-12
- **Decision:** Make capability registry authoritative for tool metadata/availability/risk/mode policy; derive tool defs from it.
- **Why:** Prevent drift between prompts, policy, planner, and executor.
- **Status:** proposed.

## D007 — Structured decision contract
- **Date:** 2026-03-12
- **Decision:** Introduce validated decision schema (`CONTINUE/OBSERVE/NAVIGATE/EXTRACT/REPLAN/BACKTRACK/TRY_ALTERNATIVE/VERIFY/SAVE_FINDING/ASK_USER/COMPLETE/REJECT`).
- **Why:** Makes adaptive loop inspectable/testable and prevents free-form unsafe actions.
- **Status:** proposed.

## D008 — Evidence-backed completion
- **Date:** 2026-03-12
- **Decision:** Research/hybrid completion must be based on stored findings with source/evidence; contradictions/unknowns surfaced.
- **Why:** Prevents hallucinated “done” answers and supports user trust.
- **Status:** proposed.

## D009 — Incremental migration, not big-bang rewrite
- **Date:** 2026-03-12
- **Decision:** Migrate by milestones with compile/build gates after each.
- **Why:** Reduces regression risk in a working extension and keeps changes resumable.
- **Status:** accepted.

## D010 — Session lifecycle on sidepanel close (needs confirmation)
- **Date:** 2026-03-12
- **Decision (temporary):** Keep current behavior unchanged until confirmed: panel disconnect currently clears session (`sessionManager.handlePanelClosed` from background/main + UI beforeunload). PRD states temporary session remains while corresponding extension/tab session is open and is cleared when session ends.
- **Why:** Current code and PRD wording may conflict; changing this affects UX and data retention.
- **Required follow-up:** Confirm intended behavior (clear on panel close vs clear on tab close/browser session end) before Milestone 2/8.
- **Status:** open.

## D011 — Reuse existing browser tools/content script
- **Date:** 2026-03-12
- **Decision:** Reuse and harden existing content-script tools; do not replace with remote browser automation/MCP/Python runtime.
- **Why:** Meets local-first constraint and preserves working DOM capabilities.
- **Status:** accepted.

## D012 — Testing/tooling
- **Date:** 2026-03-12
- **Decision:** Keep `tsc`/`wxt build` as gates now; add minimal Vitest unit tests during refactor milestones for pure logic (intent/policy/reducer/decision parsing/finding verification).
- **Why:** No test framework currently exists; pure modules can be tested without browser automation harness first.
- **Status:** proposed.