# WebPilot Re-engineering Checklist

## How to use
- Update after every meaningful task.
- Mark `[x]` only after code + relevant verification completed.
- If blocked/interrupted, add exact next step.

## Milestone 1 — Repository audit & architecture docs
**Objective:** Understand current system, identify root causes, define target architecture before refactor.

- [x] Repository audit completed (structure, runtime paths, entrypoints, state, model, tools, UI, storage).
- [x] Current agent execution flow documented (sidepanel -> background -> orchestrator loop -> content tools).
- [x] Root causes documented (sequential planning, monolith, weak recovery/evidence gating, duplication, no tests).
- [x] `PLAN.md` created.
- [x] `CHECKLIST.md` created.
- [x] `ARCHITECTURE.md` created.
- [x] `DECISIONS.md` created.
- [x] Existing build sanity checked (`npm run compile`, `npm run build` pass on 2026-03-12 after small fixes).

**Files inspected (key):** `src/agent/orchestrator.ts`, `intent.ts`, `planner.ts`, `capabilities.ts`, `tool-policy.ts`, `tool-dispatcher.ts`, `general-chat.ts`, `finding-utils.ts`, `skills/registry.ts`, `src/background/main.ts|messaging.ts|session-manager.ts|service-worker.ts`, `src/content/main.ts`, `src/ai/openai-client.ts`, `src/storage/*`, `src/shared/*`, `entrypoints/sidepanel/App.tsx`.

**Tests executed:** `npm run compile` PASS; `npm run build` PASS.

**Remaining problems / risks:**
- Large refactor not started (by design; docs first).
- No automated tests; only compile/build verified.
- Session lifecycle on panel close needs confirmation (current code clears session).

**Next step:** Create `ARCHITECTURE.md` and `DECISIONS.md`, then get/confirm lifecycle decision and start Milestone 2.

## Milestone 2 — Typed state + capability/registry foundation
**Objective:** Single authoritative state and capability source without breaking behavior.

- [~] Define/align authoritative `AgentState` + state transitions/reducer. (added `state-store.ts`, action/verification records; more reducer wiring needed)
- [x] Make capability registry the single source for tool definitions/availability/permissions/risk (initial: tool defs derived from `capabilities.ts`).
- [~] Unify tool-policy/dispatcher/orchestrator tool metadata (partial: orchestrator uses registry; dispatcher still separate).
- [x] Remove confirmed dead/duplicate files safely (removed `src/background/service-worker.ts`, `src/agent/orchestrator_patch.txt` after reference checks).
- [~] Add runtime schema validation for decisions/observations where missing (decision/action schemas added; not fully wired).
- [x] Compile/build passes.

## Milestone 3 — LLM-driven planner + decision contract
**Objective:** Model chooses next step via validated decision schema.

- [ ] Add decision schema/types (`CONTINUE/OBSERVE/NAVIGATE/EXTRACT/REPLAN/BACKTRACK/TRY_ALTERNATIVE/VERIFY/SAVE_FINDING/ASK_USER/COMPLETE/REJECT`).
- [ ] Implement initial LLM plan generation with schema validation + deterministic fallback.
- [ ] Implement replanning that preserves completed verified work.
- [ ] Intent classifier hardened for context-aware follow-ups and non-action research.
- [ ] Compile/build passes.

## Milestone 4 — Adaptive observe–act–evaluate loop
**Objective:** Replace sequential behavior with controlled adaptive loop.

- [ ] Extract orchestrator into controller/executor/observation/evaluation modules.
- [ ] One validated action per cycle; real result fed back to model.
- [ ] Post-action observation/reinspect rules enforced.
- [ ] Progress/no-progress detection uses real evidence.
- [ ] Compile/build passes.

## Milestone 5 — Recovery, backtracking, alternatives
**Objective:** Robust failure handling and strategy switching.

- [ ] Checkpoint/navigation/workflow backtracking implemented.
- [ ] Alternative strategy selection on failure (query/source/path/locator).
- [ ] Stale-ref/DOM-change recovery standardized.
- [ ] Bounded retries and clear terminal failures.
- [ ] Compile/build passes.

## Milestone 6 — Evidence, research synthesis, verification
**Objective:** Evidence-backed research/action outcomes.

- [ ] Research flow enforces finding capture with source/evidence.
- [ ] Verification/contradiction handling integrated into decisions.
- [ ] Final synthesis uses verified findings and states unknowns.
- [ ] Action completion requires verification evidence.
- [ ] Compile/build passes.

## Milestone 7 — Context optimization + performance + UI timeline
**Objective:** Lower latency/tokens while keeping intelligent decisions.

- [ ] Context pack builder (compact, relevant, goal-preserving).
- [ ] Observation delta/summarization; avoid full DOM/history resend.
- [ ] Metrics/debug counters (calls, tool time, observation size, retries).
- [ ] UI timeline shows goal/plan/current step/findings/strategy changes.
- [ ] Compile/build passes.

