# Workbench State of the Art

## 1. Executive summary

The Workbench’s core CREATE/REPAIR paths are connected: standalone Baseline and Multi-Agent runs, Human Review, stored-run replay, and the paired endpoint all have UI wiring. Paired execution has meaningful backend safeguards and V5/Analytics validation; its mocked integration test crosses the confirmation component, request adapter, Fastify route, persistence, and pairing report.

The implementation is **substantially implemented, with important presentation gaps**. Before treating the Workbench as ready for a mixed Python/Java research campaign, address the missing runtime breakdown in Analytics and expose paired-copy cleanup status. Several smaller, confirmed UI consistency/accessibility issues are listed below. No code change, build, test, or experiment was made/run for this read-only audit.

## 2. Current architecture

- [client/src/App.tsx](client/src/App.tsx) owns task/configuration state, standalone execution and SSE handling, replay, human finalization, paired confirmation/results, and top-level view selection. Baseline and Multi-Agent execution buttons call the existing standalone execution path with separate modes.
- Task configuration includes repository, task/category, prompt, target/test manifests, and benchmark preset selection. The preset control is explicitly labelled “Python benchmark preset”; Java remains available through runtime settings rather than that preset selector.
- [client/src/utils/runtimeSettings.ts](client/src/utils/runtimeSettings.ts) and [client/src/components/SettingsModal.tsx](client/src/components/SettingsModal.tsx) expose Python/pytest and Java/Maven/JUnit for new runs. TypeScript/Jest remains in the profile type and historical presentation, but is not selectable and `runtimeRequest` rejects it.
- [client/src/components/BaselineRunningView.tsx](client/src/components/BaselineRunningView.tsx), [client/src/components/BaselineTerminalView.tsx](client/src/components/BaselineTerminalView.tsx), and [client/src/components/MultiAgentRunView.tsx](client/src/components/MultiAgentRunView.tsx) render strategy-specific running and terminal evidence. Infrastructure errors use a shared summary with strategy context.
- [client/src/components/PatchWorkspace.tsx](client/src/components/PatchWorkspace.tsx) supplies file navigation, patch comparison, read-only test files, and Human Override editing. [client/src/utils/humanEdit.ts](client/src/utils/humanEdit.ts) and App eligibility checks restrict edits/finalization to eligible terminal candidates, the latest iteration, target files, and unfinalized live sessions. Override verification and approval are explicitly a combined action; per-stage override progress is not exposed.
- [client/src/components/StoredRuns.tsx](client/src/components/StoredRuns.tsx), [client/src/components/RunDetails.tsx](client/src/components/RunDetails.tsx), and [client/src/utils/history.ts](client/src/utils/history.ts) implement stored-run loading, read-only inspection, V5 provenance, and replay.

## 3. Feature completeness matrix

| Feature | Status | Evidence / limit |
|---|---|---|
| Workbench states and navigation | IMPLEMENTED | App selects configuration, Baseline, Multi-Agent, infrastructure, Human Review, Analytics, and replay views. |
| Task, category, runtime, model, and oracle configuration | IMPLEMENTED | Request construction reuses current task/settings; Python sends explicit build/test configuration and Java uses backend-derived configuration. The benchmark preset selector is Python-specific. |
| Standalone Baseline and Multi-Agent | IMPLEMENTED | Separate buttons preserve the existing `/execute` path and mode selection. Baseline is Coder-only; Multi-Agent is the Coder/Reviewer/Self-Refinement path. |
| Live and terminal evidence | PARTIAL | Structured phases/oracle results are shown without inferring verdicts from logs. Baseline’s live Candidate pipeline marker does not reflect its separately displayed candidate patch (finding 1). |
| Patch Workspace and Human Review | IMPLEMENTED | Target-only override editing and finalization guards are wired; unavailable override-stage evidence is labelled rather than fabricated. File-selection state has an accessibility gap (finding 6). |
| Paired execution | PARTIAL | Confirmation, server authorization, isolated-copy orchestration, V5 artifacts, pair validation, outcomes, and artifact-opening actions are connected. Cleanup visibility, a preparation-failure status mismatch, and stale result context remain (findings 2–4). |
| Stored runs and replay | IMPLEMENTED | History handles loading/error/empty/partial-artifact states; inspection is read-only and replay is guarded. |
| Research Analytics | PARTIAL | Category/model filters, strategy views, oracle sections, V5 authoritative pairing, and explicit legacy V1–V4 separation exist. Runtime/language stratification is unavailable (finding 5). |
| Responsive/accessibility behavior | PARTIAL | CSS includes focus-visible styling, reduced-motion handling, and responsive breakpoints; focused frontend tests cover some semantics and paired narrow-layout rules. No browser/keyboard validation was run in this audit. |

