import React from 'react';
import { AlertCircle, Check, ChevronRight, Database, FileText, Hourglass, List, Shield, Trophy, User, X } from 'lucide-react';
import type { CandidateV5 } from '../../../src/types/experimentV5.js';
import type { RunSummary } from '../../../src/types/analytics.js';
import type { IterationRecord, OracleName, OracleStatus, WorkbenchSessionState } from '../../../src/types/domain.js';
import { RUNTIME_PROFILES, type RuntimeSettings } from '../utils/runtimeSettings.js';
import { formatDuration, formatNumber, formatTokens, oracleLabel } from '../utils/semanticDisplay.js';
import { PipelineEventStream } from './PipelineEventStream.js';

export type BaselineTerminalOutcome = 'CONVERGED' | 'UNRESOLVED' | 'FAILED';

interface Props {
  readonly outcome: BaselineTerminalOutcome;
  readonly session: WorkbenchSessionState;
  readonly inspectionObserved?: boolean;
  readonly candidateObserved?: boolean;
  readonly repoPath: string;
  readonly settings: RuntimeSettings | null;
  readonly summary: RunSummary | undefined;
  readonly record: IterationRecord | undefined;
  readonly artifactCandidate: CandidateV5 | undefined;
  readonly workspaceAvailable: boolean;
  readonly patchSection: React.ReactNode;
  readonly humanActions: React.ReactNode;
  readonly advancedDetails: React.ReactNode;
  readonly logs: readonly string[];
}

function tone(status: OracleStatus | undefined): string {
  switch (status) {
    case 'PASS': return 'completed';
    case 'FAIL':
    case 'EXECUTION_ERROR': return 'failed';
    case 'BLOCKED': return 'blocked';
    default: return 'unobserved';
  }
}