## Milestone 8 — Mode/session safety regressions
**Objective:** Confirm isolation and safety invariants.

- [ ] General Chat isolation verified (no mutating tools; toggle on/off behavior).
- [ ] Per-tab session isolation verified.
- [ ] Consequential approval gates verified.
- [ ] Restricted page/model error handling verified.
- [ ] Compile/build passes.

## Milestone 9 — Cleanup, tests, final docs
**Objective:** Clean maintainable codebase with regression coverage.

- [ ] Dead code/unused deps removed after reference checks.
- [ ] `ARCHITECTURE.md` / `DECISIONS.md` finalized.
- [ ] Unit tests added/passing for intent/policy/reducer/findings/decision schema.
- [ ] Manual acceptance scenarios recorded (see PLAN.md section 11/required tests).
- [ ] Final `npm run compile` + `npm run build` (+ tests) pass.

## Milestone 3 — LLM-driven planner + decision contract
**Objective:** Model chooses next step via validated decision schema.

- [~] Add decision schema/types (`CONTINUE/OBSERVE/NAVIGATE/EXTRACT/REPLAN/BACKTRACK/TRY_ALTERNATIVE/VERIFY/SAVE_FINDING/ASK_USER/COMPLETE/REJECT`) (schema/types added; runtime loop still tool-call based).
- [~] Implement initial LLM plan generation with schema validation + deterministic fallback (replanner added with schema validation/fallback; initial planner still deterministic template).
- [~] Implement replanning that preserves completed verified work (model-assisted replanner preserves completed steps).
- [x] Intent classifier hardened for context-aware follow-ups and non-action research.
- [x] Compile/build passes.

## Milestone 4 — Adaptive observe–act–evaluate loop
**Objective:** Replace sequential behavior with controlled adaptive loop.

- [~] Extract orchestrator into controller/executor/observation/evaluation modules (context-pack/state-store/replanner extracted; main loop still monolithic).
- [~] One validated action per cycle; real result fed back to model (tool results fed back; explicit decision object not yet enforced per turn).
- [~] Post-action observation/reinspect rules enforced (navigate/go_back/click nudge + state observation/action history added).
- [~] Progress/no-progress detection uses real evidence (fingerprint + repeated-failure replanning present).
- [x] Compile/build passes.

## Session log
### 2026-03-12 (audit + stabilization)
- Fixed missing `save_finding` execution in `src/agent/orchestrator.ts`.
- Fixed follow-up context loss: preserve previous task context and inject recent context; pass context into `classifyIntent`.
- Made intent heuristic/model prompt context-aware for deictic follow-ups.
- Verified: `npm run compile` PASS, `npm run build` PASS.
- Not done: runtime manual retest of reported YouTube follow-up flow; full re-engineering not started (docs-first gate).
- Next: continue Milestone 2-4 by wiring structured decision turn (model returns decision/action JSON), splitting orchestrator modules, and adding verification gates for research completion.

### 2026-03-12 (foundation refactor, in-progress)
- Confirmed D010: keep current sidepanel-close session clearing behavior.
- Removed dead duplicates: `src/background/service-worker.ts`, `src/agent/orchestrator_patch.txt`.
- Capability registry now emits tool defs (`src/agent/capabilities.ts`); orchestrator consumes registry defs and supports `select_radio`/`hover_element`.
- Added foundation modules: `src/agent/decision.ts`, `src/agent/state-store.ts`, `src/agent/context-pack.ts`, `src/agent/replanner.ts`; extended decision/action schemas/types.
- Added action history + richer decision recording hooks in orchestrator; model-assisted replanning fallback preserves completed steps.
- Wired adaptive context: model-assisted initial plan (`buildPlanWithModel`) + authoritative STATE UPDATE (`buildContextPack`) injected after inspect/actions.
- Added evidence gate: research/hybrid `done` is rejected if no findings/insufficient browsing evidence; synthesis adds unknowns/limitations when needed.
- Verified: `npm run compile` PASS, `npm run build` PASS.
- Remaining: make decision contract authoritative per turn (structured decision object), split orchestrator into controller/executor/evaluator/safety modules, stronger verification/backtracking checkpoints, UI timeline, and required runtime acceptance tests.