## 4. Baseline vs Multi-Agent parity

- **RUNNING:** Separate views preserve strategy composition. Both report macro-phase and observed telemetry conservatively. Multi-Agent includes its Refinement step; Baseline does not. Baseline displays a live candidate patch when available, but its pipeline step remains “Not observed.”
- **CONVERGED / UNRESOLVED / FAILED:** Both terminal views show autonomous outcome separately from Human finalization, structured oracle evidence, patch evidence, telemetry, logs, and advanced details. Multi-Agent retains its Refinement semantics; Baseline uses its own single-agent pipeline.
- **INFRASTRUCTURE_ERROR:** App routes either strategy to the shared `InfrastructureErrorSummary` and common evidence layout. It displays strategy context and failure/rollback information, but not the dedicated Baseline/Multi-Agent pipeline presentation. No evidence found that it converts infrastructure failure into an autonomous failure or success.
- **Human Review:** Both strategies use the same guarded workspace and finalization actions. Human approval does not overwrite the autonomous outcome; candidate and override patches remain distinct.
- Strategy composition is independently checked by the paired orchestrator: Baseline artifacts must have no Reviewer invocations; Multi-Agent artifacts must have observed Reviewer invocations. No Baseline/Multi-Agent algorithm change is indicated by the UI.

## 5. Paired Execution integration

The current path is:

1. App validates task ID, repository, prompt, target/test manifests, and target/test overlap; it builds an immutable request from current runtime/model/oracle settings and requires an explicit disposable-source acknowledgement.
2. `POST /api/tasks/:id/execute-paired` in [src/server/app.ts](src/server/app.ts) resolves the source path and checks it against the server-controlled `PAIRED_EXECUTION_APPROVED_REPOSITORIES` allowlist. The client acknowledgement is not authorization.
3. [src/experiments/PairedRepositoryPreparation.ts](src/experiments/PairedRepositoryPreparation.ts) requires a clean Git source under the repository gate, snapshots tracked bytes/paths and HEAD, creates independent copies, verifies equivalence, and tracks owned paths for quarantine-aware cleanup.
4. [src/experiments/PairedExecutionOrchestrator.ts](src/experiments/PairedExecutionOrchestrator.ts) executes Baseline first and Multi-Agent second, plans shared experiment/replicate/block IDs with treatment orders 1 and 2, reads two separate persisted V5 artifacts, and verifies run identity, mode, task/category, initial snapshot, model/runtime/configuration, and strategy evidence.
5. The orchestrator requires the authoritative Analytics pair to be complete and comparable before returning `COMPLETE`. [src/analytics/AuthoritativePairing.ts](src/analytics/AuthoritativePairing.ts) and [src/analytics/PairedAnalytics.ts](src/analytics/PairedAnalytics.ts) separately represent incomplete, duplicate, mismatched, non-comparable, and eligible pairs; pair completion is not convergence.
6. [client/src/components/PairedExecutionPanel.tsx](client/src/components/PairedExecutionPanel.tsx) presents pair status, treatment outcomes, run IDs, identity, failure text, and individual artifact actions.

`tests/PairedExecutionEndToEnd.test.ts` verifies the mocked route-to-storage-to-Analytics chain and confirmation component behavior, including shared identity, treatment order, V5 artifacts, and pair eligibility. It does **not** mount the complete App in a browser; call it cross-layer integration coverage, not browser-level Workbench E2E.

## 6. Research Analytics assessment

- [client/src/components/AnalyticsView.tsx](client/src/components/AnalyticsView.tsx) concurrently loads summary/history with abort handling and exposes Overview, Performance, Efficiency, Oracles, and Runs, plus loading/error/empty/partial-history notices.
- Category filtering distinguishes REPAIR/CREATE; mode presentation distinguishes Baseline/Multi-Agent. Oracle metrics display PASS, FAIL, execution errors, blocked, and unavailable states without treating missing observations as zero.
- V5 authoritative pairs are presented in Overview’s additional evidence and Performance. The separate convenience-pair selector is explicitly restricted to legacy V1–V4. Pairing presentation reports exclusions, denominators, treatment order, and observed differences without causal claims.
- V5 artifact inspection exposes runtime/configuration and provenance, but aggregate summaries and the run list do not expose runtime/language. [client/src/components/RunListControls.tsx](client/src/components/RunListControls.tsx) explicitly disables Runtime because the history payload lacks it. Therefore global descriptive metrics can combine Python and Java runs, and users cannot filter/group them by experimental language. This does not invalidate an individually verified pair, but it weakens cross-run interpretation.

## 7. Confirmed defects and gaps

