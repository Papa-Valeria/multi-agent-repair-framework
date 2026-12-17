import { afterAll, afterEach, beforeAll, describe, expect, it, jest } from '@jest/globals';
import React from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { RunSummary, AggregatedMetricsReport } from '../src/types/analytics.js';
import type { StoredRunV5 } from '../src/types/experimentV5.js';
import type { editor } from 'monaco-editor';
import { DEFAULT_SETTINGS, MODEL_PRESETS, CREATE_HELP, runtimeRequest, settingsReducer, settingsError,
  type SettingsState } from '../client/src/utils/runtimeSettings.js';
import { fetchHistory, fetchStoredRun, historyState } from '../client/src/utils/history.js';
import { humanReadOnlyReason, pendingHumanFiles, updateHumanDrafts } from '../client/src/utils/humanEdit.js';
import { SettingsModal } from '../client/src/components/SettingsModal.js';
import { HistoryNotice } from '../client/src/components/HistoryNotice.js';
import { StoredInspection, StoredRunList } from '../client/src/components/StoredRuns.js';
import { StoredRunDetails } from '../client/src/components/RunDetails.js';
import { TelemetryHUD } from '../client/src/components/TelemetryHUD.js';
import { BaselineRunningView } from '../client/src/components/BaselineRunningView.js';
import { BaselineTerminalView } from '../client/src/components/BaselineTerminalView.js';
import { MultiAgentRunView } from '../client/src/components/MultiAgentRunView.js';
import { ActionToolbar } from '../client/src/components/ActionToolbar.js';
import type { IterationRecord, WorkbenchSessionState } from '../src/types/domain.js';
import { replayPresentation } from '../client/src/utils/semanticDisplay.js';
import { createPlannedExecution, fastify, type PlannedExecution } from './helpers/PlannedV5Execution.js';
import type { WorkspaceFile } from '../client/src/types.js';
import { DEFAULT_RUN_FILTERS, visibleRuns } from '../client/src/utils/runList.js';
import { ModalFrame } from '../client/src/components/ModalFrame.js';
import { AnalyticsNavigation, ResearchOverview, EfficiencyMetrics, OracleMetrics, StrategyComparison } from '../client/src/components/ResearchSections.js';

const render = (element: React.ReactElement) => renderToStaticMarkup(element);
const noop = () => {};
const initial: SettingsState = { applied: DEFAULT_SETTINGS, draft: null, error: null };
const target: WorkspaceFile = { path: 'src/target.js', role: 'TARGET', status: 'UNCHANGED', originalContent: 'original', modifiedContent: 'original' };
const testFile: WorkspaceFile = { ...target, path: 'tests/target.test.js', role: 'TEST' };
jest.unstable_mockModule('../client/src/workbench.css', () => ({}));
jest.unstable_mockModule('@monaco-editor/react', () => ({
  DiffEditor: ({ options }: { options: Pick<editor.IDiffEditorConstructionOptions,
    'readOnly' | 'renderSideBySide' | 'useInlineViewWhenSpaceIsLimited'> }) =>
    React.createElement('div', { 'data-editor-read-only': String(options.readOnly),
      'data-editor-side-by-side': String(options.renderSideBySide),
      'data-editor-inline-fallback': String(options.useInlineViewWhenSpaceIsLimited) })
}));