### 2026-03-12 (adaptive loop hardening)
- Extracted prompt/snapshot builder to `src/agent/prompt.ts`.
- Added stale-snapshot guard: after navigation/go_back/click-caused navigation, non-inspect tools are blocked until `inspect_page` (`src/agent/orchestrator.ts`).
- Research evidence gate prevents premature completion without findings/insufficient browsing.
- Added per-turn decision recording (OBSERVE/NAVIGATE/EXTRACT/etc.) and model-call counter in agent state.
- Sidepanel now shows plan/activity, last observation, findings, and recent decisions (`entrypoints/sidepanel/App.tsx`).
- Added anti-loop guards: block "copy full request into search field" for research; nudge when no findings after several actions.
- Verified: `npm run compile` PASS, `npm run build` PASS.
- Added `src/agent/decision-engine.ts` (pure guards: inspect-after-nav, research evidence sufficiency, pasted-instruction search guard, recovery hint).
- Extracted `src/agent/synthesis.ts` and `src/agent/safety.ts`; orchestrator wired to them.
- Added repeated-action signature guard + checkpoint-based recovery hints; evidence-gated done now suggests backtrack/alternate source.
- Added `scripts/agent-smoke.mjs` (node smoke checks) PASS.
- Split more logic out of orchestrator: `recovery.ts` (alternative-source suggestion), `executor.ts` (state update formatter), `decision-engine.ts decisionForTool`, `safety.ts needsApproval`.
- Orchestrator now uses checkpoint-aware recovery hints and alternative-source nudges when research is stuck/no-evidence.
- Verified: `npm run compile` PASS, `npm run build` PASS, `node scripts/agent-smoke.mjs` PASS, `node --test tests/agent-core.test.mjs` PASS.
- Added first-class auto-recovery branches in orchestrator: on repeated-fail and on "no findings after actions", WebPilot can auto-`navigate_to` a suggested relevant source (e.g. YouTube/GitHub), records recovery/checkpoint, marks snapshot stale, and forces re-inspect.
- Added `src/agent/evaluator.ts` and wired it into research completion gate (blocks done when evidence is insufficient / no saved findings).
- Added opened-result verification path: click-result marks `pendingVerification`; inspect scores page relevance (`looksRelevantToRequest`) and either requires evidence capture or instructs backtrack/alternate source; `save_finding` clears evidence-pending state.
- Fixed NO_PROGRESS race: both auto-recovery navigations now reset `noProgressCycles` on successful nav so strategy switches aren't killed by the no-progress budget.
- Added evaluator tests: `looksRelevantToRequest` + pending-verification gate in `canCompleteResearch` (tests/agent-core.test.mjs, now 5 tests).
- Split controller concerns out of orchestrator: `chat.ts` (message push), `task-control.ts` (cancel/pause/resume/answer/approval + askUser/requestApproval/waitWhilePaused), `provider-errors.ts` (status mapping + friendly errors), `task-state-factory.ts` (makeTask/makeAgentState). Orchestrator re-exports task-control (main.ts unchanged). Removed dead imports; orchestrator 795 -> 686 lines.
- Extracted `task-records.ts` (recordDecision/recordRecovery/markStepRunningForTool + consolidated `applyResultToPlan`), replacing the inline plan-step-tracking block. Orchestrator 686 -> 643 lines; removed more dead imports/inline duplication.
- Extracted `replan-controller.ts` (`maybeReplan`) and moved `failTask` into `task-control.ts`. Orchestrator 643 -> 596 lines; removed dead plan/replan imports.
- Extracted `completion.ts`: `checkResearchEvidence` (unified pending/insufficient done-gate returning structured error) + `composeFinalAnswer` (synthesis + Sources/Unknowns assembly). Done handler now delegates. Orchestrator 596 -> 579 lines; removed dead imports. Added 2 completion tests (now 7 total).
- Moved budget-exhaustion partial synthesis into `completion.ts finalizePartialResearch`; orchestrator turn-budget path simplified and `synthesizeResearchAnswer` import removed. Orchestrator 579 -> 574 lines.
- Extracted `research-monitor.ts` (`maybeAutoAdvanceResearch`): multi-findings nudge + no-evidence auto-source navigation, with explicit deps (recordDecision/recordRecovery/navigate/markStale/resetProgress). Orchestrator 574 -> 568 lines. Added research-monitor tests (now 8 total).
- Extracted `turn-context.ts` (`buildInitialMessages`): system prompt + session-context + validated-intent + plan into one pure builder. Orchestrator 568 -> 540 lines; removed dead imports. Added builder test (now 9 total).
- Extracted `task-router.ts` (`routeNonBrowserIntent`): general (direct answer) / clarification_required (ask + re-run) / unsupported routing returns `handled|reclarify|continue`. Orchestrator 540 -> 506 lines; removed `completeText` import.
- Added `completion.ts finalizePlainDone` (plain done status/plan/summary finalizer); orchestrator done-branch now delegates. Orchestrator 506 -> 502 lines.
- Controller/evaluator split milestone reached: orchestrator reduced from 795 -> 502 lines with cohesive modules (chat, task-control, task-records, task-state-factory, provider-errors, replan-controller, completion, research-monitor, turn-context, task-router, provider-errors, evaluator, decision-engine, recovery, synthesis, safety, executor, tool-runner, tool-policy).
- Added safety/tool-policy tests: approval gating (navigate/submit vs page_read/research/ask-off) and per-intent tool allow-list. Tests now 11 total (11 pass).
- Remaining: run manual acceptance scenarios in live Chrome (YouTube/Google, dynamic page, multi-site, form+approval, chat isolation, multi-tab isolation, failure stop, plan visibility).