export function BaselineTerminalView({
  outcome, session, inspectionObserved, candidateObserved, repoPath, settings, summary, record, artifactCandidate,
  workspaceAvailable, patchSection, humanActions, advancedDetails, logs
}: Props): React.JSX.Element {
  const metrics = summary?.analytics?.metrics;
  const telemetry = session.cumulativeTelemetry;
  const tokens = telemetry.tokenUsageAvailable && telemetry.promptTokens !== null && telemetry.completionTokens !== null
    ? telemetry.promptTokens + telemetry.completionTokens : null;
  const tokenText = formatTokens(summary ? metrics?.tokens : tokens, '\u2014');
  const inference = formatDuration(summary ? metrics?.inferenceDurationMs : telemetry.inferenceDurationMs, '\u2014');
  const oracleTime = formatDuration(summary ? metrics?.oracleDurationMs
    : telemetry.oracleDurationAvailable ? telemetry.oracleDurationMs : null, '\u2014');
  const totalTime = formatDuration(summary ? metrics?.totalDurationMs : telemetry.totalDurationMs, '\u2014');
  const cpuTime = formatDuration(summary ? metrics?.orchestrationOverheadMs : telemetry.orchestrationOverheadMs, '\u2014');
  const semanticIterations = formatNumber(metrics?.semanticIterations, '\u2014');
  const attempts = formatNumber(metrics?.technicalAttempts, '\u2014');
  const model = settings?.modelIdentifier ?? summary?.metadata.modelName ?? '\u2014';
  const runtime = settings ? RUNTIME_PROFILES[settings.runtimeProfile].runLabel : '\u2014';
  const language = settings ? RUNTIME_PROFILES[settings.runtimeProfile].language : '\u2014';
  const rawPatch = record ? record.patchDiff : artifactCandidate?.patch.rawPatch || session.finalPatch;
  const patchUsesWorkspace = workspaceAvailable && record?.isApplicable === true;
  const oracleStatus = (oracle: OracleName): OracleStatus | undefined =>
    record?.verification.oracleResults.find((item) => item.oracle === oracle)?.status ??
    (!record && oracle === 'APPLICABILITY' ? artifactCandidate?.applicability.status : undefined);
  const steps = [
    { label: 'Inspection', help: 'Analyze task\nand context', observed: inspectionObserved,
      observationLabel: inspectionObserved ? 'Observed' : 'Not observed' },
    { label: 'Candidate', help: 'Generate\ncandidate patch', observed: candidateObserved,
      observationLabel: candidateObserved ? 'Observed' : 'Not observed' },
    { label: 'Applicability', help: 'Check patch\napplicability', oracle: 'APPLICABILITY' as const },
    { label: 'Build', help: 'Compile and\ncheck syntax', oracle: 'BUILD_SYNTAX' as const },
    { label: 'Semgrep', help: 'Static analysis\n(SAST)', oracle: 'SEMGREP' as const },
    { label: 'Functional Test', help: 'Run test harness', oracle: 'FUNCTIONAL_TEST' as const },
    { label: 'Complete', help: 'Finalize outcome' }
  ];
  const runFields = [
    ['Strategy', 'Baseline (Single-Agent)'], ['Model', model], ['Runtime', runtime], ['Language', language],
    ['Completed', '\u2014'], ['Target files', formatNumber(session.targetFiles.length, '\u2014')],
    ['Authoritative tests', formatNumber(session.testFiles.length, '\u2014')]
  ];
  const telemetryFields = [
    ['Total tokens', tokenText],
    ['Prompt tokens', formatTokens(summary ? metrics?.promptTokens : telemetry.tokenUsageAvailable ? telemetry.promptTokens : null, '\u2014')],
    ['Completion tokens', formatTokens(summary ? metrics?.completionTokens : telemetry.tokenUsageAvailable ? telemetry.completionTokens : null, '\u2014')],
    ['Inference time', inference], ['Oracle time', oracleTime],
    ['Total autonomous time', totalTime], ['CPU time (diagnostic)', cpuTime],
    ['Recorded iterations', formatNumber(session.iterations.length, '\u2014')],
    ['Maximum iteration budget', formatNumber(session.maxIterations, '\u2014')],
    ['Semantic iterations', semanticIterations],
    ['Model invocations', '\u2014'], ['Technical attempts', attempts]
  ];
  const humanLabel = session.finalizationStatus === 'APPROVED' ? 'Approved'
    : session.finalizationStatus === 'REJECTED' ? 'Rejected' : 'Not finalized';
  const executionLog = <PipelineEventStream logs={logs} isRunning={false} baselineTerminal />;
  const advancedSection = <details className="terminal-advanced execution-advanced"><summary><ChevronRight size={16} aria-hidden="true" />
    <div><strong>Advanced execution details</strong><small>Read-only configuration, iterations and candidates.</small></div>
  </summary>{advancedDetails}</details>;

  return <>
    <header className="terminal-heading execution-run-header" aria-label="Run header"><div>
      <div className="terminal-title"><h1>Baseline Run</h1></div>
      <p><span>Task {session.taskId}</span><span>{'\u2022'}</span><span>{session.category}</span><span>{'\u2022'}</span>
        <span className="terminal-header-repo" title={repoPath}>{repoPath}</span></p>
    </div>
    </header>
    <div className="terminal-content">
      <section className="terminal-card terminal-pipeline" aria-label="Execution pipeline">
        <header><List size={20} aria-hidden="true" /><div><h2>Execution pipeline</h2><p>Recorded oracle verdicts for the selected candidate.</p></div></header>
        <ol>{steps.map((step) => {
          const status = step.oracle ? oracleStatus(step.oracle) : undefined;
          return <li key={step.label} data-state={step.observed ? 'observed' : tone(status)}><span className="terminal-step-marker pipeline-marker" aria-hidden="true">
            {status === 'PASS' ? <Check size={10} /> : status === 'FAIL' || status === 'EXECUTION_ERROR' ? <X size={10} /> : null}</span>
            <strong>{step.label}</strong><small>{step.help}</small><span className="terminal-sr-only">{step.observationLabel ?? oracleLabel(status)}</span></li>;
        })}</ol>
        <ul className="terminal-pipeline-legend" aria-label="Pipeline status legend">{[
          ['completed', 'Completed'], ...(inspectionObserved || candidateObserved ? [['observed', 'Observed']] : []),
          ['unobserved', 'Not observed'], ['failed', 'Failed'], ['blocked', 'Blocked']
        ].map(([state, label]) => <li key={state}><i data-state={state} className="pipeline-marker" aria-hidden="true">
          {state === 'completed' ? <Check size={10} /> : state === 'failed' ? <X size={10} /> : null}
        </i>{label}</li>)}</ul>
      </section>
      <section className="terminal-autonomous" aria-label="Autonomous outcome">
        {outcome === 'CONVERGED' ? <Trophy size={24} aria-hidden="true" /> : <AlertCircle size={24} aria-hidden="true" />}
        <div><h2>Autonomous outcome</h2><strong>{outcome}</strong><small>Human finalization does not change this outcome.</small>
        {(outcome !== 'CONVERGED' || session.failure || session.terminationReason || session.rollbackResult) && <section className="terminal-failure">
          <h2><FileText size={18} aria-hidden="true" />{outcome === 'FAILED' ? 'Failure details' : 'Termination details'}</h2>
          <dl>{(outcome === 'FAILED' || session.failure) && <><dt>Failure type</dt><dd>{session.failure?.category ?? 'Not observed'}</dd>
            <dt>Failure phase</dt><dd>{session.failure?.phase ?? 'Not observed'}</dd></>}
            {session.failure && <><dt>Failure reason</dt><dd>{session.failure.message}</dd></>}
            {((session.terminationReason && session.terminationReason !== session.failure?.message) || (!session.failure && outcome !== 'CONVERGED')) &&
              <><dt>Termination reason</dt><dd>{session.terminationReason ?? 'Not observed'}</dd></>}
            {outcome !== 'CONVERGED' && <><dt>Technical attempts</dt><dd>{attempts}</dd></>}
            {session.rollbackResult && <><dt>Rollback result</dt><dd>{session.rollbackResult.status}</dd>
              {session.rollbackResult.message && <><dt>Rollback details</dt><dd>{session.rollbackResult.message}</dd></>}
              <dt>Repository clean after rollback</dt><dd>{session.rollbackResult.repositoryClean ? 'Yes' : 'No'}</dd>
              <dt>Working tree after rollback</dt><dd>{session.rollbackResult.workingTreeStatus || '\u2014'}</dd></>}
          </dl>
        </section>}</div>
      </section>
      <div className="terminal-evidence">
        <section className="terminal-card terminal-verification" aria-label="Verification results"><header><Shield size={20} aria-hidden="true" /><div>
          <h2>Verification results</h2><p>Observed Oracle results for the selected candidate.</p></div></header>
          <ul>{([
            ['APPLICABILITY', 'Applicability'], ['BUILD_SYNTAX', 'Build / Syntax'], ['SEMGREP', 'Semgrep SAST'], ['FUNCTIONAL_TEST', 'Functional Tests']
          ] as const).map(([oracle, label]) => {
            const result = record?.verification.oracleResults.find((item) => item.oracle === oracle);
            const status = result?.status;
            const report = result?.oracle === 'FUNCTIONAL_TEST' ? result.evidence.report : undefined;
            const detail = result?.oracle === 'APPLICABILITY' ? result.evidence.reason ?? result.summary
              : (status === 'PASS' || status === 'FAIL') && result?.oracle === 'SEMGREP'
              ? `${formatNumber(result.evidence.findings.length, '\u2014')} findings`
              : (status === 'PASS' || status === 'FAIL') && report?.oracleStatus === status
                ? `${formatNumber(report.passedTests, '\u2014')}/${formatNumber(report.totalTests, '\u2014')} passed`
                : result?.blockedReason ?? result?.summary ?? '\u2014';
            return <li key={oracle} data-state={tone(status)}><span className="terminal-result-marker" /><strong>{label}</strong>
              <span className="terminal-oracle-status" aria-label={oracleLabel(status)}>
                {status === 'PASS' ? 'Passed' : status === 'FAIL' ? 'Failed' : status === 'BLOCKED' ? 'Blocked'
                  : status === 'EXECUTION_ERROR' ? 'Execution error' : status === 'NOT_AVAILABLE' ? 'Not available' : 'Not observed'}
              </span><small>{detail}</small></li>;
          })}</ul>
        </section>
        <section className="terminal-card terminal-patch" aria-label="Patch Workspace">
          <h2><FileText size={19} aria-hidden="true" />Patch Workspace
            {record && <small> (iteration {record.iteration})</small>}</h2>
          {patchUsesWorkspace ? patchSection : <>
            {rawPatch ? <><p>Recorded artifact (read-only), not presented as an applied workspace patch.</p>
              <pre>{rawPatch}</pre></> : <p className="terminal-patch-empty">No patch artifact observed.</p>}
            {workspaceAvailable && patchSection}
          </>}
        </section>
      </div>
      <section className="terminal-card terminal-human" aria-label="Human finalization"><h2><User size={19} aria-hidden="true" />Human finalization</h2>
        <div className="terminal-human-status" data-finalization={session.finalizationStatus}>
          {session.finalizationStatus === 'APPROVED' ? <Check size={19} aria-hidden="true" />
            : session.finalizationStatus === 'REJECTED' ? <X size={19} aria-hidden="true" /> : <Hourglass size={19} aria-hidden="true" />}
          <div><strong>{humanLabel}</strong></div></div>{humanActions}
      </section>
      <section className="terminal-card terminal-run-summary execution-details" aria-label="Execution details">
        <h2><FileText size={19} aria-hidden="true" />Execution details</h2>
        <dl>{runFields.map(([label, value]) => <React.Fragment key={label}><dt>{label}</dt><dd title={value}>{value}</dd></React.Fragment>)}</dl>
        {advancedSection}
      </section>
      <section className="terminal-telemetry-logs" aria-label="Telemetry and logs">
        <h2 className="execution-group-heading">Telemetry &amp; Logs</h2>
        <section className="terminal-card terminal-telemetry" aria-label="Telemetry">
          <h2><Database size={19} aria-hidden="true" />Telemetry</h2>
          <dl>{telemetryFields.map(([label, value]) => <React.Fragment key={label}><dt>{label}</dt><dd>{value}</dd></React.Fragment>)}</dl>
        </section>
        {outcome === 'CONVERGED' ? <details className="surface"><summary>Execution log</summary>{executionLog}</details> : executionLog}
      </section>
    </div>
  </>;
}
