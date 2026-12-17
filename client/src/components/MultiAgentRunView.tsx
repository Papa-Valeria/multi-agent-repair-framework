import React from 'react';
import { Activity, AlertCircle, Check, ChevronRight, Database, FileText, Hourglass, Info, List, Shield, SlidersHorizontal, Sparkles, Trophy, User, X } from 'lucide-react';
import type { RunSummary } from '../../../src/types/analytics.js';
import type { IterationRecord, OracleName, OracleStatus, WorkbenchSessionState } from '../../../src/types/domain.js';
import type { CandidateV5 } from '../../../src/types/experimentV5.js';
import type { ExperimentCategory, LivePipelinePhase } from '../types.js';
import { MODEL_PRESETS, RUNTIME_PROFILES, type RuntimeSettings } from '../utils/runtimeSettings.js';
import { formatDuration, formatNumber, formatTokens, oracleLabel } from '../utils/semanticDisplay.js';
import { PipelineEventStream } from './PipelineEventStream.js';

type RunState = 'RUNNING' | 'CONVERGED' | 'UNRESOLVED' | 'FAILED';

interface Props {
  readonly state: RunState;
  readonly session: WorkbenchSessionState | null;
  readonly inspectionObserved?: boolean;
  readonly candidateObserved?: boolean;
  readonly taskId: string;
  readonly repoPath: string;
  readonly category: ExperimentCategory;
  readonly targetFiles: readonly string[];
  readonly testFiles: readonly string[];
  readonly settings: RuntimeSettings | null;
  readonly livePhase: LivePipelinePhase | null;
  readonly summary: RunSummary | undefined;
  readonly record: IterationRecord | undefined;
  readonly artifactCandidate: CandidateV5 | undefined;
  readonly workspaceAvailable: boolean;
  readonly patchSection: React.ReactNode;
  readonly humanActions: React.ReactNode;
  readonly advancedDetails: React.ReactNode;
  readonly logs: readonly string[];
}

function observationTone(status: OracleStatus | undefined): string {
  switch (status) {
    case 'PASS': return 'completed';
    case 'FAIL':
    case 'EXECUTION_ERROR': return 'failed';
    case 'BLOCKED': return 'blocked';
    default: return 'unobserved';
  }
}