describe('Post-acceptance frontend settings and request contract', () => {
  const unavailableUsage = { promptTokens: null, completionTokens: null, tokenUsageAvailable: false, inferenceDurationMs: 0 };
  const terminalSession: WorkbenchSessionState = {
    taskId: 'observed-terminal-task', issueSpec: 'Existing instructions', category: 'REPAIR',
    status: 'CONVERGED', autonomousStatus: 'CONVERGED', finalizationStatus: 'NOT_FINALIZED',
    candidateVerified: true, autonomousRunSucceeded: true, targetFiles: ['target.ts'], testFiles: ['target.test.ts'],
    currentIteration: 999, maxIterations: 999, iterations: [],
    cumulativeTelemetry: { ...unavailableUsage, oracleDurationMs: null, oracleDurationAvailable: false,
      totalDurationMs: 0, orchestrationOverheadMs: 0, agentUsage: { CODER: unavailableUsage, REVIEWER: unavailableUsage } }
  };
  it('presents a recorded infrastructure rollback failure without inferring operation or quarantine', async () => {
    const { InfrastructureErrorSummary } = await import('../client/src/App.js');
    const message = 'Rollback failed.\nPermission denied removing src/main/java/smoke.';
    const html = render(React.createElement(InfrastructureErrorSummary, {
      session: {
        ...terminalSession, status: 'INFRASTRUCTURE_ERROR', autonomousStatus: 'INFRASTRUCTURE_ERROR',
        failure: { phase: 'ROLLBACK', category: 'ROLLBACK_FAILURE', message, recoverable: false },
        rollbackResult: { status: 'FAILED', initialHead: 'head', repositoryClean: true,
          workingTreeStatus: '', message: 'git clean -fd failed' }
      },
      taskId: 'unrecorded-task', repoPath: 'fixture', strategy: 'Baseline (Single-Agent)', runtime: 'Java / Maven / JUnit 5'
    }));
    expect(html).toContain('>INFRASTRUCTURE_ERROR</span>');
    expect(html).toContain('<dt>Error category</dt><dd>ROLLBACK_FAILURE</dd>');
    expect(html).toContain('<dt>Failed phase</dt><dd>ROLLBACK</dd>');
    expect(html).toContain(message);
    expect(html).toContain('<dt>Rollback result</dt><dd>FAILED');
    expect(html).toContain('git clean -fd failed');
    expect(html).toContain('<dt>Failed operation</dt><dd>Not reported</dd>');
    expect(html).toContain('<dt>Quarantine status</dt><dd>Not reported</dd>');
    expect(html).toContain('<dt>Task ID</dt><dd>observed-terminal-task</dd>');
    expect(html).not.toContain('unrecorded-task');
  });
  it('distinguishes an execution request error without a session from a recorded infrastructure outcome', async () => {
    const { InfrastructureErrorSummary } = await import('../client/src/App.js');
    const context = { taskId: 'requested-task', repoPath: 'fixture', strategy: null, runtime: undefined };
    const html = render(React.createElement(InfrastructureErrorSummary, {
      ...context, session: null, requestMessage: 'HTTP 500: execution response unavailable', onDismiss: noop
    }));
    expect(html).toContain('>No recorded run outcome</span>');
    expect(html).toContain('HTTP 500: execution response unavailable');
    expect(html).not.toContain('INFRASTRUCTURE_ERROR');
    expect(html).not.toContain('Human finalization');
    const incomplete = render(React.createElement(InfrastructureErrorSummary, {
      ...context, session: { ...terminalSession, status: 'INFRASTRUCTURE_ERROR', autonomousStatus: 'INFRASTRUCTURE_ERROR' }
    }));
    for (const label of ['Error category', 'Failed phase', 'Rollback result', 'Quarantine status']) {
      expect(incomplete).toContain(`<dt>${label}</dt><dd>Not reported</dd>`);
    }
  });
  const multiAgentProps = {
    taskId: terminalSession.taskId, repoPath: 'actual-multi-agent-repository', category: 'REPAIR' as const,
    targetFiles: terminalSession.targetFiles, testFiles: terminalSession.testFiles, settings: DEFAULT_SETTINGS,
    livePhase: null, summary: undefined, record: undefined, artifactCandidate: undefined,
    workspaceAvailable: false, patchSection: null, humanActions: null, advancedDetails: null,
    logs: ['[Oracle] BUILD_SYNTAX: completato', '[FSM] Iteration 2/3 CONVERGED', '[Telemetry] 4000 tokens; 100 seconds']
  };
  it('attributes stored Candidate evidence only to the uniquely linked selected autonomous record', async () => {
    const { hasSelectedAutonomousCandidate } = await import('../client/src/App.js');
    const selected = { ...multiAgentRecord, iteration: 4, patchDiff: '', isApplicable: false };
    const decision: StoredRunV5['semanticIterations'][number]['decision'] = {
      valid: false, converged: false, shouldRefine: false, hasExecutionError: false, hasRequiredUnavailable: false,
      hasInvariantViolation: false, hasBlockedResults: false, missingRequiredOracles: [], duplicateOracles: [],
      requirementMismatches: [], requiredFailureOracles: [], requiredExecutionErrorOracles: [],
      requiredUnavailableOracles: [], blockedOracles: []
    };
    const link = { semanticIteration: 1, semanticIterationTarget: 1, verifiedIteration: 4, candidateOrdinal: 2,
      oracleObservations: [], decision };
    const candidate: StoredRunV5['candidates'][number] = {
      candidateOrdinal: 2, semanticIterationTarget: 1, coderInvocationId: 'selected',
      applicability: { status: 'FAIL', reason: 'Rejected' },
      patch: { rawPatch: 'selected autonomous patch', rawPatchHash: 'raw-hash', normalizedPatch: null,
        normalizedPatchHash: null, normalization: 'NONE', structuralViolations: [], appliedPatch: null,
        appliedPatchHash: null, applyMode: 'NOT_APPLICABLE', finalAutonomousVerifiedPatchHash: null, humanOverride: null }
    };
    const artifact = {
      metadata: { runId: 'selected-run', taskId: 'same-task', category: 'REPAIR', mode: 'BASELINE', status: 'FAILED',
        timestamp: '2026-01-01', inferenceTimeoutMs: 1000 } as const,
      semanticIterations: [link], candidates: [candidate, { ...candidate, candidateOrdinal: 8 }]
    };
    const observed = (record = selected, runId = 'selected-run', stored = artifact) =>
      hasSelectedAutonomousCandidate(record, runId, stored);
    expect(observed()).toBe(true);
    expect(observed({ ...selected, iteration: 1 })).toBe(false);
    expect(observed(selected, 'other-run')).toBe(false);
    expect(observed(selected, 'selected-run', { ...artifact, semanticIterations: [] })).toBe(false);
    expect(observed(selected, 'selected-run', {
      ...artifact, semanticIterations: [link, { ...link, candidateOrdinal: 8 }]
    })).toBe(false);
    expect(observed(selected, 'selected-run', {
      ...artifact, candidates: [{ ...candidate, patch: { ...candidate.patch, rawPatch: ' ',
        appliedPatch: 'applied', humanOverride: { patch: 'human', patchHash: 'human-hash' } } }, artifact.candidates[1]!]
    })).toBe(false);
    expect(hasSelectedAutonomousCandidate(undefined, 'selected-run', artifact)).toBe(false);
  });
  it.each(['CONVERGED', 'UNRESOLVED', 'FAILED'] as const)(
    'shows only generated selected Candidate evidence for terminal %s', async (outcome) => {
      const { hasSelectedAutonomousCandidate } = await import('../client/src/App.js');
      const session = { ...terminalSession, runId: 'selected-run', status: outcome, autonomousStatus: outcome,
        isHumanAugmented: true, finalPatch: 'Human-only final patch' };
      for (const record of [undefined, ...['', ' \n ', 'autonomous patch'].map((patchDiff) => ({
        ...multiAgentRecord, patchDiff, isApplicable: false,
        verification: { ...multiAgentRecord.verification, oracleResults: [{
          oracle: 'APPLICABILITY' as const, status: 'FAIL' as const, required: true, durationMs: 0,
          summary: 'Patch rejected', evidence: { applyMode: 'NOT_APPLICABLE' as const }
        }] }
      }))]) {
        const candidateObserved = hasSelectedAutonomousCandidate(record, session.runId, undefined);
        const props = { ...multiAgentProps, session, record, candidateObserved, inspectionObserved: true };
        for (const view of [
          React.createElement(BaselineTerminalView, { ...props, outcome }),
          React.createElement(MultiAgentRunView, { ...props, state: outcome })
        ]) {
          const pipeline = render(view).split('aria-label="Execution pipeline"')[1]?.split('</ol>')[0];
          const [inspection, candidate, applicability] = pipeline?.split('</li>') ?? [];
          expect(inspection).toContain('data-state="observed"');
          const generated = record?.patchDiff === 'autonomous patch';
          expect(candidate).toContain(`data-state="${generated ? 'observed' : 'unobserved'}"`);
          expect(candidate).toContain(`>${generated ? 'Observed' : 'Not observed'}</span>`);
          if (record) expect(applicability).toContain('data-state="failed"');
        }
      }
    }
  );
  it.each(['CONVERGED', 'UNRESOLVED', 'FAILED'] as const)(
    'changes only the terminal Inspection step for attributed %s evidence', (outcome) => {
      const session = { ...terminalSession, runId: 'recorded-run', status: outcome, autonomousStatus: outcome };
      for (const strategy of ['Baseline', 'Multi-Agent']) {
        const pipeline = (inspectionObserved: boolean) => {
          const props = { ...multiAgentProps, session, inspectionObserved };
          const html = render(strategy === 'Baseline'
            ? React.createElement(BaselineTerminalView, { ...props, outcome })
            : React.createElement(MultiAgentRunView, { ...props, state: outcome }));
          return html.split('aria-label="Execution pipeline"')[1]?.split('</ol>')[0]?.split('<ol')[1];
        };
        const without = pipeline(false);
        const withObservation = pipeline(true);
        expect(without).toMatch(/data-state="unobserved"[^>]*>.*?<strong>Inspection<\/strong>[\s\S]*?>Not observed<\/span><\/li>/);
        expect(withObservation).toMatch(/data-state="observed"[^>]*>.*?<strong>Inspection<\/strong>[\s\S]*?>Observed<\/span><\/li>/);
        expect(withObservation?.split('</li>').slice(1)).toEqual(without?.split('</li>').slice(1));
      }
    }
  );
  it('does not use terminal Inspection evidence in the Multi-Agent running pipeline', () => {
    const renderRunning = (inspectionObserved: boolean) => render(React.createElement(MultiAgentRunView, {
      ...multiAgentProps, state: 'RUNNING', session: null, livePhase: 'INSPECTION', inspectionObserved
    }));
    expect(renderRunning(true)).toBe(renderRunning(false));
  });
  it.each(['RUNNING', 'CONVERGED', 'UNRESOLVED', 'FAILED'] as const)(
    'renders Multi-Agent %s using only structured observations and separate iteration meanings', (state) => {
      const html = render(React.createElement(MultiAgentRunView, { ...multiAgentProps, state,
        session: state === 'RUNNING' ? null : { ...terminalSession, status: state, autonomousStatus: state,
          terminationReason: 'Observed multi-agent termination',
          ...(state === 'FAILED' ? { failure: { phase: 'EVALUATION' as const, category: 'ORACLE_EXECUTION_FAILURE' as const,
            message: 'Observed multi-agent failure', oracle: 'SEMGREP' as const, recoverable: false } } : {}) } }));
      const pipeline = html.split('aria-label="Execution pipeline"')[1]?.split('</ol>')[0];
      expect(pipeline?.match(/data-state="unobserved"/g)).toHaveLength(7);
      expect([...(pipeline ?? '').matchAll(/<li data-state="unobserved"><span class="ma-step-marker pipeline-marker"[^>]*><\/span><strong>([^<]+)<\/strong>/g)]
        .map((match) => match[1])).toEqual(['Inspection', 'Candidate', 'Applicability', 'Build', 'Semgrep', 'Functional Test', 'Refinement']);
      const legend = html.split('aria-label="Pipeline status legend"')[1]?.split('</ul>')[0] ?? '';
      expect([...legend.matchAll(/<i data-state="([^"]+)" class="pipeline-marker"[^>]*>.*?<\/i>([^<]+)/g)]
        .map((match) => [match[1], match[2]])).toEqual([
        ['completed', 'Completed'], ...(state === 'RUNNING' ? [['current', 'Current']] : []),
        ['unobserved', 'Not observed'], ['failed', 'Failed'], ['blocked', 'Blocked']
      ]);
      expect(pipeline).not.toContain('data-state="completed"');
      expect(pipeline).not.toContain('data-state="failed"');
      expect(html).toContain('Refinement');
      expect(html).not.toContain('Complete</strong>');
      const advancedDetails = /<details\b[^>]*\sclass="(?:[^"\s]+\s+)*ma-advanced(?=\s|")[^"]*"[^>]*>/;
      expect(html).toMatch(advancedDetails);
      const [beforeAdvanced, afterAdvanced = ''] = html.split(advancedDetails);
      if (state === 'CONVERGED') {
        const namedDisclosure = /<details\b[^>]*><summary>Execution log<\/summary>/g;
        const terminalLogCard = /<details\b[^>]*\sclass="(?:[^"\s]+\s+)*terminal-log-card(?=\s|")[^"]*"[^>]*>/g;
        expect([...html.matchAll(namedDisclosure)]).toHaveLength(1);
        expect([...html.matchAll(terminalLogCard)]).toHaveLength(1);
        expect(beforeAdvanced).not.toMatch(terminalLogCard);
        const logDisclosure = afterAdvanced.split(namedDisclosure)[1] ?? '';
        const logCard = logDisclosure.match(new RegExp(`^(${terminalLogCard.source}[\\s\\S]*?</details>)</details>`))?.[1];
        expect(logCard).toBeDefined();
        const logRows = logCard?.split(/<div\b[^>]*\sclass="(?:[^"\s]+\s+)*terminal-log-rows(?=\s|")[^"]*"[^>]*>/)[1] ?? '';
        expect([...logRows.matchAll(/<div\b[^>]*>([^<]*)<\/div>/g)].map((match) => match[1]))
          .toEqual(multiAgentProps.logs);
        expect(logCard).not.toMatch(/<(?:input|textarea|select)\b|\brole="textbox"|\bcontenteditable(?:="(?:true|plaintext-only|)")?(?=[\s>])/i);
      } else if (state === 'RUNNING') {
        expect(afterAdvanced).toContain('baseline-log-card');
      } else {
        expect(afterAdvanced).toContain('terminal-log-card');
      }
      const telemetry = html.split('class="ma-card ma-telemetry"')[1]?.split('</section>')[0];
      expect(telemetry).toContain('<dt>Total tokens</dt><dd>—</dd>');
      expect(html).not.toContain('4,000 tokens');
      if (state === 'RUNNING') {
        expect(html).toContain('<dt>Iteration progress</dt><dd title="—">—</dd>');
        expect(telemetry).toContain('<dt>Inference time</dt><dd>—</dd>');
        expect(html).toContain('Human finalization');
        expect(html).toContain('Available after autonomous execution completes');
        expect(html).toContain('No candidate patch observed.');
      } else {
        expect(html).toContain('<dt>Iteration progress</dt><dd title="999 / 999">999 / 999</dd>');
        expect(telemetry).toContain('<dt>Semantic iterations</dt><dd>—</dd>');
        expect(html).toContain(`<h2>Autonomous outcome</h2><strong>${state}</strong>`);
        expect(html).toContain('<dt>Completed</dt><dd title="—">—</dd>');
        if (state === 'FAILED') expect(html).toContain('Observed multi-agent failure');
      }
    });
  it('keeps Multi-Agent Evaluation a macro-phase, shows observed Refinement as current and ignores stale terminal data while Running', () => {
    for (const livePhase of ['EVALUATION', 'REFINEMENT'] as const) {
      const html = render(React.createElement(MultiAgentRunView, { ...multiAgentProps, state: 'RUNNING',
        session: { ...terminalSession, finalPatch: 'stale-terminal-patch' }, livePhase }));
      const pipeline = html.split('aria-label="Execution pipeline"')[1]?.split('</ol>')[0];
      if (livePhase === 'EVALUATION') {
        expect(pipeline?.match(/data-state="unobserved"/g)).toHaveLength(7);
        expect(pipeline).not.toContain('data-state="current"');
        expect(html).toContain('Current phase: Evaluation.');
      } else {
        expect(pipeline?.match(/data-state="unobserved"/g)).toHaveLength(6);
        expect(pipeline?.match(/data-state="current"/g)).toHaveLength(1);
        expect(pipeline).toContain('<strong>Refinement</strong>');
      }
      expect(html).not.toContain('stale-terminal-patch');
      expect(html).not.toContain('999 / 999');
    }
  });
  const multiAgentRecord: IterationRecord = {
    iteration: 1, patchDiff: 'selected-multi-agent-patch', patchHash: 'selected-hash',
    isApplicable: true, applyMode: 'GIT', telemetry: terminalSession.cumulativeTelemetry,
    verification: { verified: false, sastFindings: [], oracleResults: [
      { oracle: 'BUILD_SYNTAX', status: 'PASS', required: true, durationMs: 0, summary: 'Selected build observation',
        evidence: { command: 'python', args: [], cwd: 'fixture', timeoutMs: 1000, envAllowList: [], exitCode: 0,
          timedOut: false, stdout: '', stderr: '', stdoutTruncated: false, stderrTruncated: false } }
    ], testReport: { oracleStatus: 'NOT_AVAILABLE', command: null, args: [], cwd: null, timeoutMs: null,
      envAllowList: [], oracleFilesExecuted: [], implicitDiscoveryUsed: false, expectedExitPolicy: null, exitCode: null,
      suitePassed: false, timedOut: false, oracleFailed: false, totalTests: 0, passedTests: 0, failedTests: 0,
      skippedTests: 0, xfailedTests: 0, xpassedTests: 0, errorTests: 0, passRate: 0, durationMs: 0, failureDetails: [],
      stdout: '', stderr: '', stdoutTruncated: false, stderrTruncated: false, executionDurationMs: 0 } }
  };
  it('scopes Multi-Agent patch and Oracle results to selected history, not final patch, latest candidate or failure phase', () => {
    const html = render(React.createElement(MultiAgentRunView, { ...multiAgentProps, state: 'FAILED',
      session: { ...terminalSession, status: 'FAILED', autonomousStatus: 'FAILED', iterations: [multiAgentRecord],
        finalPatch: 'later-final-patch', failure: { phase: 'EVALUATION', category: 'ORACLE_EXECUTION_FAILURE',
          oracle: 'SEMGREP', message: 'Later execution failure', recoverable: false } }, record: multiAgentRecord,
      artifactCandidate: { candidateOrdinal: 2, semanticIterationTarget: 2, coderInvocationId: 'later-coder',
        applicability: { status: 'FAIL', reason: 'Later rejection' }, patch: { rawPatch: 'later-candidate-patch',
          rawPatchHash: 'later-hash', normalizedPatch: null, normalizedPatchHash: null, normalization: 'NONE',
          structuralViolations: [], appliedPatch: null, appliedPatchHash: null, applyMode: 'NOT_APPLICABLE',
          finalAutonomousVerifiedPatchHash: null, humanOverride: null } } }));
    expect(html).toContain('selected-multi-agent-patch');
    expect(html).not.toContain('later-candidate-patch');
    expect(html).not.toContain('later-final-patch');
    const pipeline = html.split('aria-label="Execution pipeline"')[1]?.split('</ol>')[0];
    expect(pipeline?.match(/data-state="completed"/g)).toHaveLength(1);
    expect(pipeline?.match(/data-state="unobserved"/g)).toHaveLength(6);
    expect(pipeline).not.toContain('data-state="failed"');
  });
  it('keeps a Multi-Agent non-applicable raw artifact separate from the guarded workspace without deriving gates', () => {
    const html = render(React.createElement(MultiAgentRunView, { ...multiAgentProps, state: 'FAILED',
      session: { ...terminalSession, status: 'FAILED', autonomousStatus: 'FAILED' },
      workspaceAvailable: true, patchSection: React.createElement('details', { 'data-workspace-sentinel': true },
        React.createElement('summary', null, 'Existing guarded workspace')),
      artifactCandidate: { candidateOrdinal: 1, semanticIterationTarget: 1, coderInvocationId: 'observed-coder',
        applicability: { status: 'FAIL', reason: 'Observed rejection' }, patch: {
          rawPatch: 'observed-non-applicable-multi-agent-artifact', rawPatchHash: 'observed-hash',
          normalizedPatch: null, normalizedPatchHash: null, normalization: 'NONE', structuralViolations: [],
          appliedPatch: null, appliedPatchHash: null, applyMode: 'NOT_APPLICABLE',
          finalAutonomousVerifiedPatchHash: null, humanOverride: null } } }));
    expect(html).toContain('<pre>observed-non-applicable-multi-agent-artifact</pre>');
    expect(html).toContain('Recorded artifact (read-only)');
    expect(html.match(/data-workspace-sentinel/g)).toHaveLength(1);
    const pipeline = html.split('aria-label="Execution pipeline"')[1]?.split('</ol>')[0];
    expect(pipeline?.match(/data-state="unobserved"/g)).toHaveLength(7);
  });
  it.each([
    { state: 'CONVERGED' as const, finalizationStatus: 'APPROVED' as const, finalizing: false, disabledCount: 2 },
    { state: 'UNRESOLVED' as const, finalizationStatus: 'NOT_FINALIZED' as const, finalizing: false, disabledCount: 1 },
    { state: 'FAILED' as const, finalizationStatus: 'NOT_FINALIZED' as const, finalizing: true, disabledCount: 2 }
  ])('preserves Multi-Agent HUMAN guards and TEST protection ($state, $finalizationStatus)', async ({ state, finalizationStatus, finalizing, disabledCount }) => {
    const { PatchWorkspace } = await import('../client/src/components/PatchWorkspace.js');
    const session = { ...terminalSession, status: state, autonomousStatus: state, finalizationStatus,
      currentIteration: 1, iterations: [multiAgentRecord] };
    const onApprove = jest.fn<() => Promise<void>>();
    const onReject = jest.fn<() => Promise<void>>();
    const html = render(React.createElement(MultiAgentRunView, { ...multiAgentProps, state, session,
      record: multiAgentRecord, workspaceAvailable: true,
      patchSection: React.createElement(PatchWorkspace, { files: [testFile], selectedFilePath: testFile.path,
        findings: [], targetFile: 'target.ts', fallbackOriginalCode: 'original', fallbackModifiedCode: 'modified',
        readOnly: false, readOnlyReason: null, isSelectedFileEdited: false, dirtyFilePaths: new Set<string>(),
        selectedDraft: undefined, onSelectFile: noop, onOverrideChange: noop }),
      humanActions: React.createElement(ActionToolbar, { canApprove: state === 'CONVERGED', canReject: true,
        finalizationStatus, hasPendingHumanOverride: false, isHumanAugmented: false,
        isFinalizing: finalizing, baselineTerminal: true, onApprove, onReject }) }));
    expect(html).toContain(`<h2>Autonomous outcome</h2><strong>${state}</strong>`);
    expect(html).toContain(`data-finalization="${finalizationStatus}"`);
    expect(html).toContain('data-editor-read-only="true"');
    const actions = html.split('class="terminal-human-actions"')[1]?.split('</section>')[0];
    expect(actions?.match(/disabled=""/g)).toHaveLength(disabledCount);
    expect(onApprove).not.toHaveBeenCalled();
    expect(onReject).not.toHaveBeenCalled();
  });
  it.each(['CONVERGED', 'UNRESOLVED', 'FAILED'] as const)('keeps Baseline and Multi-Agent terminal sections in reading order (%s)', (outcome) => {
    const session = { ...terminalSession, status: outcome, autonomousStatus: outcome };
    const workspace = React.createElement('button', { 'data-order': 'workspace' }, 'Select file');
    const humanActions = React.createElement('button', { 'data-order': 'human' }, 'Review patch');
    const props = { ...multiAgentProps, session, record: multiAgentRecord, workspaceAvailable: true,
      patchSection: workspace, humanActions };
    for (const view of [
      React.createElement(BaselineTerminalView, { ...props, outcome }),
      React.createElement(MultiAgentRunView, { ...props, state: outcome })
    ]) {
      const markers = render(view).match(/aria-label="Run header"|aria-label="Execution pipeline"|aria-label="Autonomous outcome"|aria-label="Verification results"|aria-label="Patch Workspace"|data-order="workspace"|aria-label="Human finalization"|data-order="human"|aria-label="Execution details"|>Advanced execution details<\/strong>|aria-label="Telemetry and logs"|class="terminal-log-card"/g);
      expect(markers).toEqual([
        'aria-label="Run header"', 'aria-label="Execution pipeline"', 'aria-label="Autonomous outcome"',
        'aria-label="Verification results"', 'aria-label="Patch Workspace"', 'data-order="workspace"',
        'aria-label="Human finalization"', 'data-order="human"', 'aria-label="Execution details"',
        '>Advanced execution details</strong>', 'aria-label="Telemetry and logs"', 'class="terminal-log-card"'
      ]);
    }
  });
  it('uses the same section order for both live strategy screens and distinguishes candidate evidence from oracle verdicts', () => {
    const baseline = React.createElement(BaselineRunningView, {
      ...multiAgentProps, livePhase: 'EVALUATION', candidatePatch: 'candidate patch evidence'
    });
    const multiAgent = React.createElement(MultiAgentRunView, {
      ...multiAgentProps, state: 'RUNNING', session: null, livePhase: 'EVALUATION'
    });
    const order = ['Run header', 'Execution pipeline', 'Autonomous outcome', 'Verification results',
      'Patch Workspace', 'Human finalization', 'Execution details', 'Telemetry and logs'];
    const baselineHtml = render(baseline);
    const multiAgentHtml = render(multiAgent);
    for (const html of [baselineHtml, multiAgentHtml]) {
      const positions = order.map((label) => html.indexOf(`aria-label="${label}"`));
      expect(positions.every((position) => position >= 0)).toBe(true);
      expect(positions).toEqual([...positions].sort((a, b) => a - b));
    }
    const candidateStep = baselineHtml.split('<ol class="baseline-pipeline-steps">')[1]?.split('</ol>')[0] ?? '';
    expect(candidateStep).toMatch(/<li data-state="observed">.*?<strong>Candidate<\/strong>/);
    expect(candidateStep).toMatch(/<li data-state="unobserved">.*?<strong>Applicability<\/strong>/);
    expect(candidateStep).not.toContain('data-state="completed"');

    const withoutCandidate = render(React.createElement(BaselineRunningView, {
      ...multiAgentProps, livePhase: 'EVALUATION', candidatePatch: undefined
    }));
    expect(withoutCandidate.split('<ol class="baseline-pipeline-steps">')[1]?.split('</ol>')[0])
      .toMatch(/<li data-state="unobserved">.*?<strong>Candidate<\/strong>/);
  });
  it.each([
    ['CONVERGED', 'REJECTED'], ['UNRESOLVED', 'APPROVED'], ['FAILED', 'NOT_FINALIZED']
  ] as const)('keeps terminal outcome %s separate from %s and selected oracle evidence', (...[outcome, finalizationStatus]) => {
    const record: IterationRecord = { ...multiAgentRecord, isApplicable: false, verification: {
      ...multiAgentRecord.verification, oracleResults: [
        { oracle: 'APPLICABILITY', status: 'FAIL', required: true, durationMs: 0, summary: 'Selected candidate does not apply',
          evidence: { applyMode: 'NOT_APPLICABLE', reason: 'Selected patch context mismatch' } },
        { ...multiAgentRecord.verification.oracleResults[0]!, status: 'EXECUTION_ERROR' },
        { oracle: 'SEMGREP', status: 'BLOCKED', required: true, durationMs: 0, summary: 'Blocked by build',
          evidence: { findings: [], scannedFiles: [] }, blockedBy: 'BUILD_SYNTAX', blockedReason: 'Build execution error' }
      ]
    } };
    const session: WorkbenchSessionState = { ...terminalSession, status: outcome, autonomousStatus: outcome, finalizationStatus,
      terminationReason: 'Recorded termination', iterations: [record, { ...multiAgentRecord, iteration: 2 }],
      ...(outcome === 'FAILED' ? {
        failure: { phase: 'PATCH_APPLICATION', category: 'PATCH_APPLICATION_FAILURE', message: 'Recorded failure', recoverable: false },
        rollbackResult: { status: 'FAILED', initialHead: 'initial', repositoryClean: false,
          workingTreeStatus: ' M target.ts', message: 'Recorded rollback issue' }
      } : {}) };
    const props = { ...multiAgentProps, session, record };
    for (const view of [
      React.createElement(BaselineTerminalView, { ...props, outcome }),
      React.createElement(MultiAgentRunView, { ...props, state: outcome })
    ]) {
      const html = render(view);
      expect(html.split(`<strong>${outcome}</strong>`)).toHaveLength(2);
      expect(html).not.toContain('Recorded autonomous result');
      expect(html).not.toContain('Autonomous outcome remains');
      expect(html).toContain(`data-finalization="${finalizationStatus}"`);
      const primary = html.split('aria-label="Autonomous outcome"')[1]?.split('Verification results')[0];
      expect(primary).toContain('<dt>Termination reason</dt><dd>Recorded termination</dd>');
      if (outcome === 'FAILED') {
        expect(primary).toContain('<dt>Failure reason</dt><dd>Recorded failure</dd>');
        expect(primary).toContain('Recorded rollback issue');
        expect(primary).toContain('<dt>Repository clean after rollback</dt><dd>No</dd>');
      }
      const verification = html.split('<h2>Verification results')[1]?.split('</section>')[0];
      expect(verification).toMatch(/<strong>Applicability<\/strong>.*?>Failed<\/span><small>Selected patch context mismatch<\/small>/);
      expect(verification).toMatch(/<strong>Build \/ Syntax<\/strong>.*?>Execution error<\/span>/);
      expect(verification).toMatch(/<strong>Semgrep SAST<\/strong>.*?>Blocked<\/span>/);
      expect(verification).toMatch(/<strong>Functional Tests<\/strong>.*?>Not observed<\/span>/);
      expect(verification).not.toContain('>Passed</span>');
    }
  });
  it.each([DEFAULT_SETTINGS, null])('keeps task identity in the header and runtime/model in execution details (%p)', (settings) => {
    const repoPath = 'C:\\fixtures\\long-repository-path';
    const advancedDetails = React.createElement('p', null, 'Recorded configuration and provenance');
    const props = { ...multiAgentProps, session: terminalSession, repoPath, settings, advancedDetails };
    for (const [view, strategy] of [
      [React.createElement(BaselineTerminalView, { ...props, outcome: 'CONVERGED' }), 'Baseline (Single-Agent)'],
      [React.createElement(MultiAgentRunView, { ...props, state: 'CONVERGED' }), 'Multi-Agent (Coder + Reviewer + Self-Refinement)']
    ] as const) {
      const html = render(view);
      const identity = html.split('aria-label="Run header"')[1]?.split('</header>')[0];
      expect(identity).toContain(`Task ${terminalSession.taskId}`);
      expect(identity).toContain(repoPath);
      expect(identity).toContain(terminalSession.category);
      const executionDetails = html.split('aria-label="Execution details"')[1]?.split('</section>')[0];
      expect(executionDetails).toContain(`<dt>Strategy</dt><dd title="${strategy}">${strategy}</dd>`);
      expect(executionDetails).toContain(`<dt>Model</dt><dd title="${settings?.modelIdentifier ?? '—'}">${settings?.modelIdentifier ?? '—'}</dd>`);
      expect(executionDetails).toContain(settings ? 'Python + pytest' : '<dt>Runtime</dt><dd title="—">—</dd>');
      expect(executionDetails).toContain('<dt>Completed</dt>');
      expect(identity).not.toMatch(/<dt>(Task ID|Repository|Category|Strategy|Runtime|Model)<\/dt>/);
      expect(html).toMatch(/Advanced execution details[\s\S]*Recorded configuration and provenance/);
    }
  });
  it.each([
    { outcome: 'CONVERGED', usage: true, prompt: 12, completion: 34, oracle: true, oracleMs: 200, total: '46 tokens' },
    { outcome: 'UNRESOLVED', usage: true, prompt: 0, completion: 0, oracle: true, oracleMs: 0, total: '0 tokens' },
    { outcome: 'FAILED', usage: false, prompt: null, completion: null, oracle: false, oracleMs: null, total: '—' },
    { outcome: 'FAILED', usage: true, prompt: 12, completion: null, oracle: false, oracleMs: null, total: '—' }
  ] as const)('presents terminal run telemetry once without substituting missing values ($outcome, $total, $prompt)', (data) => {
    const telemetry = { ...terminalSession.cumulativeTelemetry, tokenUsageAvailable: data.usage,
      promptTokens: data.prompt, completionTokens: data.completion,
      oracleDurationAvailable: data.oracle, oracleDurationMs: data.oracleMs, totalDurationMs: 600, orchestrationOverheadMs: 20 };
    const session = { ...terminalSession, status: data.outcome, maxIterations: 8, currentIteration: 5,
      iterations: [multiAgentRecord, { ...multiAgentRecord, iteration: 2 }], cumulativeTelemetry: telemetry };
    const props = { ...multiAgentProps, session, record: multiAgentRecord };
    for (const view of [
      React.createElement(BaselineTerminalView, { ...props, outcome: data.outcome }),
      React.createElement(MultiAgentRunView, { ...props, state: data.outcome })
    ]) {
      const html = render(view);
      const metrics = html.split(/class="(?:terminal-card terminal|ma-card ma)-telemetry"/)[1]?.split('</section>')[0];
      for (const [label, value] of [
        ['Total tokens', data.total], ['Prompt tokens', data.prompt === null ? '—' : `${data.prompt} tokens`],
        ['Completion tokens', data.completion === null ? '—' : `${data.completion} tokens`],
        ['Oracle time', data.oracle ? `${data.oracleMs} ms` : '—'], ['Inference time', '0 ms'],
        ['Total autonomous time', '600 ms'], ['CPU time (diagnostic)', '20 ms'],
        ['Recorded iterations', '2'], ['Maximum iteration budget', '8'], ['Semantic iterations', '—']
      ]) {
        expect(metrics).toContain(`<dt>${label}</dt><dd>${value}</dd>`);
        expect(html.split(`>${label}<`)).toHaveLength(2);
      }
      expect(html).not.toContain('Verification time (observed)');
      expect(html).not.toContain('<dt>Total duration</dt>');
    }
  });
  it.each(['CONVERGED', 'UNRESOLVED', 'FAILED'] as const)('renders authoritative %s without deriving gates, counts or timestamps', (outcome) => {
    const session = { ...terminalSession, status: outcome, autonomousStatus: outcome,
      candidateVerified: outcome === 'CONVERGED', autonomousRunSucceeded: outcome === 'CONVERGED',
      terminationReason: 'Observed termination reason',
      ...(outcome === 'FAILED' ? { failure: { category: 'PATCH_APPLICATION_FAILURE' as const, phase: 'PATCH_APPLICATION' as const,
        message: 'Observed patch application failure', recoverable: false } } : {}) };
    const html = render(React.createElement(BaselineTerminalView, {
      outcome, session, repoPath: 'actual-repository', settings: DEFAULT_SETTINGS, summary: undefined, record: undefined,
      artifactCandidate: undefined, workspaceAvailable: false, patchSection: null, humanActions: null, advancedDetails: null,
      logs: ['[Oracle] BUILD_SYNTAX: completato', '[Telemetry] 2000 tokens; 100 seconds']
    }));
    expect(html).toContain(outcome);
    const pipeline = html.split('aria-label="Execution pipeline"')[1]?.split('</ol>')[0];
    expect(pipeline?.match(/data-state="unobserved"/g)).toHaveLength(7);
    expect(pipeline).not.toContain('data-state="completed"');
    const legend = html.split('aria-label="Pipeline status legend"')[1]?.split('</ul>')[0] ?? '';
    expect([...legend.matchAll(/<i data-state="([^"]+)" class="pipeline-marker"[^>]*>.*?<\/i>([^<]+)/g)]
      .map((match) => [match[1], match[2]])).toEqual([
      ['completed', 'Completed'], ['unobserved', 'Not observed'], ['failed', 'Failed'], ['blocked', 'Blocked']
    ]);
    expect(html.match(/999/g)).toHaveLength(1);
    expect(html).toContain('<dt>Completed</dt><dd title="—">—</dd>');
    expect(html).toContain('<dt>Model invocations</dt><dd>—</dd>');
    expect(html).toContain('No patch artifact observed.');
    expect(html).toMatch(/<details\b[^>]*\sclass="(?:[^"\s]+\s+)*terminal-advanced(?=\s|")[^"]*"[^>]*>/);
    expect(html).toContain('class="terminal-log-card" open=""');
    const telemetry = html.split('class="terminal-card terminal-telemetry"')[1]?.split('</section>')[0];
    expect(telemetry).toContain('<dt>Recorded iterations</dt><dd>0</dd>');
    expect(telemetry).toContain('<dt>Maximum iteration budget</dt><dd>999</dd>');
    expect(telemetry).toContain('<dt>Total tokens</dt><dd>—</dd>');
    expect(telemetry).toContain('<dt>Inference time</dt><dd>0 ms</dd>');
    if (outcome === 'FAILED') {
      expect(html).toContain('PATCH_APPLICATION_FAILURE');
      expect(html).toContain('Observed patch application failure');
    }
  });
  it.each([
    { finalizationStatus: 'APPROVED' as const, canApprove: true, canReject: true, isFinalizing: false, disabledCount: 2 },
    { finalizationStatus: 'NOT_FINALIZED' as const, canApprove: false, canReject: true, isFinalizing: false, disabledCount: 1 },
    { finalizationStatus: 'NOT_FINALIZED' as const, canApprove: true, canReject: true, isFinalizing: true, disabledCount: 2 }
  ])('keeps HUMAN guards separate ($finalizationStatus, finalizing=$isFinalizing)', async ({ finalizationStatus, canApprove, canReject, isFinalizing, disabledCount }) => {
    const { PatchWorkspace } = await import('../client/src/components/PatchWorkspace.js');
    const session = { ...terminalSession, finalizationStatus, isHumanAugmented: finalizationStatus === 'APPROVED',
      finalPatch: 'Observed approved Human patch' };
    const onApprove = jest.fn<() => Promise<void>>();
    const onReject = jest.fn<() => Promise<void>>();
    const humanActions = React.createElement(ActionToolbar, { canApprove, canReject,
      finalizationStatus, hasPendingHumanOverride: false, isHumanAugmented: session.isHumanAugmented,
      isFinalizing, baselineTerminal: true, onApprove, onReject });
    const html = render(React.createElement(BaselineTerminalView, {
      outcome: 'CONVERGED', session, repoPath: 'actual-repository', settings: DEFAULT_SETTINGS,
      summary: undefined, record: undefined, artifactCandidate: undefined, workspaceAvailable: true,
      patchSection: React.createElement(PatchWorkspace, { files: [testFile], selectedFilePath: testFile.path,
        findings: [], targetFile: 'target.ts', fallbackOriginalCode: 'original', fallbackModifiedCode: 'modified',
        readOnly: false, readOnlyReason: null, isSelectedFileEdited: false, dirtyFilePaths: new Set<string>(), selectedDraft: undefined,
        onSelectFile: noop, onOverrideChange: noop }),
      humanActions, advancedDetails: null, logs: []
    }));
    expect(html).toContain('<h2>Autonomous outcome</h2><strong>CONVERGED</strong>');
    expect(html).toContain(`data-finalization="${finalizationStatus}"`);
    expect(html).toContain('data-editor-read-only="true"');
    const actions = html.split('class="terminal-human-actions"')[1]?.split('</section>')[0];
    expect(actions?.match(/disabled=""/g)).toHaveLength(disabledCount);
    expect(onApprove).not.toHaveBeenCalled();
    expect(onReject).not.toHaveBeenCalled();
  });
  it('scopes Oracle observations and raw patch to the selected record instead of the latest artifact or failure phase', () => {
    const record: IterationRecord = {
      iteration: 1, patchDiff: 'observed-historical-patch', patchHash: 'observed-hash', isApplicable: true, applyMode: 'GIT',
      telemetry: terminalSession.cumulativeTelemetry,
      verification: { verified: false, sastFindings: [], oracleResults: [
        { oracle: 'BUILD_SYNTAX', status: 'PASS', required: true, durationMs: 0, summary: 'Observed build',
          evidence: { command: 'python', args: [], cwd: 'fixture', timeoutMs: 1000, envAllowList: [], exitCode: 0,
            timedOut: false, stdout: '', stderr: '', stdoutTruncated: false, stderrTruncated: false } },
        { oracle: 'SEMGREP', status: 'BLOCKED', required: true, durationMs: 0, summary: 'Observed block',
          evidence: { findings: [], scannedFiles: [] }, blockedBy: 'BUILD_SYNTAX', blockedReason: 'Observed reason' }
      ], testReport: { oracleStatus: 'NOT_AVAILABLE', command: null, args: [], cwd: null, timeoutMs: null,
        envAllowList: [], oracleFilesExecuted: [], implicitDiscoveryUsed: false, expectedExitPolicy: null, exitCode: null,
        suitePassed: false, timedOut: false, oracleFailed: false, totalTests: 0, passedTests: 0, failedTests: 0,
        skippedTests: 0, xfailedTests: 0, xpassedTests: 0, errorTests: 0, passRate: 0, durationMs: 0, failureDetails: [],
        stdout: '', stderr: '', stdoutTruncated: false, stderrTruncated: false, executionDurationMs: 0 } }
    };
    const html = render(React.createElement(BaselineTerminalView, {
      outcome: 'FAILED', session: { ...terminalSession, status: 'FAILED', autonomousStatus: 'FAILED', finalPatch: 'latest-final-patch',
        failure: { category: 'PATCH_APPLICATION_FAILURE', phase: 'PATCH_APPLICATION', message: 'Observed failure', recoverable: false } },
      repoPath: 'actual-repository', settings: DEFAULT_SETTINGS, summary: undefined, record,
      artifactCandidate: { candidateOrdinal: 2, semanticIterationTarget: 2, coderInvocationId: 'latest-coder',
        applicability: { status: 'FAIL', reason: 'Later failure' }, patch: { rawPatch: 'latest-artifact', rawPatchHash: 'latest-hash',
          normalizedPatch: null, normalizedPatchHash: null, normalization: 'NONE', structuralViolations: [],
          appliedPatch: null, appliedPatchHash: null, applyMode: 'NOT_APPLICABLE', finalAutonomousVerifiedPatchHash: null, humanOverride: null } },
      workspaceAvailable: false, patchSection: null, humanActions: null, advancedDetails: null, logs: []
    }));
    const pipeline = html.split('aria-label="Execution pipeline"')[1]?.split('</ol>')[0];
    expect(pipeline?.match(/data-state="unobserved"/g)).toHaveLength(5);
    expect(pipeline?.match(/data-state="completed"/g)).toHaveLength(1);
    expect(pipeline?.match(/data-state="blocked"/g)).toHaveLength(1);
    expect(pipeline).not.toContain('data-state="failed"');
    expect(html).toContain('observed-historical-patch');
    expect(html).not.toContain('latest-artifact');
    expect(html).not.toContain('latest-final-patch');
  });
  it('shows a non-applicable artifact rather than presenting unchanged workspace files as its candidate', () => {
    const html = render(React.createElement(BaselineTerminalView, {
      outcome: 'FAILED', session: { ...terminalSession, status: 'FAILED', autonomousStatus: 'FAILED' },
      repoPath: 'actual-repository', settings: DEFAULT_SETTINGS, summary: undefined, record: undefined,
      artifactCandidate: { candidateOrdinal: 1, semanticIterationTarget: 1, coderInvocationId: 'observed-coder',
        applicability: { status: 'FAIL', reason: 'Observed rejection' }, patch: {
          rawPatch: 'real-non-applicable-artifact', rawPatchHash: 'observed-hash', normalizedPatch: null,
          normalizedPatchHash: null, normalization: 'NONE', structuralViolations: [], appliedPatch: null,
          appliedPatchHash: null, applyMode: 'NOT_APPLICABLE', finalAutonomousVerifiedPatchHash: null, humanOverride: null } },
      workspaceAvailable: true, patchSection: React.createElement('details', { 'data-workspace-sentinel': true },
        React.createElement('summary', null, 'Existing guarded workspace')),
      humanActions: null, advancedDetails: null, logs: []
    }));
    expect(html).toContain('<pre>real-non-applicable-artifact</pre>');
    expect(html).toContain('Recorded artifact (read-only)');
    expect(html.match(/data-workspace-sentinel/g)).toHaveLength(1);
    const pipeline = html.split('aria-label="Execution pipeline"')[1]?.split('</ol>')[0];
    expect(pipeline?.match(/data-state="failed"/g)).toHaveLength(1);
    expect(pipeline?.match(/data-state="unobserved"/g)).toHaveLength(6);
  });
  it.each([false, true])('preserves explicit diff mode without automatic inline fallback (readOnly=%s)', async (readOnly) => {
    const { InteractiveDiffViewer } = await import('../client/src/components/InteractiveDiffViewer.js');
    const onOverrideChange = jest.fn<(filePath: string, updatedCode: string) => void>();
    const html = render(React.createElement(InteractiveDiffViewer, {
      filePath: 'target.ts', originalCode: 'const value = 1;', modifiedCode: 'const value = 2;',
      findings: [], readOnly, isEdited: false, onOverrideChange
    }));
    expect(html).toContain('data-editor-side-by-side="true"');
    expect(html).toContain('data-editor-inline-fallback="false"');
    expect(html).toContain(`data-editor-read-only="${readOnly}"`);
    expect(html).toContain('Vista Unificata');
    expect(onOverrideChange).not.toHaveBeenCalled();
  });
  it('keeps task execution on the main screen and technical options behind Settings', async () => {
    const { App } = await import('../client/src/App.js');
    const html = render(React.createElement(App));
    for (const label of ['Settings', 'task-id', 'issue-spec', 'repo-path', 'target-files', 'test-files',
      'Recent Runs', 'LIVE SESSION', 'PYTHON_PYTEST', 'qwen2.5-coder:7b']) expect(html).toContain(label);
    expect(html).not.toContain('role="dialog"');
    expect(html).not.toContain('id="model-url"');
    expect(html).toContain('workbench-t0');
    for (const label of ['Task summary', 'Experimental setup', 'Evaluation pipeline (oracles)', '(collected per run)',
      'Ready to run', 'Run Baseline', 'Run Multi-Agent']) expect(html).toContain(label);
    expect(html).toContain('Add file...');
    expect(html).toContain('Add test...');
    expect(html).toContain('id="t0-runtime"');
    expect(html).toContain('id="t0-model"');
    expect(html).toContain('79 characters');
    expect(html).not.toContain('/5000');
    expect(html).not.toContain('Task configured');
    expect(html).not.toContain('outcome-banner');
    expect(html).not.toContain('deepseek-coder:6.7b');
    expect(html).not.toContain('DeepSeek');
    expect(html).toContain('t0-build-syntax-icon');
  });
  it('offers only Qwen and Code Llama in Settings without removing the compatible DeepSeek configuration', () => {
    const props = { value: DEFAULT_SETTINGS, error: null, locked: false, onApply: noop, onCancel: noop, onChange: noop };
    const html = render(React.createElement(SettingsModal, props));
    expect(html).toContain('value="qwen2.5-coder:7b"');
    expect(html).toContain('value="codellama:7b"');
    expect(html).not.toContain('DeepSeek');
    const existing = { ...DEFAULT_SETTINGS, modelIdentifier: 'deepseek-coder:6.7b' };
    const retained = render(React.createElement(SettingsModal, { ...props, value: existing }));
    const deepSeekChoice = (retained.match(/<label\b[^>]*>.*?<\/label>/g) ?? [])
      .find((choice) => /<input\b[^>]*\bvalue="deepseek-coder:6\.7b"/.test(choice));
    const radio = deepSeekChoice?.match(/<input\b[^>]*>/)?.[0];
    expect(radio).toMatch(/\stype="radio"/);
    expect(radio).toMatch(/\sname="model-preset"/);
    expect(radio).toMatch(/\svalue="deepseek-coder:6\.7b"/);
    expect(radio).toMatch(/\schecked=""/);
    expect(radio).toMatch(/\sdisabled=""/);
    expect(deepSeekChoice).toContain('deepseek-coder:6.7b (existing configuration)');
    expect(settingsError(existing)).toBeNull();
    expect(runtimeRequest(existing, ['service.py'], ['test_service.py']).modelConfig.modelIdentifier).toBe('deepseek-coder:6.7b');
  });
  it('edits individual file rows without rewriting untouched separators, duplicates or whitespace', async () => {
    const { editManifestRow } = await import('../client/src/App.js');
    const value = ' src/a.ts \r\nsrc/a.ts\n\r\ntests/a.test.ts';
    expect(editManifestRow(value, 1, 'src/b.ts')).toBe(' src/a.ts \r\nsrc/b.ts\n\r\ntests/a.test.ts');
    expect(editManifestRow(value, 2, 'src/c.ts\r\nsrc/d.ts')).toBe(' src/a.ts \r\nsrc/a.ts\nsrc/c.ts\r\nsrc/d.ts\r\ntests/a.test.ts');
  });
  it('removes first, middle and last file rows and leaves an empty editable manifest', async () => {
    const { editManifestRow } = await import('../client/src/App.js');
    const value = 'a.ts\r\nb.ts\nc.ts';
    expect(editManifestRow(value, 0, null)).toBe('b.ts\nc.ts');
    expect(editManifestRow(value, 1, null)).toBe('a.ts\r\nc.ts');
    expect(editManifestRow(value, 2, null)).toBe('a.ts\r\nb.ts');
    expect(editManifestRow('a.ts', 0, null)).toBe('');
  });
  it('opens and closes settings without changing applied configuration', () => {
    const open = settingsReducer(initial, { type: 'OPEN', locked: false });
    expect(open.draft).toEqual(DEFAULT_SETTINGS);
    expect(settingsReducer(open, { type: 'CANCEL' })).toEqual(initial);
  });
  it.each(['PYTHON_PYTEST', 'JAVA_JUNIT'] as const)('Apply/Cancel preserves deliberate %s selection', (runtimeProfile) => {
    const open = settingsReducer(initial, { type: 'OPEN', locked: false });
    const changed = settingsReducer(open, { type: 'CHANGE', value: { ...DEFAULT_SETTINGS, runtimeProfile }, locked: false });
    expect(changed.applied).toEqual(DEFAULT_SETTINGS);
    expect(settingsReducer(changed, { type: 'CANCEL' }).applied).toEqual(DEFAULT_SETTINGS);
    expect(settingsReducer(changed, { type: 'APPLY', locked: false }).applied.runtimeProfile).toBe(runtimeProfile);
  });
  it('rejects TypeScript/Jest as a selectable experimental runtime', () => {
    const typeScriptSettings = { ...DEFAULT_SETTINGS, runtimeProfile: 'TYPESCRIPT_JEST' as const };
    expect(settingsError(typeScriptSettings)).toContain('supported runtime');
    expect(() => runtimeRequest(typeScriptSettings, ['src/a.ts'], ['tests/a.test.ts']))
      .toThrow('Only PYTHON_PYTEST and JAVA_JUNIT are supported experimental runtimes.');
    const rejected = settingsReducer(initial, {
      type: 'SELECT_RUNTIME', runtimeProfile: 'TYPESCRIPT_JEST', locked: false
    });
    expect(rejected.applied).toEqual(initial.applied);
    expect(rejected.error).toContain('supported runtime');
  });
  it.each(MODEL_PRESETS)('applies the existing model preset $identifier', (model) => {
    const open = settingsReducer(initial, { type: 'OPEN', locked: false });
    const edited = settingsReducer(open, { type: 'CHANGE', value: { ...DEFAULT_SETTINGS, modelIdentifier: model.identifier }, locked: false });
    expect(settingsReducer(edited, { type: 'APPLY', locked: false }).applied.modelIdentifier).toBe(model.identifier);
  });
  it('locks open, changes and Apply during execution without changing the snapshot', () => {
    expect(settingsReducer(initial, { type: 'OPEN', locked: true }).draft).toBeNull();
    const open = settingsReducer(initial, { type: 'OPEN', locked: false });
    expect(settingsReducer(open, { type: 'CHANGE', value: { ...DEFAULT_SETTINGS, seed: 3 }, locked: true }).draft).toEqual(DEFAULT_SETTINGS);
    expect(settingsReducer(open, { type: 'APPLY', locked: true }).applied).toBe(DEFAULT_SETTINGS);
  });
  it('validates advanced options explicitly and renders protected required gates', () => {
    expect(settingsError({ ...DEFAULT_SETTINGS, inferenceTimeoutMs: 0 })).not.toBeNull();
    expect(settingsError({ ...DEFAULT_SETTINGS, apiBaseUrl: 'https://remote.example/v1' })).not.toBeNull();
    const html = render(React.createElement(SettingsModal, { value: DEFAULT_SETTINGS, error: null, locked: false,
      onApply: noop, onCancel: noop, onChange: noop }));
    const dialog = html.match(/<div\b[^>]*\srole="dialog"[^>]*>/)?.[0];
    const titleId = dialog?.match(/\saria-labelledby="([^"]+)"/)?.[1];
    expect(titleId).toBeDefined();
    expect(html.match(/<h2\b[^>]*\sid="([^"]+)"[^>]*>Settings<\/h2>/)?.[1]).toBe(titleId);
    const runtimeProfiles = html.match(/<fieldset\b[^>]*><legend>Runtime profile<\/legend>.*?<\/fieldset>/)?.[0];
    expect(runtimeProfiles).toContain('Python / pytest');
    expect(runtimeProfiles).toContain('Java / Maven / JUnit 5');
    expect(runtimeProfiles).not.toContain('TypeScript / Jest');
    expect(html).toMatch(/<summary\b[^>]*>.*?<strong>Advanced settings<\/strong>.*?<\/summary>/);
    expect(html).toMatch(/<button\b[^>]*\stype="submit"[^>]*>Apply settings<\/button>/);
    expect(html).toMatch(/<button\b[^>]*\stype="button"[^>]*>Cancel<\/button>/);
    expect(html).toMatch(/<p\b[^>]*>REQUIRED gates: Build\/Syntax, Semgrep, Functional Test\. Gates cannot be disabled\.<\/p>/);
  });
  it.each([
    { category: 'CREATE', target: 'src/new_module.py', test: 'tests/test_new_module.py' },
    { category: 'REPAIR', target: 'src/service.py', test: 'tests/test_service.py' }
  ])('builds Python/pytest configuration for $category tasks', ({ target, test }) => {
    const request = runtimeRequest(DEFAULT_SETTINGS, [target], [test]);
    expect(request.buildOracleConfig?.args).toEqual(['-B', '-m', 'py_compile', target]);
    expect(request.buildOracleConfig?.command).toBe('python');
    expect(request.functionalTestOracleConfig?.args).toEqual(['-B', '-m', 'pytest', '--maxfail=5', '-q']);
    expect(request.functionalTestOracleConfig?.oracleFiles).toEqual([test]);
    const java = runtimeRequest({ ...DEFAULT_SETTINGS, runtimeProfile: 'JAVA_JUNIT' }, ['src/main/java/A.java'], ['src/test/java/ATest.java']);
    expect(java.runtimeProfile).toBe('JAVA_JUNIT');
    expect(java).not.toHaveProperty('buildOracleConfig');
    expect(java).not.toHaveProperty('functionalTestOracleConfig');
  });
  it.each(['JAVA_JUNIT', 'PYTHON_PYTEST'] as const)(
    'applies inline runtime %s without committing other draft settings',
    (runtimeProfile) => {
      const applied = { ...DEFAULT_SETTINGS, runtimeProfile: 'PYTHON_PYTEST' as const,
        modelIdentifier: 'codellama:7b', apiBaseUrl: 'http://localhost:11434/v1',
        seed: 13, temperature: 0.5, topP: 0.8, inferenceTimeoutMs: 90000 };
      const draft = { ...DEFAULT_SETTINGS, runtimeProfile: 'JAVA_JUNIT' as const };
      const state: SettingsState = { applied, draft, error: null };
      const action = { type: 'SELECT_RUNTIME' as const, runtimeProfile, locked: false };
      const immediate = settingsReducer({ ...state, draft: null }, action);
      expect(immediate.applied).toEqual({ ...applied, runtimeProfile });
      expect(immediate.draft).toBeNull();

      const pending = settingsReducer(state, action);
      expect(pending.applied).toEqual(immediate.applied);
      expect(pending.draft).toEqual({ ...draft, runtimeProfile });
      expect(settingsReducer(pending, { type: 'CANCEL' }).applied).toEqual(immediate.applied);
      expect(settingsReducer(pending, { type: 'APPLY', locked: false }).applied).toEqual({ ...draft, runtimeProfile });
      expect(settingsReducer(state, { ...action, locked: true }).applied).toEqual(applied);
    }
  );
  it('renders only the supported Python and Java runtime cards', () => {
    const html = render(React.createElement(SettingsModal, {
      value: { ...DEFAULT_SETTINGS, runtimeProfile: 'JAVA_JUNIT' }, error: null, locked: false,
      onApply: noop, onCancel: noop, onChange: noop
    }));
    const cards = html.match(/<label class="runtime-settings-choice"[^>]*>.*?<\/label>/g) ?? [];
    expect(cards).toHaveLength(2);
    expect(cards[0]).toMatch(/value="PYTHON_PYTEST"[^>]*><span class="runtime-settings-runtime-icon t0-python-icon"[^>]*><\/span><span class="runtime-settings-choice-text"><strong>Python \/ pytest<\/strong><small>.+<\/small>/);
    expect(cards[1]).toContain('data-selected="true"');
    expect(cards[1]).toMatch(/<input(?=[^>]*checked="")(?=[^>]*value="JAVA_JUNIT")[^>]*><span class="runtime-settings-runtime-icon"[^>]*><svg[^>]*lucide-coffee.*<\/svg><\/span><span class="runtime-settings-choice-text"><strong>Java \/ Maven \/ JUnit 5<\/strong><small>.+<\/small>/);
  });
  it('exposes Java in both selectors and applies it without adding oracle overrides to Execute', async () => {
    const { App } = await import('../client/src/App.js');
    const app = render(React.createElement(App));
    expect(app).toContain('<option value="JAVA_JUNIT">Java / Maven / JUnit 5</option>');
    expect(app).not.toContain('<option value="TYPESCRIPT_JEST">');

    const open = settingsReducer(initial, { type: 'OPEN', locked: false });
    const changed = settingsReducer(open, {
      type: 'CHANGE', value: { ...DEFAULT_SETTINGS, runtimeProfile: 'JAVA_JUNIT' }, locked: false
    });
    const { applied } = settingsReducer(changed, { type: 'APPLY', locked: false });
    expect(render(React.createElement(SettingsModal, {
      value: applied, error: null, locked: false, onApply: noop, onCancel: noop, onChange: noop
    }))).toMatch(/<input[^>]*aria-label="Java \/ Maven \/ JUnit 5"[^>]*checked=""/);

    expect(runtimeRequest(applied, ['src/main/java/sample/Service.java'], ['src/test/java/sample/ServiceTest.java']))
      .toEqual({
        runtimeProfile: 'JAVA_JUNIT',
        modelConfig: {
          apiBaseUrl: DEFAULT_SETTINGS.apiBaseUrl, modelIdentifier: DEFAULT_SETTINGS.modelIdentifier,
          seed: DEFAULT_SETTINGS.seed, temperature: DEFAULT_SETTINGS.temperature, topP: DEFAULT_SETTINGS.topP,
          inferenceTimeoutMs: DEFAULT_SETTINGS.inferenceTimeoutMs
        }
      });
  });
  it.each([
    { runtimeProfile: 'PYTHON_PYTEST', label: 'Python + pytest' },
    { runtimeProfile: 'TYPESCRIPT_JEST', label: 'TypeScript + Jest' },
    { runtimeProfile: 'JAVA_JUNIT', label: 'Java / Maven / JUnit 5' }
  ] as const)('displays the $runtimeProfile label once in running and terminal execution details', ({ runtimeProfile, label }) => {
    const props = { ...multiAgentProps, settings: { ...DEFAULT_SETTINGS, runtimeProfile } };
    const views = [
      React.createElement(BaselineRunningView, props),
      React.createElement(BaselineTerminalView, { ...props, outcome: 'CONVERGED', session: terminalSession }),
      React.createElement(MultiAgentRunView, { ...props, state: 'RUNNING', session: null }),
      React.createElement(MultiAgentRunView, { ...props, state: 'CONVERGED', session: terminalSession })
    ];
    for (const view of views) {
      const html = render(view);
      expect(html).toMatch(/<dt>Runtime<\/dt><dd(?: title="[^"]*")?>/);
      expect(html).toContain(label);
      expect(html.match(/<dt>Runtime<\/dt>/g)).toHaveLength(1);
    }
  });
  it('shows the Java runtime once in Baseline execution details', () => {
    const html = render(React.createElement(BaselineRunningView, {
      ...multiAgentProps, settings: { ...DEFAULT_SETTINGS, runtimeProfile: 'JAVA_JUNIT' }
    }));
    expect(html).toContain('<dt>Runtime</dt><dd>Java / Maven / JUnit 5</dd>');
  });
  it('keeps Baseline task identity in the header and task counts in execution details', () => {
    const repoPath = 'C:\\workspace\\' + 'long-directory\\'.repeat(12) + 'repository';
    const html = render(React.createElement(BaselineRunningView, { ...multiAgentProps, repoPath }));
    const header = html.split('aria-label="Run header"')[1]?.split('</header>')[0] ?? '';
    expect(header).toContain(`title="${repoPath}"`);
    expect(header).toContain(`>${repoPath}</span>`);
    expect(header).toContain(`Task ${multiAgentProps.taskId}`);
    expect(header).toContain(multiAgentProps.category);
    const details = html.split('aria-label="Execution details"')[1]?.split('</section>')[0] ?? '';
    expect(details).toContain(`<dt>Target files</dt><dd>${multiAgentProps.targetFiles.length}</dd>`);
    expect(details).toContain(`<dt>Authoritative tests</dt><dd>${multiAgentProps.testFiles.length}</dd>`);
  });
  it('keeps all seven Baseline stages and their observed states separate from the status legend', () => {
    const html = render(React.createElement(BaselineRunningView, {
      ...multiAgentProps, livePhase: 'INSPECTION', liveProgress: { inspectionObserved: true },
      oracleResults: [
        { oracle: 'APPLICABILITY', status: 'PASS' }, { oracle: 'BUILD_SYNTAX', status: 'FAIL' },
        { oracle: 'SEMGREP', status: 'BLOCKED' }
      ]
    }));
    const pipeline = html.split('aria-label="Execution pipeline"')[1]?.split('</section>')[0] ?? '';
    const [stages = '', legend = ''] = pipeline.split('</ol>');
    expect(stages.match(/class="baseline-step-marker pipeline-marker"/g)).toHaveLength(7);
    expect([...stages.matchAll(/<li data-state="([^"]+)">.*?<strong>(.*?)<\/strong>/g)]
      .map((match) => [match[2], match[1]])).toEqual([
      ['Inspection', 'current'], ['Candidate', 'unobserved'], ['Applicability', 'completed'],
      ['Build', 'failed'], ['Semgrep', 'blocked'], ['Functional Test', 'unobserved'], ['Complete', 'unobserved']
    ]);
    expect(legend).toContain('<ul class="baseline-pipeline-legend" aria-label="Pipeline status legend">');
    expect([...legend.matchAll(/<li><i data-state="([^"]+)"[^>]*>.*?<\/i>(.*?)<\/li>/g)]
      .map((match) => [match[1], match[2]])).toEqual([
      ['completed', 'Completed'], ['current', 'Current'], ['observed', 'Observed / Verdict pending'], ['unobserved', 'Not observed'],
      ['failed', 'Failed'], ['blocked', 'Blocked']
    ]);
  });
  it('retains observed Baseline progress across macro-phases without inferring verdicts or parsing logs', () => {
    const stages = (props: Partial<React.ComponentProps<typeof BaselineRunningView>>) => {
      const html = render(React.createElement(BaselineRunningView, {
        ...multiAgentProps, logs: ['[Oracle] SEMGREP: completato (0 anomalie/fallimenti)'], ...props
      }));
      return html.split('<ol class="baseline-pipeline-steps">')[1]?.split('</ol>')[0] ?? '';
    };
    expect(stages({ livePhase: 'INSPECTION' }).match(/data-state="unobserved"/g)).toHaveLength(7);
    expect(stages({ livePhase: 'INSPECTION', liveProgress: { inspectionObserved: true } }))
      .toMatch(/data-state="current"[^>]*>.*?<strong>Inspection<\/strong>/);
    const evaluating = stages({ livePhase: 'EVALUATION',
      liveProgress: { inspectionObserved: true, BUILD_SYNTAX: false, TEST_HARNESS: false } });
    expect([...evaluating.matchAll(/<li data-state="([^"]+)">.*?<strong>(.*?)<\/strong>/g)]
      .map((match) => [match[2], match[1]])).toEqual([
      ['Inspection', 'observed'], ['Candidate', 'unobserved'], ['Applicability', 'unobserved'],
      ['Build', 'current'], ['Semgrep', 'unobserved'], ['Functional Test', 'current'], ['Complete', 'unobserved']
    ]);
    const progress = { BUILD_SYNTAX: true, SEMGREP: true, TEST_HARNESS: false };
    const finished = stages({ livePhase: 'EVALUATION', liveProgress: progress });
    expect(finished.match(/Finished; verdict unavailable/g)).toHaveLength(2);
    expect(finished).not.toContain('data-state="completed"');
    const reconciled = stages({ livePhase: null, liveProgress: progress, oracleResults: [
      { oracle: 'BUILD_SYNTAX', status: 'PASS' }, { oracle: 'SEMGREP', status: 'EXECUTION_ERROR' },
      { oracle: 'FUNCTIONAL_TEST', status: 'BLOCKED' }
    ] });
    expect([...reconciled.matchAll(/<li data-state="([^"]+)">.*?<strong>(.*?)<\/strong>/g)]
      .map((match) => [match[2], match[1]])).toEqual([
      ['Inspection', 'unobserved'], ['Candidate', 'unobserved'], ['Applicability', 'unobserved'],
      ['Build', 'completed'], ['Semgrep', 'failed'], ['Functional Test', 'blocked'], ['Complete', 'unobserved']
    ]);
  });
  it('explains CREATE without redefining runtime semantics', () => {
    expect(CREATE_HELP).toContain('absent application target + pre-existing authoritative tests');
    expect(CREATE_HELP).toContain('protected');
  });
  it('renders Baseline Running from structured phase only, never inferring observations from logs', () => {
    const html = render(React.createElement(BaselineRunningView, {
      taskId: 'observed-task', repoPath: 'observed-repository', category: 'CREATE',
      targetFiles: ['new.ts'], testFiles: ['new.test.ts'], settings: { ...DEFAULT_SETTINGS, runtimeProfile: 'TYPESCRIPT_JEST' },
      livePhase: 'EVALUATION', logs: ['[Oracle] BUILD_SYNTAX: completato (0 anomalie/fallimenti)',
        '[Telemetry] 12 prompt + 34 completion token; total duration 500 ms (not inference duration)',
        '[FSM] Candidate patch generated'],
      advancedDetails: React.createElement('div', { 'data-config-sentinel': true }, 'Existing configuration'),
      patchSection: React.createElement('div', { 'data-patch-sentinel': true })
    }));
    expect(html).toContain('observed-task');
    expect(html).toContain('observed-repository');
    expect(html).toContain('TypeScript + Jest');
    expect(html).toContain('Terminal outcome not yet observed. Current phase: Evaluation.');
    expect(html).toContain('No candidate patch observed.');
    expect(html).not.toContain('baseline-patch-preview');
    expect(html).not.toContain('data-patch-sentinel');
    expect(html.match(/data-config-sentinel/g)).toHaveLength(1);
    expect(html).toMatch(/<details\b[^>]*\sclass="(?:[^"\s]+\s+)*baseline-advanced(?=\s|")[^"]*"[^>]*>/);
    const pipeline = html.split('<ol class="baseline-pipeline-steps">')[1]?.split('</ol>')[0];
    expect(pipeline?.match(/data-state="unobserved"/g)).toHaveLength(7);
    expect(pipeline).not.toContain('completed');
    const telemetry = html.split('aria-label="Telemetry live"')[1]?.split('</section>')[0];
    expect(telemetry?.match(/<dd>—<\/dd>/g)).toHaveLength(4);
    expect(telemetry).not.toContain('500');
    expect(html).not.toContain('Reviewer');
    expect(html).not.toContain('Semantic iterations');
    expect(html).not.toContain('PY-0178');
  });
  it('renders only explicit Oracle results and preserves observed zero telemetry in Baseline Running', () => {
    const usage = { promptTokens: 0, completionTokens: 0, tokenUsageAvailable: true, inferenceDurationMs: 0 };
    const html = render(React.createElement(BaselineRunningView, {
      taskId: 'zero-observation', repoPath: 'local-repository', category: 'REPAIR',
      targetFiles: ['target.py'], testFiles: ['test_target.py'], settings: DEFAULT_SETTINGS,
      livePhase: 'INSPECTION', liveProgress: { inspectionObserved: true }, logs: [],
      oracleResults: [{ oracle: 'BUILD_SYNTAX', status: 'PASS' }, { oracle: 'SEMGREP', status: 'BLOCKED' }],
      telemetry: { ...usage, oracleDurationMs: null, oracleDurationAvailable: false,
        totalDurationMs: 0, orchestrationOverheadMs: 0, agentUsage: { CODER: usage, REVIEWER: usage } },
      advancedDetails: null, patchSection: null
    }));
    expect(html).toContain('data-state="current"');
    expect(html).toContain('PASS — Passed');
    expect(html).toContain('BLOCKED — Blocked');
    const telemetry = html.split('aria-label="Telemetry live"')[1]?.split('</section>')[0];
    expect(telemetry).toContain('<dd>0 tokens</dd>');
    expect(telemetry?.match(/<dd>0 ms<\/dd>/g)).toHaveLength(2);
    expect(telemetry?.match(/<dd>—<\/dd>/g)).toHaveLength(1);
  });
  it('preserves Baseline Running sections, telemetry labels, and exact log lines', () => {
    const repoPath = 'C:\\workspace\\' + 'long-directory\\'.repeat(12) + 'repository';
    const logs = ['[FSM] 12:00:00  Inspection started', '[Oracle] 12:00:01  Build check completed'];
    const html = render(React.createElement(BaselineRunningView, { ...multiAgentProps, repoPath, logs }));
    for (const heading of ['Baseline Run', 'Execution pipeline', 'Autonomous outcome', 'Verification results',
      'Patch Workspace', 'Human finalization', 'Execution details', 'Telemetry &amp; Logs', 'Execution log']) {
      expect(html).toContain(heading);
    }
    const execution = html.split('aria-label="Execution details"')[1]?.split('</section>')[0] ?? '';
    expect([...execution.matchAll(/<dt>(.*?)<\/dt>/g)].map((match) => match[1]))
      .toEqual(['Strategy', 'Model', 'Runtime', 'Language', 'Start time', 'Elapsed time', 'Target files', 'Authoritative tests']);
    const telemetry = html.split('aria-label="Telemetry live"')[1]?.split('</section>')[0] ?? '';
    expect([...telemetry.matchAll(/<dt>(.*?)<\/dt>/g)].map((match) => match[1])).toEqual([
      'Total tokens', 'Inference time', 'Oracle time', 'Total autonomous time'
    ]);
    expect(html).toContain(`<span class="baseline-hero-repository" title="${repoPath}">${repoPath}</span>`);
    const logRows = html.split('class="baseline-log-rows"')[1] ?? '';
    expect([...logRows.matchAll(/>(\[(?:FSM|Oracle)\][^<]*)<\/div>/g)].map((match) => match[1])).toEqual(logs);
  });
  it('shows a structured candidate with the existing read-only patch disclosure', async () => {
    const { InteractiveDiffViewer } = await import('../client/src/components/InteractiveDiffViewer.js');
    const patch = '--- a/target.ts\n+++ b/target.ts\n@@ -1 +1 @@\n-old\n+new';
    const html = render(React.createElement(BaselineRunningView, {
      taskId: 'candidate-observation', repoPath: 'local-repository', category: 'REPAIR',
      targetFiles: ['target.ts'], testFiles: ['target.test.ts'], settings: DEFAULT_SETTINGS,
      livePhase: 'EVALUATION', logs: [], candidatePatch: patch, advancedDetails: null,
      patchSection: React.createElement(InteractiveDiffViewer, { filePath: 'target.ts', originalCode: 'old',
        modifiedCode: 'new', findings: [], readOnly: true, isEdited: false, onOverrideChange: noop })
    }));
    expect(html).not.toContain('baseline-patch-preview');
    expect(html).toContain('aria-label="Patch Workspace"');
    expect(html).toContain('data-editor-read-only="true"');
    expect(html).not.toContain('No candidate patch observed.');
    const pipeline = html.split('<ol class="baseline-pipeline-steps">')[1]?.split('</ol>')[0] ?? '';
    expect(pipeline).toMatch(/<li data-state="observed">.*?<strong>Candidate<\/strong>/);
    expect(pipeline).not.toContain('data-state="completed"');
  });
});