1. **P2 — Live Baseline Candidate marker contradicts displayed evidence.** In [client/src/components/BaselineRunningView.tsx](client/src/components/BaselineRunningView.tsx), the pipeline Candidate tone is hard-coded `unobserved`, while `hasCandidate` renders “Candidate patch observed” and the patch. `tests/PostAcceptanceFrontend.test.ts` checks the live patch but the pipeline assertions retain Candidate as unobserved. Derive the marker from the same structured candidate evidence and test the combined state.
2. **P1 — Cleanup outcome is discarded by the Workbench.** The paired route returns `cleanup` and can return retained-copy paths; `PairedExecutionView` in [client/src/utils/pairedExecution.ts](client/src/utils/pairedExecution.ts) does not parse them, and [client/src/components/PairedExecutionPanel.tsx](client/src/components/PairedExecutionPanel.tsx) does not display them. Thus a pair can correctly be `COMPLETE` while cleanup is `RETAINED`, with no UI warning. Preserve pair status separately from cleanup status and surface cleanup failures/retained-copy evidence.
3. **P2 — Paired result can become stale beside edited task configuration.** App’s task-field changes call `resetExecutionState`, but that reset does not clear or relabel `pairedResult`; the panel remains rendered whenever that result exists. Editing task/repository/runtime after a pair can leave the prior pair beside new configuration. Clear the result on relevant edits or retain and display the exact request/task snapshot that produced it.
4. **P2 — Preparation failure status differs between backend and UI.** The paired route returns HTTP 409 with `pairStatus: "INCOMPLETE"` when preparation throws. `requestPairedExecution` only accepts `INCOMPLETE` when `response.ok`; it otherwise normalizes the response to `FAILED` and loses the failure phase. Align the status contract and add a focused 409 test.
5. **P1 — Analytics cannot stratify by runtime/language.** The UI offers no runtime filter in aggregate Analytics, and the Runs runtime filter is explicitly disabled. Add runtime identity to history summaries and provide runtime/language grouping/filtering before interpreting mixed Python/Java aggregates.
6. **P2 — Workspace file selection does not announce selection state.** The non-Human-Review file buttons in [client/src/components/PatchWorkspace.tsx](client/src/components/PatchWorkspace.tsx) style the selected file but expose no `aria-pressed`/equivalent selected state. Add an accessible selected-state attribute and a keyboard/screen-reader assertion.

## 8. Unverified risks

- **Monaco lifecycle:** [client/src/components/InteractiveDiffViewer.tsx](client/src/components/InteractiveDiffViewer.tsx) disposes its content listener and editor models on unmount; file changes key the editor and trigger remounts. The inspected code has explicit cleanup, but this audit did not exercise rapid file switching, replay transitions, or repeated Human Review mounts in a browser. Treat lifecycle regression as unverified, not a confirmed leak.
- **Standalone repository targeting:** The Workbench starts with developer-specific repository/task defaults, and standalone Baseline/Multi-Agent buttons do not use the paired endpoint’s approved-source allowlist. The standalone route still applies repository-path/quarantine gates, but the paired allowlist does not authorize or constrain those standalone requests. Keep experimental paired campaigns on the paired action and replace environment-specific defaults with neutral/user-selected values as a separate UX task.
- Responsive rules exist across [client/src/workbench.css](client/src/workbench.css), including narrow paired-result layout, but visual behavior at actual viewport sizes was not verified here.

## 9. Remaining Workbench roadmap

1. Expose cleanup status independently of pair status, including retained-copy/failure information.
2. Add runtime/language dimension to Analytics history and aggregate filtering/grouping.
3. Fix live Candidate evidence state and paired-result context/status handling.
4. Add accessible selected-state semantics to workspace file navigation.
5. Add browser-level checks for paired confirmation through App state, narrow layouts, keyboard use, and Monaco mount/unmount transitions.
6. Consider Java benchmark presets if curated Java tasks are part of the planned campaign; current preset control is Python-labelled while Java is manually configurable.

## 10. Recommended next implementation batch and worktree

Recommended next batch: a narrow **paired-result integrity** change covering findings 2–4: preserve and display cleanup evidence, keep backend/client status semantics aligned for HTTP 409, and prevent old results from appearing to describe edited configuration. Add focused mocked tests for each branch. Address runtime stratification before analyzing mixed-language aggregate outcomes.

Worktree inspection occurred before creating this report: `git status` showed 184 existing entries (86 tracked modifications and 98 untracked files), including App/Analytics/backend changes, paired components/orchestrator/preparation, tests, CSS, and README. Those changes were preserved. Git also emitted LF-to-CRLF warnings for modified files. No unrelated Jest failures were investigated; no tests/builds/experiments were run.