export function MultiAgentRunView({
  state, session, inspectionObserved, candidateObserved, taskId, repoPath, category, targetFiles, testFiles, settings, livePhase,
  summary, record, artifactCandidate, workspaceAvailable, patchSection, humanActions, advancedDetails, logs
}: Props): React.JSX.Element {
  const running = state === 'RUNNING';
  const PipelineIcon = running ? Info : state === 'CONVERGED' ? Sparkles : state === 'FAILED' ? SlidersHorizontal : List;
  const metrics = running ? undefined : summary?.analytics?.metrics;
  const telemetry = running ? undefined : session?.cumulativeTelemetry;
  const tokens = telemetry?.tokenUsageAvailable && telemetry.promptTokens !== null && telemetry.completionTokens !== null
    ? telemetry.promptTokens + telemetry.completionTokens : null;
  const tokenText = formatTokens(!running && summary ? metrics?.tokens : tokens, '\u2014');
  const inference = formatDuration(!running && summary ? metrics?.inferenceDurationMs : telemetry?.inferenceDurationMs, '\u2014');
  const oracleTime = formatDuration(!running && summary ? metrics?.oracleDurationMs
    : telemetry?.oracleDurationAvailable ? telemetry.oracleDurationMs : null, '\u2014');
  const totalTime = formatDuration(!running && summary ? metrics?.totalDurationMs : telemetry?.totalDurationMs, '\u2014');
  const cpuTime = formatDuration(!running && summary ? metrics?.orchestrationOverheadMs : telemetry?.orchestrationOverheadMs, '\u2014');
  const semanticIterations = formatNumber(metrics?.semanticIterations, '\u2014');
  const attempts = formatNumber(metrics?.technicalAttempts, '\u2014');
  const iterationTarget = !running && session && session.maxIterations > 0
    ? `${formatNumber(session.currentIteration, '\u2014')} / ${formatNumber(session.maxIterations, '\u2014')}` : '\u2014';
  const phase = running && livePhase ? { INSPECTION: 'Inspection', EVALUATION: 'Evaluation', REFINEMENT: 'Refinement' }[livePhase] : 'Not observed';
  const model = running
    ? MODEL_PRESETS.find((item) => item.identifier === settings?.modelIdentifier)?.label ?? settings?.modelIdentifier ?? '\u2014'
    : settings?.modelIdentifier ?? summary?.metadata.modelName ?? '\u2014';
  const runtime = settings ? RUNTIME_PROFILES[settings.runtimeProfile].runLabel : '\u2014';
  const language = settings ? RUNTIME_PROFILES[settings.runtimeProfile].language : '\u2014';
  const selectedRecord = running ? undefined : record;
  const rawPatch = running ? undefined : selectedRecord ? selectedRecord.patchDiff
    : artifactCandidate?.patch.rawPatch ?? (session?.iterations.length === 0 ? session.finalPatch : undefined);
  const patchUsesWorkspace = !running && workspaceAvailable && selectedRecord?.isApplicable === true;
  const oracleStatus = (oracle: OracleName) => selectedRecord?.verification.oracleResults.find((item) => item.oracle === oracle)?.status;
  const steps = [
    { label: 'Inspection', help: 'Analyze task\nand context', current: running && livePhase === 'INSPECTION',
      observed: !running && inspectionObserved,
      observationLabel: running ? undefined : inspectionObserved ? 'Observed' : 'Not observed' },
    { label: 'Candidate', help: 'Generate\ncandidate patch', observed: !running && candidateObserved,
      observationLabel: running ? undefined : candidateObserved ? 'Observed' : 'Not observed' },
    { label: 'Applicability', help: 'Check patch\napplicability', oracle: 'APPLICABILITY' as const },
    { label: 'Build', help: 'Compile and\ncheck syntax', oracle: 'BUILD_SYNTAX' as const },
    { label: 'Semgrep', help: 'Static analysis\n(SAST)', oracle: 'SEMGREP' as const },
    { label: 'Functional Test', help: 'Run test harness', oracle: 'FUNCTIONAL_TEST' as const },
    { label: 'Refinement', help: 'Self-refinement\n(if needed)', current: running && livePhase === 'REFINEMENT' }
  ];
  const legend = <ul className="ma-legend" aria-label="Pipeline status legend">{[
    ['completed', 'Completed'], ...(running ? [['current', 'Current']] : []),
    ...(!running && (inspectionObserved || candidateObserved) ? [['observed', 'Observed']] : []),
    ['unobserved', 'Not observed'], ['failed', 'Failed'], ['blocked', 'Blocked']
  ].map(([tone, label]) => <li key={tone}><i data-state={tone} className="pipeline-marker" aria-hidden="true">
    {tone === 'completed' ? <Check size={10} /> : tone === 'failed' ? <X size={10} /> : null}
  </i>{label}</li>)}</ul>;
  const humanSection = <section className="ma-card ma-human" aria-label="Human finalization">
    <h2><User size={20} aria-hidden="true" />Human finalization</h2>
    {running || !session
      ? <><div className="ma-human-status"><Hourglass size={20} aria-hidden="true" />
          <div><strong>Available after autonomous execution completes</strong></div></div>
        <p>Human approval or rejection does not change the autonomous outcome.</p></>
      : <><div className="ma-human-status" data-finalization={session.finalizationStatus}>
          {session.finalizationStatus === 'APPROVED' ? <Check size={20} aria-hidden="true" />
            : session.finalizationStatus === 'REJECTED' ? <X size={20} aria-hidden="true" /> : <Hourglass size={20} aria-hidden="true" />}
          <div><strong>{session.finalizationStatus === 'APPROVED' ? 'Approved'
            : session.finalizationStatus === 'REJECTED' ? 'Rejected' : 'Not finalized'}</strong></div>
        </div>{humanActions}</>}
  </section>;
  const executionLog = <PipelineEventStream logs={logs} isRunning={running} baselineRunning={running} baselineTerminal={!running} />;
  const advancedSection = <details className="ma-advanced execution-advanced"><summary><ChevronRight size={16} aria-hidden="true" />
    <div><strong>Advanced execution details</strong><small>Read-only configuration and available iterations/candidates.</small></div>
  </summary>{advancedDetails}</details>;
  const telemetryFields = [
    ['Total tokens', tokenText],
    ...(!running ? [
      ['Prompt tokens', formatTokens(summary ? metrics?.promptTokens : telemetry?.tokenUsageAvailable ? telemetry.promptTokens : null, '\u2014')],
      ['Completion tokens', formatTokens(summary ? metrics?.completionTokens : telemetry?.tokenUsageAvailable ? telemetry.completionTokens : null, '\u2014')]
    ] : []),
    ['Inference time', inference], ['Oracle time', oracleTime], ['Total autonomous time', totalTime],
    ...(!running ? [
      ['CPU time (diagnostic)', cpuTime], ['Recorded iterations', formatNumber(session?.iterations.length, '\u2014')],
      ['Maximum iteration budget', formatNumber(session?.maxIterations, '\u2014')], ['Semantic iterations', semanticIterations],
      ['Model invocations', '\u2014'], ['Technical attempts', attempts]
    ] : [])
  ];
  const executionFields = [
    ['Strategy', 'Multi-Agent (Coder + Reviewer + Self-Refinement)'],
    ['Model', model], ['Runtime', runtime], ['Language', language],
    ['Iteration progress', iterationTarget], ['Target files', String(targetFiles.length)],
    ['Authoritative tests', String(testFiles.length)],
    ...(!running ? [['Completed', '\u2014']] : [['Start time', '\u2014'], ['Elapsed time', '\u2014']])
  ];

  return <>
    <header className="ma-heading execution-run-header" aria-label="Run header"><div className="ma-hero">
      {running && <span className="ma-live-label">LIVE SESSION</span>}
      <div className="ma-title"><h1>Multi-Agent Run</h1></div>
      <p><span>Task {taskId}</span><span>{'\u2022'}</span><span>{category}</span><span>{'\u2022'}</span>
        <span className="ma-header-repo" title={repoPath}>{repoPath}</span></p>
    </div></header>
    <div className="ma-content">
      <section className="ma-card ma-pipeline" aria-label="Execution pipeline">
        <header><PipelineIcon size={20} aria-hidden="true" /><div><h2>Execution pipeline</h2>
          <p>{running ? 'Current macro-phase; no oracle verdicts inferred.' : 'Recorded oracle verdicts for the selected candidate.'}</p></div></header>
        <ol>{steps.map((step) => {
          const status = step.oracle ? oracleStatus(step.oracle) : undefined;
          const tone = step.current ? 'current' : step.observed ? 'observed' : observationTone(status);
          return <li key={step.label} data-state={tone}><span className="ma-step-marker pipeline-marker" aria-hidden="true">
            {status === 'PASS' ? <Check size={10} /> : status === 'FAIL' || status === 'EXECUTION_ERROR' ? <X size={10} /> : null}</span>
            <strong>{step.label}</strong><small>{step.help}</small><span className="ma-sr-only">{step.current ? 'Current' : step.observationLabel ?? oracleLabel(status)}</span></li>;
        })}</ol>
        {legend}
      </section>
      {running ? <section className="ma-autonomous" aria-label="Autonomous outcome">
        <PipelineIcon size={25} aria-hidden="true" />
        <div><h2>Autonomous outcome</h2><strong>RUNNING</strong>
          <small>Terminal outcome not yet observed. Current phase: {phase}.</small></div>
      </section> : <section className="ma-autonomous" aria-label="Autonomous outcome">
        {state === 'CONVERGED' ? <Trophy size={25} aria-hidden="true" /> : <AlertCircle size={25} aria-hidden="true" />}
        <div><h2>Autonomous outcome</h2><strong>{state}</strong><small>Human finalization does not change this outcome.</small>
        {(state !== 'CONVERGED' || session?.failure || session?.terminationReason || session?.rollbackResult) && <section className="ma-failure">
          <h2><FileText size={19} aria-hidden="true" />{state === 'FAILED' ? 'Failure details' : 'Termination details'}</h2>
          <dl>{(state === 'FAILED' || session?.failure) && <><dt>Failure type</dt><dd>{session?.failure?.category ?? 'Not observed'}</dd>
            <dt>Failure phase</dt><dd>{session?.failure?.phase ?? 'Not observed'}</dd></>}
            {session?.failure && <><dt>Failure reason</dt><dd>{session.failure.message}</dd></>}
            {((session?.terminationReason && session.terminationReason !== session.failure?.message) || (!session?.failure && state !== 'CONVERGED')) &&
              <><dt>Termination reason</dt><dd>{session?.terminationReason ?? 'Not observed'}</dd></>}
            {state !== 'CONVERGED' && <><dt>Technical attempts</dt><dd>{attempts}</dd></>}
            {session?.rollbackResult && <><dt>Rollback result</dt><dd>{session.rollbackResult.status}</dd>
              {session.rollbackResult.message && <><dt>Rollback details</dt><dd>{session.rollbackResult.message}</dd></>}
              <dt>Repository clean after rollback</dt><dd>{session.rollbackResult.repositoryClean ? 'Yes' : 'No'}</dd>
              <dt>Working tree after rollback</dt><dd>{session.rollbackResult.workingTreeStatus || '\u2014'}</dd></>}
          </dl>
        </section>}</div>
      </section>}
      <div className="ma-evidence">
        <section className="ma-card ma-verification" aria-label="Verification results"><header><Shield size={21} aria-hidden="true" /><div>
          <h2>Verification {running ? '(current observations)' : 'results'}</h2><p>Observed Oracle results for the selected candidate.</p></div></header>
          <ul>{([
            ['APPLICABILITY', 'Applicability'], ['BUILD_SYNTAX', 'Build / Syntax'], ['SEMGREP', 'Semgrep SAST'], ['FUNCTIONAL_TEST', 'Functional Tests']
          ] as const).filter(([oracle]) => !running || oracle !== 'APPLICABILITY').map(([oracle, label]) => {
            const status = oracleStatus(oracle);
            const result = selectedRecord?.verification.oracleResults.find((item) => item.oracle === oracle);
            const report = result?.oracle === 'FUNCTIONAL_TEST' ? result.evidence.report : undefined;
            const detail = result?.oracle === 'APPLICABILITY' ? result.evidence.reason ?? result.summary
              : (status === 'PASS' || status === 'FAIL') && result?.oracle === 'SEMGREP'
              ? `${formatNumber(result.evidence.findings.length, '\u2014')} findings`
              : (status === 'PASS' || status === 'FAIL') && report?.oracleStatus === status
                ? `${formatNumber(report.passedTests, '\u2014')}/${formatNumber(report.totalTests, '\u2014')} passed`
                : (!running ? result?.blockedReason ?? result?.summary : undefined) ?? '\u2014';
            return <li key={oracle} data-state={observationTone(status)}><span className="ma-result-marker" /><strong>{label}</strong>
              <span className="ma-oracle-status" aria-label={oracleLabel(status)}>
                {status === 'PASS' ? 'Passed' : status === 'FAIL' ? 'Failed' : status === 'BLOCKED' ? 'Blocked'
                  : status === 'EXECUTION_ERROR' ? 'Execution error' : status === 'NOT_AVAILABLE' ? 'Not available' : 'Not observed'}
              </span><small>{detail}</small></li>;
          })}</ul>
        </section>
        <section className="ma-card ma-patch" aria-label="Patch Workspace">
          <h2><FileText size={20} aria-hidden="true" />Patch Workspace
            {selectedRecord && <small> (iteration {selectedRecord.iteration})</small>}</h2>
          {patchUsesWorkspace ? patchSection : <>
            {rawPatch ? <><p>Recorded artifact (read-only), not presented as an applied workspace patch.</p><pre>{rawPatch}</pre></>
              : <div className="ma-patch-empty"><strong>{running ? 'No candidate patch observed.' : 'No selected patch artifact observed.'}</strong>
                <small>{running ? 'Read-only during execution.' : 'Recorded artifacts remain available in Advanced execution details.'}</small>
                <FileText size={32} aria-hidden="true" /></div>}
            {!running && workspaceAvailable && patchSection}
          </>}
        </section>
      </div>
      {humanSection}
      <section className="ma-card ma-execution-details execution-details" aria-label="Execution details">
        <h2><Activity size={20} aria-hidden="true" />Execution details</h2>
        <dl>{executionFields.map(([label, value]) => <React.Fragment key={label}><dt>{label}</dt><dd title={value}>{value}</dd></React.Fragment>)}</dl>
        {advancedSection}
      </section>
      <section className="ma-telemetry-logs" aria-label="Telemetry and logs">
        <h2 className="execution-group-heading">Telemetry &amp; Logs</h2>
        <section className="ma-card ma-telemetry" aria-label={running ? 'Telemetry live' : 'Telemetry'}>
          <h2><Database size={20} aria-hidden="true" />Telemetry {running && '(live)'}</h2>
          <dl>{telemetryFields.map(([label, value]) => <React.Fragment key={label}><dt>{label}</dt><dd>{value}</dd></React.Fragment>)}</dl>
        </section>
        {state === 'CONVERGED' ? <details className="surface"><summary>Execution log</summary>{executionLog}</details> : executionLog}
      </section>
    </div>
  </>;
}