describe('Post-acceptance frontend history, inspection, replay and HUMAN state', () => {
  let runtime: PlannedExecution;
  let run: StoredRunV5;
  let summary: RunSummary;
  let report: AggregatedMetricsReport;
  beforeAll(async () => {
    await fastify.ready();
    runtime = await createPlannedExecution();
    expect((await runtime.execute('frontend-post-acceptance-fixture')).statusCode).toBe(200);
    const stored = (await runtime.storage.listRuns())[0];
    if (!stored) throw new Error('Missing fixture summary.');
    summary = stored;
    const artifact = await runtime.storage.getRun(summary.metadata.runId);
    if (artifact?.schemaVersion !== 5) throw new Error('Missing V5 fixture.');
    run = artifact;
    report = await runtime.storage.getAggregatedMetrics();
  }, 30_000);
  afterEach(() => { jest.restoreAllMocks(); });
  afterAll(async () => { if (runtime) await runtime.cleanup(); await fastify.close(); });
  it.each(([
    ['LOADING', true, null, false, false],
    ['EMPTY', false, null, false, false],
    ['AVAILABLE', false, null, true, false],
    ['PARTIAL_WITH_ERRORS', false, null, true, true],
    ['ERROR', false, 'Network unavailable', false, false]
  ] as const).map(([state, loading, error, populated, partial]) => ({ state, loading, error, populated, partial })))(
    'renders analytics/history state $state', ({ state, loading, error, populated, partial }) => {
    const result = { runs: populated ? [summary] : [], errors: partial ? [{ file: 'bad-legacy.json', message: 'Unsupported APPROVED' }] : [] };
    expect(historyState(loading, error, result)).toBe(state);
    const html = render(React.createElement(HistoryNotice, { loading, error, result }));
    expect(html).toContain(`data-history-state="${state}"`);
    if (partial) expect(html).toContain('1 archived runs excluded from analytics');
  });
  it('loads diagnostic history without losing valid runs or computing analytics', async () => {
    const response = { runs: [summary], errors: [{ file: 'legacy.json', message: 'APPROVED cannot materialize' }] };
    const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify(response)));
    expect(await fetchHistory('?category=REPAIR')).toEqual(response);
    expect(String(fetch.mock.calls[0]?.[0])).toContain('category=REPAIR&diagnostics=true');
  });
  it('surfaces history transport and malformed diagnostics errors', async () => {
    jest.spyOn(globalThis, 'fetch').mockResolvedValueOnce(new Response('', { status: 500 }))
      .mockResolvedValueOnce(new Response(JSON.stringify([])));
    await expect(fetchHistory()).rejects.toThrow('HTTP 500');
    await expect(fetchHistory()).rejects.toThrow('Invalid history');
  });
  it('browses persisted runs independently of a live session', () => {
    const html = render(React.createElement(StoredRunList, { runs: [summary], disabled: false, onInspect: noop, onReplay: noop }));
    for (const label of [summary.metadata.taskId, summary.metadata.runId.slice(0, 8), summary.metadata.modelName, 'Inspect', 'Replay']) expect(html).toContain(label);
  });
  it('inspection consumes the persisted artifact read-only without changing it', () => {
    const before = JSON.stringify(run);
    const html = render(React.createElement(StoredInspection, { run, summary }));
    expect(html).toContain('STORED RUN');
    expect(html).toContain('data-read-only="true"');
    expect(html).toContain('Recorded final patch');

    const candidate = run.candidates.find((item) =>
      run.semanticIterations.some((iteration) => iteration.candidateOrdinal === item.candidateOrdinal));
    if (!candidate) throw new Error('Missing persisted candidate provenance.');
    const patchHtml = render(React.createElement(StoredRunDetails, { run, summary, view: 'Patch' }));
    const renderJsonString = (value: string) => JSON.stringify(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#x27;');

    expect(patchHtml).toContain('Patch provenance');
    expect(patchHtml).toContain(`Candidate ${candidate.candidateOrdinal}`);
    expect(patchHtml).toContain('Semantic iteration');
    expect(patchHtml).toContain('Final patch');
    expect(patchHtml).toContain('Additional patch information');
    expect(patchHtml).toContain('rawPatchHash');
    expect(patchHtml).toContain(renderJsonString(candidate.patch.rawPatch));
    expect(patchHtml).toContain('appliedPatch');
    if (candidate.patch.appliedPatch !== null) {
      expect(patchHtml).toContain(renderJsonString(candidate.patch.appliedPatch));
    }
    expect(patchHtml).toContain('humanOverride');
    expect(run.session.finalizationStatus).toBe('NOT_FINALIZED');
    expect(JSON.stringify(run)).toBe(before);
  });
  it('replay uses only the existing artifact GET and pure historical presentation', async () => {
    const fetch = jest.spyOn(globalThis, 'fetch').mockResolvedValue(new Response(JSON.stringify(run)));
    const artifact = await fetchStoredRun(summary.metadata.runId);
    const before = JSON.stringify(artifact);
    expect(replayPresentation(artifact)).toEqual(replayPresentation(artifact));
    expect(JSON.stringify(artifact)).toBe(before);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(String(fetch.mock.calls[0]?.[0])).toContain('/api/experiments/');
    expect(fetch.mock.calls[0]).toHaveLength(1);
  });
  it('keeps observed zero separate from unavailable in telemetry labels', () => {
    const telemetry = { ...run.session.cumulativeTelemetry, promptTokens: 0, completionTokens: 0, tokenUsageAvailable: true,
      inferenceDurationMs: 0, oracleDurationMs: 0, oracleDurationAvailable: true };
    const props = { telemetry, currentIteration: 1, maxIterations: 1 };
    const zero = render(React.createElement(TelemetryHUD, props));
    expect(zero).toContain('0 tokens');
    expect(zero).toContain('LLM inference duration: 0 ms');
    expect(zero).toContain('Oracle duration: 0 ms');
    expect(render(React.createElement(TelemetryHUD, { ...props, telemetry: {
      ...telemetry, promptTokens: null, completionTokens: null, tokenUsageAvailable: false, oracleDurationMs: null, oracleDurationAvailable: false
    } }))).toContain('Oracle duration: Unavailable');
  });
  it('enables latest terminal HUMAN edits and supplies explicit archive/running/finalized/history reasons', () => {
    const session = { ...run.session, status: 'UNRESOLVED' as const, autonomousStatus: 'UNRESOLVED' as const, finalizationStatus: 'NOT_FINALIZED' as const };
    const context = { session, selectedIteration: session.iterations.length, archived: false, running: false, finalizing: false };
    expect(humanReadOnlyReason(context)).toBeNull();
    expect(humanReadOnlyReason({ ...context, archived: true })).toContain('read-only');
    expect(humanReadOnlyReason({ ...context, running: true })).toContain('running');
    expect(humanReadOnlyReason({ ...context, finalizing: true })).toContain('finalization');
    expect(humanReadOnlyReason({ ...context, selectedIteration: 0 })).toContain('Historical');
    expect(humanReadOnlyReason({ ...context, session: { ...session, finalizationStatus: 'APPROVED' } })).toContain('finalized');
  });
  it('allows UNCHANGED target drafts, never tests, and removes reverted or stale pending drafts', () => {
    const drafted = updateHumanDrafts({}, target, 'human edit');
    expect(pendingHumanFiles([target, testFile], drafted)).toEqual([target.path]);
    expect(updateHumanDrafts({}, testFile, 'forbidden')).toEqual({});
    expect(pendingHumanFiles([target], { 'removed.js': 'stale', [target.path]: target.modifiedContent })).toEqual([]);
    expect(updateHumanDrafts(drafted, target, target.modifiedContent)).toEqual({});
  });
  it('wires UNCHANGED TARGET as editable and TEST as explained read-only in the actual workspace component', async () => {
    const { PatchWorkspace } = await import('../client/src/components/PatchWorkspace.js');
    const props = { targetFile: target.path, files: [target, testFile], selectedFilePath: target.path,
      fallbackOriginalCode: '', fallbackModifiedCode: '', selectedDraft: undefined, dirtyFilePaths: new Set<string>(),
      findings: [], readOnly: false, readOnlyReason: null, isSelectedFileEdited: false, onSelectFile: noop, onOverrideChange: noop };
    const editable = render(React.createElement(PatchWorkspace, props));
    expect(editable).toContain('data-editor-read-only="false"');
    expect(editable).not.toContain('Human Override pendente');
    const protectedFile = render(React.createElement(PatchWorkspace, { ...props, selectedFilePath: testFile.path }));
    expect(protectedFile).toContain('data-editor-read-only="true"');
    expect(protectedFile).toContain('Authoritative test files are protected.');
  });
  it('keeps HUMAN approval separate from autonomous failure in historical presentation', () => {
    const human = { ...summary, metadata: { ...summary.metadata, autonomousStatus: 'UNRESOLVED' as const, autonomousRunSucceeded: false,
      finalizationStatus: 'APPROVED' as const, isHumanAugmented: true },
      ...(summary.analytics ? { analytics: { ...summary.analytics, autonomousSuccess: false, humanAugmented: true } } : {}) };
    const html = render(React.createElement(StoredRunDetails, { run, summary: human }));
    expect(html).toContain('Autonomous: Unresolved');
    expect(html).toContain('Human-Augmented:');
    expect(html).not.toContain('Autonomous: Succeeded');
    expect(human.metadata.autonomousRunSucceeded).toBe(false);
  });
  it('filters Recent Runs by received IDs/status/mode/model without mutating history', () => {
    const other = { ...summary, metadata: { ...summary.metadata, taskId: 'other-task', runId: 'second-run',
      autonomousStatus: 'UNRESOLVED' as const, mode: 'MULTI_AGENT' as const, modelName: 'codellama:7b' } };
    const runs = [summary, other];
    const before = JSON.stringify(runs);
    expect(visibleRuns(runs, { ...DEFAULT_RUN_FILTERS, search: 'SECOND-RUN' })).toEqual([other]);
    expect(visibleRuns(runs, { ...DEFAULT_RUN_FILTERS, status: 'UNRESOLVED', mode: 'MULTI_AGENT', model: 'codellama:7b' })).toEqual([other]);
    expect(visibleRuns(runs, { ...DEFAULT_RUN_FILTERS, search: 'not-present' })).toEqual([]);
    expect(JSON.stringify(runs)).toBe(before);
  });
  it('stratifies runs by runtime without including unknown history in a supported-runtime selection', () => {
    const python = { ...summary, runtime: 'PYTHON_PYTEST' as const,
      metadata: { ...summary.metadata, category: 'REPAIR' as const, mode: 'BASELINE' as const } };
    const java = { ...summary, runtime: 'JAVA_JUNIT' as const,
      metadata: { ...summary.metadata, category: 'CREATE' as const, mode: 'MULTI_AGENT' as const } };
    const { runtime: _runtime, ...summaryWithoutRuntime } = summary;
    const legacy = summaryWithoutRuntime;
    const runs = [python, java, legacy];

    expect(visibleRuns(runs, { ...DEFAULT_RUN_FILTERS, runtime: 'PYTHON_PYTEST' })).toEqual([python]);
    expect(visibleRuns(runs, { ...DEFAULT_RUN_FILTERS, runtime: 'JAVA_JUNIT' })).toEqual([java]);
    expect(visibleRuns(runs, { ...DEFAULT_RUN_FILTERS, runtime: 'UNKNOWN' })).toEqual([legacy]);
    expect(visibleRuns(runs, DEFAULT_RUN_FILTERS)).toHaveLength(3);
    expect(visibleRuns(runs, { ...DEFAULT_RUN_FILTERS, runtime: 'PYTHON_PYTEST',
      mode: 'BASELINE', model: 'ALL' })).toEqual([python]);
    expect(visibleRuns(runs, { ...DEFAULT_RUN_FILTERS, runtime: 'JAVA_JUNIT',
      mode: 'MULTI_AGENT' })).toEqual([java]);
    expect(visibleRuns(runs, { ...DEFAULT_RUN_FILTERS, runtime: 'PYTHON_PYTEST',
      mode: 'MULTI_AGENT' })).toEqual([]);
  });
  it('sorts and date-filters only the run list using deterministic local dates', () => {
    const now = new Date('2026-11-18T12:00:00Z');
    const runs = [0, 1, 10, 31].map((days, index) => ({ ...summary, metadata: { ...summary.metadata,
      runId: `run-${index}`, taskId: `task-${3 - index}`, timestamp: new Date(now.getTime() - days * 86400000).toISOString(),
      autonomousStatus: index % 2 ? 'UNRESOLVED' as const : 'CONVERGED' as const } }));
    expect(visibleRuns([...runs].reverse(), DEFAULT_RUN_FILTERS, now)).toEqual(runs);
    expect(visibleRuns(runs, { ...DEFAULT_RUN_FILTERS, sort: 'OLDEST' }, now)).toEqual([...runs].reverse());
    expect(visibleRuns(runs, { ...DEFAULT_RUN_FILTERS, sort: 'TASK' }, now)).toEqual([...runs].reverse());
    expect(visibleRuns(runs, { ...DEFAULT_RUN_FILTERS, sort: 'STATUS' }, now)[0]?.metadata.autonomousStatus).toBe('CONVERGED');
    expect(visibleRuns(runs, { ...DEFAULT_RUN_FILTERS, date: 'TODAY' }, now)).toHaveLength(1);
    expect(visibleRuns(runs, { ...DEFAULT_RUN_FILTERS, date: '7' }, now)).toHaveLength(2);
    expect(visibleRuns(runs, { ...DEFAULT_RUN_FILTERS, date: '30' }, now)).toHaveLength(3);
  });
  it('renders accessible Recent Runs controls with explicit runtime and legacy choices', async () => {
    const { RunListControls } = await import('../client/src/components/RunListControls.js');
    const controls = React.createElement(RunListControls, { runs: [summary], value: DEFAULT_RUN_FILTERS, onChange: noop });
    const html = render(React.createElement(ModalFrame, { title: 'Recent Runs', onClose: noop, children: controls }));
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('Close Recent Runs');
    expect(html).toContain('aria-label="Runtime"');
    expect(html).toContain('Python / pytest');
    expect(html).toContain('Java / Maven / JUnit 5');
    expect(html).toContain('Unknown / legacy');
    expect(html).toContain('Newest first');
  });
  it('exposes five Analytics sections and renders authoritative supplied values without recomputing', () => {
    const nav = render(React.createElement(AnalyticsNavigation, { value: 'Efficiency', onChange: noop }));
    expect(nav.match(/aria-pressed=/g)).toHaveLength(5);
    for (const section of ['Overview', 'Performance', 'Efficiency', 'Oracles', 'Runs']) expect(nav).toContain(section);
    if (!report.analytics) throw new Error('Missing fixture analytics.');
    const supplied = { ...report, analytics: { ...report.analytics, metrics: { ...report.analytics.metrics,
      tokens: { ...report.analytics.metrics.tokens, value: 183 } } } };
    const before = JSON.stringify(supplied);
    const overview = render(React.createElement(ResearchOverview, { report: supplied, runs: [summary] }));
    const tokenKpi = (overview.match(/<section\b[^>]*>(?:(?!<section\b).)*?<\/section>/g) ?? [])
      .find((section) => section.includes('<span>Mean tokens / run</span>'));
    expect(tokenKpi?.match(/<strong>([^<]*)<\/strong>/)?.[1]).toBe('183');
    expect(render(React.createElement(StrategyComparison, { report: supplied }))).toContain('unpaired');
    const efficiency = render(React.createElement(EfficiencyMetrics, { report: supplied, runs: [summary] }));
    expect(efficiency).toContain('<h2>Semantic Iterations</h2>');
    const oracles = render(React.createElement(OracleMetrics, {
      report: supplied, runs: [summary], category: 'ALL', onCategoryChange: noop
    }));
    const oracleTable = oracles.match(/<table class="oc-table">.*?<\/table>/)?.[0];
    expect(oracleTable).toContain('<th scope="row">Functional Tests</th>');
    expect(JSON.stringify(supplied)).toBe(before);
  });
  it('shows only observed Oracle progress and keeps the aggregate live phase explicit', async () => {
    const { PipelineStatusPanel } = await import('../client/src/components/PipelineStatusPanel.js');
    const html = render(React.createElement(PipelineStatusPanel, {
      livePhase: 'EVALUATION', autonomousStatus: null, finalizationStatus: 'NOT_FINALIZED',
      isRunning: true, replayRunId: null, executionMode: 'MULTI_AGENT', currentIteration: 1,
      maxIterations: 5, selectedIteration: 1, hasIterations: true,
      oracleResults: [{ oracle: 'APPLICABILITY', status: 'FAIL' }, { oracle: 'BUILD_SYNTAX', status: 'BLOCKED' }]
    }));
    expect(html).toContain('Applicability</strong><small>FAIL</small>');
    expect(html).toContain('Build</strong><small>BLOCKED</small>');
    expect(html).toContain('Semgrep</strong><small>Not separately observed</small>');
    expect(html).toContain('Candidate</strong><small>EVALUATION</small>');
    expect(html).not.toContain('<small>PASS</small>');
  });
});
