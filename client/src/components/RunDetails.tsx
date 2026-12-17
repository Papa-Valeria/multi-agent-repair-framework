import React, { useState } from 'react';
import { BarChart3, CheckCircle2, Circle, CircleAlert, CircleX, Clock3, Database, FileText, Filter, FlaskConical, Info, ListChecks, ShieldCheck, Trophy, UserRound } from 'lucide-react';
import type { RunSummary } from '../../../src/types/analytics.js';
import type { PatchProvenanceV5 } from '../../../src/types/experimentV5.js';
import type { PersistedStoredRun } from '../../../src/types/storedRun.js';
import { autonomousLabel, formatBoolean, formatComparability, formatDuration, formatNumber, formatTokens, oracleLabel, replayPresentation } from '../utils/semanticDisplay.js';

const COUNTERS = [
  ['semanticIterations', 'Semantic iterations'], ['technicalAttempts', 'Technical attempts'],
  ['coderInvocations', 'Coder invocations'], ['reviewerInvocations', 'Reviewer invocations'],
  ['candidates', 'Candidates'], ['appliedCandidates', 'Applied candidates (not verified count)']
] as const;
const panel: React.CSSProperties = { background: 'var(--surface, #fff)', padding: 20, border: '1px solid var(--border, #e2e8f0)', borderRadius: 12, overflowWrap: 'anywhere', minWidth: 0 };

export function RunSummaryDetails({ run }: { readonly run: RunSummary }): React.JSX.Element {
  const view = run.analytics;
  return <section aria-label="Run details" style={panel}>
    <strong>{autonomousLabel(run.metadata.autonomousStatus)}</strong>
    <p>Human finalization: {run.metadata.finalizationStatus}; Human-Augmented:{' '}
      {formatBoolean(view?.humanAugmented, 'Unknown')}. Human finalization does not change autonomous success.</p>
    <p>{formatComparability(view?.comparability)}</p>
    <p>Run {run.metadata.runId}; schema {formatNumber(run.schemaVersion)}; {run.metadata.category};{' '}
      {run.metadata.mode === 'BASELINE' ? 'Baseline' : 'Multi-Agent'}</p>
    <p>Termination reason: {view?.terminationReason ?? 'Not observed'}; Failure category: {view?.failureCategory ?? 'Not observed'}</p>
    <dl>{COUNTERS.map(([name, label]) => <React.Fragment key={name}>
      <dt>{label}</dt><dd>{formatNumber(view?.metrics[name], run.schemaVersion === 5 ? 'Unavailable' : 'Unknown — legacy counter not recorded')}</dd>
    </React.Fragment>)}</dl>
    <p>Coder: {formatTokens(view?.metrics.coderTokens)}; Reviewer: {formatTokens(view?.metrics.reviewerTokens)};
      {' '}Total: {formatTokens(view?.metrics.tokens)}.</p>
    <p>Inference: {formatDuration(view?.metrics.inferenceDurationMs)}; Oracle: {formatDuration(view?.metrics.oracleDurationMs)}.</p>
  </section>;
}

function PatchProvenance({ patch }: { readonly patch: PatchProvenanceV5 }): React.JSX.Element {
  return <div>
    <details><summary>RAW patch</summary><pre style={{ overflowX: 'auto' }}>{patch.rawPatch}</pre></details>
    {patch.normalizedPatch === null ? <p>Normalized patch: Not observed</p>
      : <details><summary>NORMALIZED patch ({patch.normalization})</summary><pre style={{ overflowX: 'auto' }}>{patch.normalizedPatch}</pre></details>}
    {patch.appliedPatch === null ? <p>Not applied</p>
      : <details><summary>APPLIED patch</summary><pre style={{ overflowX: 'auto' }}>{patch.appliedPatch}</pre></details>}
  </div>;
}

type StoredView = 'Overview' | 'Timeline' | 'Oracles' | 'Patch' | 'Telemetry';

function RecordedFields({ value, metricsOnly = false }: { readonly value: unknown; readonly metricsOnly?: boolean }): React.JSX.Element {
  const fields: { label: string; value: string }[] = [];
  const collect = (item: unknown, path: string, depth: number) => {
    if (item === null || item === undefined || depth > 5) return;
    if (typeof item === 'object') {
      Object.entries(item).forEach(([key, child]) => collect(child, path ? `${path} / ${key}` : key, depth + 1));
    } else if ((typeof item === 'number' || typeof item === 'boolean' || typeof item === 'string') &&
      String(item).length <= 180 && (!metricsOnly || /token|duration|attempt|invocation|elapsed/i.test(path))) {
      fields.push({ label: path, value: String(item) });
    }
  };
  collect(value, '', 0);
  return <dl>{fields.map((field) => <React.Fragment key={field.label}><dt>{field.label}</dt><dd>{field.value}</dd></React.Fragment>)}</dl>;
}

function RecordedPatch({ patch }: { readonly patch: PatchProvenanceV5 }): React.JSX.Element {
  const text = patch.appliedPatch ?? patch.normalizedPatch ?? patch.rawPatch;
  const sections = text.split(/(?=^diff --git )/m).filter((part) => part.trim());
  const files = sections.flatMap((part, index) => {
    const path = part.match(/^\+\+\+ (.+)$/m)?.[1]?.replace(/\t.*$/, '').replace(/^b\//, '');
    return path && path !== '/dev/null' ? [{ path, index }] : [];
  });
  const [selected, setSelected] = useState<number | null>(null);
  return <div className="stored-patch-layout">
    {files.length > 0 && <nav aria-label="Files in patch" className="stored-file-list"><h4>Files in patch</h4>
      <button aria-pressed={selected === null} onClick={() => setSelected(null)}>Complete patch</button>
      {files.map((file) => <button key={`${file.index}-${file.path}`} aria-pressed={selected === file.index}
        onClick={() => setSelected(file.index)}>{file.path}</button>)}</nav>}
    <div><p className="stored-caption">{patch.appliedPatch !== null ? 'Applied patch' : patch.normalizedPatch !== null ? 'Normalized patch' : 'Raw patch'}
      {' '}· Normalization: {patch.normalization}</p>
      <pre className="stored-diff">{selected === null ? text : sections[selected]}</pre>
      <details className="stored-raw"><summary>Additional patch representations</summary><PatchProvenance patch={patch} /></details>
    </div>
  </div>;
}

export function storedRunRepository(run: PersistedStoredRun): string | undefined {
  return 'repoPath' in run && typeof run.repoPath === 'string' && run.repoPath.trim() ? run.repoPath : undefined;
}

function StoredOverview({ run, summary }: {
  readonly run: PersistedStoredRun; readonly summary: RunSummary | undefined;
}): React.JSX.Element {
  const v5 = run.schemaVersion === 5 ? run : null;
  const metrics = summary?.analytics?.metrics;
  const telemetry = run.session.cumulativeTelemetry;
  const repository = storedRunRepository(run);
  const strategy = summary?.metadata.mode === 'BASELINE' ? 'Baseline' : summary?.metadata.mode === 'MULTI_AGENT' ? 'Multi-Agent' : undefined;
  const iteration = run.session.iterations.find((item) => item.iteration === run.session.currentIteration);
  const verification = v5?.semanticIterations.find((item) => item.verifiedIteration === run.session.currentIteration);
  const candidate = v5?.candidates.find((item) => item.candidateOrdinal === verification?.candidateOrdinal);
  const fallbackCandidate = candidate ?? v5?.candidates[0];
  const finalPatch = run.session.finalPatch;
  const tokens = metrics?.tokens ?? (summary?.metrics.tokenUsageAvailable ? summary.metrics.totalTokens : null);
  const metricItems = [
    { label: 'Total tokens', value: tokens, display: formatTokens(tokens) },
    { label: 'Inference time', value: metrics?.inferenceDurationMs, display: formatDuration(metrics?.inferenceDurationMs) },
    { label: 'Verification time', value: metrics?.oracleDurationMs, display: formatDuration(metrics?.oracleDurationMs) }
  ].filter((item) => item.value != null);
  const modelInvocations = metrics?.coderInvocations != null && metrics.reviewerInvocations != null
    ? metrics.coderInvocations + metrics.reviewerInvocations : null;
  const runtime = v5?.experimentProfile.runtimeIdentity;
  const oracleNames: Readonly<Record<string, string>> = { APPLICABILITY: 'Applicability', BUILD_SYNTAX: 'Build / Syntax', SEMGREP: 'Semgrep SAST', FUNCTIONAL_TEST: 'Functional Tests' };
  const observations = verification?.oracleObservations ?? iteration?.verification?.oracleResults ?? [];
  const report = iteration?.verification?.testReport;
  return <div className="stored-run-layout stored-overview-layout"><main className="stored-run-main">
    <section className="stored-card stored-outcome stored-overview-outcome">
      <Trophy className="stored-outcome-icon" size={32} aria-hidden="true" />
      <div className="stored-outcome-summary"><h3>Run outcome</h3>
        <span className="outcome-badge" data-outcome={run.session.autonomousStatus}>{autonomousLabel(run.session.autonomousStatus)}</span>
        {summary?.analytics?.terminationReason && <p className="stored-caption">{summary.analytics.terminationReason}</p>}
      </div>
      {strategy && <div><strong>{strategy}</strong><small>Strategy</small></div>}
      {metrics?.semanticIterations != null && <div><strong>{formatNumber(metrics.semanticIterations)} / {run.session.maxIterations}</strong><small>Semantic iterations</small></div>}
      {metricItems.map((item) => <div key={item.label}><strong>{item.display}</strong><small>{item.label}</small></div>)}
    </section>
    <div className="stored-overview-grid">
      <section className="stored-card"><h3><FileText size={19} aria-hidden="true" />Task information</h3><dl>
        {repository && <><dt>Repository</dt><dd className="stored-path" title={repository}>{repository}</dd></>}
        {summary && <><dt>Task ID</dt><dd>{summary.metadata.taskId}</dd><dt>Category</dt><dd><span className="stored-status">{summary.metadata.category}</span></dd></>}
        <dt>Target files</dt><dd>{run.session.targetFiles.length}</dd>
        <dt>Authoritative tests</dt><dd>{run.session.testFiles.length}</dd>
      </dl></section>
      {observations.length > 0 && <section className="stored-card stored-overview-verification">
        <h3><ShieldCheck size={19} aria-hidden="true" />Verification results</h3>
        <p className="stored-caption">Recorded iteration {run.session.currentIteration}</p>
        {observations.map((observation) => <details className="stored-verification-row" key={observation.oracle}>
          <summary><strong>{oracleNames[observation.oracle] ?? observation.oracle}</strong>
            <span className="stored-status" data-status={observation.status}>{oracleLabel(observation.status)}</span></summary>
          <RecordedFields value={observation} />
        </details>)}
        {report && <p className="stored-caption">{report.passedTests} / {report.totalTests} tests passed
          {report.failedTests != null && ` · ${report.failedTests} failed`}</p>}
      </section>}
      <section className="stored-card stored-overview-human"><h3><UserRound size={19} aria-hidden="true" />Human finalization</h3>
        <span className="stored-status" data-finalization={run.session.finalizationStatus}>{run.session.finalizationStatus}</span>
        {summary?.analytics?.humanAugmented != null && <p>Human-Augmented: {formatBoolean(summary.analytics.humanAugmented)}</p>}
        <p>{run.session.finalizationStatus === 'NOT_FINALIZED' ? 'No human approval or rejection has been recorded for this run.'
          : run.session.finalizationStatus === 'APPROVED' ? 'This run was approved by a human.' : 'This run was rejected by a human.'}</p>
        <p className="stored-overview-notice">The autonomous outcome is preserved. Human finalization does not change autonomous success.</p>
      </section>
    </div>
    {(finalPatch || fallbackCandidate) && <section className="stored-card stored-overview-patch">
      <h3><FileText size={19} aria-hidden="true" />Patch</h3>
      {finalPatch ? <><p className="stored-caption">Recorded final patch</p><pre className="stored-diff">{finalPatch}</pre></>
        : fallbackCandidate && <><p className="stored-caption">Recorded candidate {fallbackCandidate.candidateOrdinal}</p><RecordedPatch patch={fallbackCandidate.patch} /></>}
    </section>}
    <details className="stored-raw stored-overview-additional"><summary>Additional information</summary>
      <p className="stored-caption">Recorded configuration, execution records, intermediate artifacts and raw stored data.</p>
      <pre>{JSON.stringify(run, null, 2)}</pre>
    </details>
  </main><aside className="stored-run-context">
    <section className="stored-card"><h3><FileText size={19} aria-hidden="true" />Run details</h3><dl>
      {summary && <><dt>Run ID</dt><dd>{summary.metadata.runId}</dd>
        {strategy && <><dt>Strategy</dt><dd>{strategy}</dd></>}
        <dt>Model</dt><dd>{summary.metadata.modelName}</dd>
        <dt>Recorded</dt><dd><time dateTime={summary.metadata.timestamp}>{new Date(summary.metadata.timestamp).toLocaleString()}</time></dd></>}
      {runtime?.identityObserved && <><dt>Runtime</dt><dd>{runtime.runtime}</dd></>}
      {telemetry?.totalDurationMs != null && <><dt>Total duration</dt><dd>{formatDuration(telemetry.totalDurationMs)}</dd></>}
      <dt>Outcome</dt><dd><span className="outcome-badge" data-outcome={run.session.autonomousStatus}>{autonomousLabel(run.session.autonomousStatus)}</span></dd>
    </dl></section>
    {(metricItems.length > 0 || telemetry?.totalDurationMs != null || modelInvocations != null || metrics?.technicalAttempts != null) &&
      <section className="stored-card"><h3><Database size={19} aria-hidden="true" />Telemetry</h3><dl>
        {metricItems.map((item) => <React.Fragment key={item.label}><dt>{item.label}</dt><dd>{item.display}</dd></React.Fragment>)}
        {telemetry?.totalDurationMs != null && <><dt>Autonomous duration</dt><dd>{formatDuration(telemetry.totalDurationMs)}</dd></>}
        {modelInvocations != null && <><dt>Model invocations</dt><dd>{formatNumber(modelInvocations)}</dd></>}
        {metrics?.technicalAttempts != null && <><dt>Technical attempts</dt><dd>{formatNumber(metrics.technicalAttempts)}</dd></>}
      </dl></section>}
  </aside></div>;
}

type TimelineStep = {
  id: string; name: string; status: string; description?: string | undefined;
  durationMs?: number | null | undefined; record: unknown; candidateOrdinal?: number | null | undefined;
};

function timelineState(status: string): 'PASS' | 'FAIL' | 'ERROR' | 'BLOCKED' | 'NOT_AVAILABLE' | 'RECORDED' {
  if (['PASS', 'CANDIDATE_EXTRACTED', 'CANDIDATE_APPLIED', 'REVIEW_COMPLETED'].includes(status)) return 'PASS';
  if (status === 'FAIL') return 'FAIL';
  if (status === 'EXECUTION_ERROR' || status === 'ERROR') return 'ERROR';
  if (status === 'BLOCKED') return 'BLOCKED';
  return status === 'NOT_AVAILABLE' ? 'NOT_AVAILABLE' : 'RECORDED';
}

function TimelineStatus({ status }: { readonly status: string }): React.JSX.Element {
  const state = timelineState(status);
  const Icon = state === 'PASS' ? CheckCircle2 : state === 'FAIL' ? CircleX : state === 'ERROR' || state === 'BLOCKED' ? CircleAlert : Circle;
  return <Icon className="stored-timeline-status" data-status={state} size={14} aria-label={status} />;
}

function StoredTimeline({ run }: { readonly run: PersistedStoredRun }): React.JSX.Element {
  const v5 = run.schemaVersion === 5 ? run : null;
  const numbers = [...new Set([
    ...Array.from({ length: run.session.maxIterations }, (_, index) => index + 1),
    ...run.session.iterations.map((item) => v5?.semanticIterations.find((semantic) =>
      semantic.verifiedIteration === item.iteration)?.semanticIterationTarget ?? item.iteration),
    ...(v5?.technicalAttempts.map((item) => item.semanticIterationTarget) ?? []),
    ...(v5?.coderInvocations.map((item) => item.semanticIterationTarget) ?? []),
    ...(v5?.semanticIterations.map((item) => item.semanticIterationTarget) ?? []),
    ...(v5?.reviewerInvocations.map((item) => v5.semanticIterations.find((iteration) =>
      iteration.semanticIteration === item.semanticIteration)?.semanticIterationTarget ?? item.semanticIteration) ?? [])
  ])].sort((a, b) => a - b);
  const [selectedIteration, setSelectedIteration] = useState(v5?.semanticIterations.find((item) =>
    item.verifiedIteration === run.session.currentIteration)?.semanticIterationTarget ?? run.session.currentIteration);
  const [selectedStepId, setSelectedStepId] = useState<string | null>(null);
  const oracleNames: Readonly<Record<string, string>> = { APPLICABILITY: 'Applicability', BUILD_SYNTAX: 'Build / Syntax', SEMGREP: 'Semgrep', FUNCTIONAL_TEST: 'Functional Test' };
  const groups = numbers.map((number) => {
    const semantic = v5?.semanticIterations.find((item) => item.semanticIterationTarget === number);
    const verifiedIteration = semantic?.verifiedIteration ??
      (v5?.semanticIterations.some((item) => item.verifiedIteration === number) ? undefined : number);
    const iteration = run.session.iterations.find((item) => item.iteration === verifiedIteration);
    const attempts = v5?.technicalAttempts.filter((item) => item.semanticIterationTarget === number)
      .slice().sort((a, b) => a.technicalAttempt - b.technicalAttempt) ?? [];
    const steps: TimelineStep[] = [];
    const seenCoders = new Set<string>();
    const addCoder = (coder: NonNullable<typeof v5>['coderInvocations'][number]) => {
      if (seenCoders.has(coder.invocationId)) return;
      seenCoders.add(coder.invocationId);
      steps.push({ id: `coder-${coder.invocationId}`, name: 'Coder', status: coder.outcome,
        description: coder.invocationId, durationMs: coder.invocationObserved ? coder.usage.inferenceDurationMs : undefined, record: coder });
    };
    for (const attempt of attempts) {
      const coder = v5?.coderInvocations.find((item) => item.invocationId === attempt.coderInvocationId);
      if (coder) addCoder(coder);
      for (const gate of v5?.technicalGateObservations?.filter((item) => item.technicalAttempt === attempt.technicalAttempt)
        .slice().sort((a, b) => a.sequence - b.sequence) ?? []) {
        steps.push({ id: `gate-${gate.evaluationId}`, name: `${gate.representation} applicability`,
          status: gate.result?.status ?? (gate.error ? 'EXECUTION_ERROR' : 'NOT_AVAILABLE'),
          description: gate.result?.summary ?? gate.error?.message, durationMs: gate.result?.durationMs,
          record: gate, candidateOrdinal: attempt.candidateOrdinal });
      }
      steps.push({ id: `attempt-${attempt.technicalAttempt}`, name: `Technical attempt ${attempt.technicalAttempt}`,
        status: attempt.outcome, description: attempt.rejection ? 'Rejected before apply (PRE_APPLY_POLICY)'
          : attempt.error?.message ?? (attempt.candidateOrdinal != null ? `Candidate ${attempt.candidateOrdinal}` : undefined),
        record: attempt, candidateOrdinal: attempt.candidateOrdinal });
    }
    v5?.coderInvocations.filter((item) => item.semanticIterationTarget === number).forEach(addCoder);
    const observations = semantic?.oracleObservations ?? iteration?.verification?.oracleResults ?? [];
    for (const observation of observations) {
      steps.push({ id: `oracle-${number}-${observation.oracle}`, name: oracleNames[observation.oracle] ?? observation.oracle,
        status: observation.status, durationMs: 'metricsObserved' in observation && !observation.metricsObserved ? undefined : observation.durationMs,
        description: 'blockedReason' in observation && typeof observation.blockedReason === 'string' ? observation.blockedReason
          : 'summary' in observation && typeof observation.summary === 'string' ? observation.summary : undefined,
        record: observation, candidateOrdinal: semantic?.candidateOrdinal });
    }
    for (const reviewer of v5?.reviewerInvocations.filter((item) => item.semanticIteration === (semantic?.semanticIteration ?? number)) ?? []) {
      steps.push({ id: `reviewer-${reviewer.invocationId}`, name: 'Reviewer', status: reviewer.outcome,
        description: reviewer.invocationId, durationMs: reviewer.usage.inferenceDurationMs,
        record: reviewer, candidateOrdinal: reviewer.candidateOrdinal });
    }
    return { number, semantic, iteration, attempts, steps, recorded: !!semantic || !!iteration || attempts.length > 0 || steps.length > 0 };
  });
  const selected = groups.find((group) => group.number === selectedIteration) ?? groups.find((group) => group.steps.length > 0) ?? groups[0];
  const step = selected?.steps.find((item) => item.id === selectedStepId) ?? selected?.steps[0];
  const telemetry = selected?.iteration?.telemetry;
  const candidateOrdinal = step?.candidateOrdinal ?? selected?.semantic?.candidateOrdinal;
  const candidate = v5?.candidates.find((item) => item.candidateOrdinal === candidateOrdinal);
  const patch = candidate?.patch ?? selected?.attempts.find((item) => item.patch)?.patch;
  const testReport = step?.id.endsWith('-FUNCTIONAL_TEST') ? selected?.iteration?.verification?.testReport : undefined;
  const legendStates = groups.flatMap((group) => group.steps.map((item) => timelineState(item.status)));
  if (groups.some((group) => !group.recorded)) legendStates.push('NOT_AVAILABLE');
  const legend = [...new Set(legendStates)];
  const selectIteration = (number: number) => { setSelectedIteration(number); setSelectedStepId(null); };
  const terminal = run.session.autonomousStatus !== undefined && ['CONVERGED', 'UNRESOLVED', 'FAILED'].includes(run.session.autonomousStatus);
  return <div className="stored-run-layout stored-timeline-layout"><main className="stored-run-main">
    <section className="stored-card stored-timeline-card">
      <header className="stored-timeline-heading"><Clock3 size={34} aria-hidden="true" /><div>
        <h3>Execution timeline</h3><p className="stored-caption">Recorded execution and verification steps, grouped by semantic iteration.</p>
      </div></header>
      <div className="stored-timeline-legend">{legend.map((status) => <span key={status}><TimelineStatus status={status} />
        {{ PASS: 'Passed / completed', FAIL: 'Failed', ERROR: 'Execution error', BLOCKED: 'Blocked',
          NOT_AVAILABLE: 'Not observed', RECORDED: 'Other recorded states' }[status]}</span>)}</div>
      <ol className="stored-timeline-track">{groups.map((group) => <li key={group.number}
        className="stored-timeline-iteration" data-recorded={group.recorded} data-selected={selected?.number === group.number}>
        <button className="stored-iteration-heading" aria-pressed={selected?.number === group.number} onClick={() => selectIteration(group.number)}>
          <strong>Iteration {group.number} / {run.session.maxIterations}</strong>
          {!group.recorded ? <small>No execution recorded</small>
            : group.iteration?.telemetry.totalDurationMs != null && <span>{formatDuration(group.iteration.telemetry.totalDurationMs)}</span>}
        </button>
        {group.steps.length > 0 && <ol className="stored-timeline-steps">{group.steps.map((item) => <li key={item.id}>
          <button className="stored-timeline-step" aria-pressed={selected?.number === group.number && step?.id === item.id}
            onClick={() => { setSelectedIteration(group.number); setSelectedStepId(item.id); }}>
            <TimelineStatus status={item.status} /><strong>{item.name}</strong>
            <span className="stored-step-description" title={item.description}>{item.description}</span>
            <span className="stored-step-duration">{item.durationMs != null && formatDuration(item.durationMs)}</span>
          </button>
        </li>)}</ol>}
      </li>)}
      {terminal && <li className="stored-timeline-finished" data-outcome={run.session.autonomousStatus}><CheckCircle2 size={18} aria-hidden="true" />
        <span>Run finished</span><span>{autonomousLabel(run.session.autonomousStatus)}</span></li>}</ol>
    </section>
  </main><aside className="stored-run-context">
    {selected && <section className="stored-card"><h3><FileText size={18} aria-hidden="true" />Iteration details</h3>
      {groups.length > 1 && <label className="stored-iteration-picker">Iteration
        <select value={selected.number} onChange={(event) => selectIteration(Number(event.target.value))}>
          {groups.map((group) => <option key={group.number} value={group.number}>Iteration {group.number}</option>)}
        </select></label>}
      <dl><dt>Iteration</dt><dd>{selected.number} / {run.session.maxIterations}</dd>
        {telemetry?.totalDurationMs != null && <><dt>Duration</dt><dd>{formatDuration(telemetry.totalDurationMs)}</dd></>}
        {selected.semantic && <><dt>Converged</dt><dd>{formatBoolean(selected.semantic.decision.converged)}</dd></>}
        {telemetry?.tokenUsageAvailable && telemetry.promptTokens != null && telemetry.completionTokens != null &&
          <><dt>Tokens</dt><dd>{formatTokens(telemetry.promptTokens + telemetry.completionTokens)}</dd></>}
        {telemetry?.inferenceDurationMs != null && <><dt>Inference time</dt><dd>{formatDuration(telemetry.inferenceDurationMs)}</dd></>}
        {telemetry?.oracleDurationAvailable && <><dt>Oracle time</dt><dd>{formatDuration(telemetry.oracleDurationMs)}</dd></>}
      </dl>
      {!selected.recorded && <p className="stored-caption">No execution recorded.</p>}
    </section>}
    {step && <section className="stored-card"><h3><ListChecks size={18} aria-hidden="true" />Step details</h3>
      <h4><TimelineStatus status={step.status} /> {step.name}</h4>
      <dl><dt>Status</dt><dd><span className="stored-status" data-status={timelineState(step.status)}>{step.status}</span></dd>
        {step.durationMs != null && <><dt>Duration</dt><dd>{formatDuration(step.durationMs)}</dd></>}
      </dl>
      {step.description && <p>{step.description}</p>}
      {testReport && <p>{testReport.passedTests} / {testReport.totalTests} tests passed
        {testReport.failedTests != null && ` · ${testReport.failedTests} failed`}</p>}
      <details className="stored-raw"><summary>Recorded step details</summary><RecordedFields value={step.record} /></details>
    </section>}
    {patch && <section className="stored-card"><h3><FileText size={18} aria-hidden="true" />Iteration artifacts</h3>
      {candidate && <p className="stored-caption">Candidate {candidate.candidateOrdinal}</p>}
      <PatchProvenance patch={patch} />
    </section>}
  </aside></div>;
}

function StoredOracles({ run, summary }: {
  readonly run: PersistedStoredRun; readonly summary: RunSummary | undefined;
}): React.JSX.Element {
  const v5 = run.schemaVersion === 5 ? run : null;
  const groups = v5 ? v5.semanticIterations.map((item) => ({
    number: item.semanticIteration, observations: item.oracleObservations,
    report: run.session.iterations.find((iteration) => iteration.iteration === item.verifiedIteration)?.verification?.testReport
  })) : run.session.iterations.map((item) => ({
    number: item.iteration, observations: item.verification?.oracleResults ?? [], report: item.verification?.testReport
  }));
  const [iterationNumber, setIterationNumber] = useState(groups[groups.length - 1]?.number);
  const [oracle, setOracle] = useState('');
  const selected = groups.find((item) => item.number === iterationNumber);
  const oracleTypes = [...new Set(groups.flatMap((item) => item.observations.map((observation) => observation.oracle)))];
  const names: Readonly<Record<string, string>> = { APPLICABILITY: 'Applicability', BUILD_SYNTAX: 'Build / Syntax', SEMGREP: 'Semgrep SAST', FUNCTIONAL_TEST: 'Functional Tests' };
  const descriptions: Readonly<Record<string, string>> = {
    PASS: 'Oracle reported success.', FAIL: 'Oracle reported a failure.',
    EXECUTION_ERROR: 'An oracle execution error was recorded.',
    BLOCKED: 'Oracle execution was blocked.', NOT_AVAILABLE: 'No observation is available.'
  };
  const rows = selected?.observations.filter((item) => !oracle || item.oracle === oracle) ?? [];
  const statuses = [...new Set(groups.flatMap((item) => item.observations
    .filter((observation) => !oracle || observation.oracle === oracle).map((observation) => observation.status)))];
  const functional = selected?.observations.find((item) => item.oracle === 'FUNCTIONAL_TEST');
  const notObserved = !functional || functional.status === 'BLOCKED' || functional.status === 'NOT_AVAILABLE' ||
    ('executionObserved' in functional && !functional.executionObserved);
  const report = notObserved ? undefined : selected?.report;
  const reason = functional && 'blockedReason' in functional && typeof functional.blockedReason === 'string'
    ? functional.blockedReason : undefined;
  const repository = storedRunRepository(run);
  const runtime = v5?.experimentProfile.runtimeIdentity;
  const duration = run.session.cumulativeTelemetry?.totalDurationMs;
  const hasDuration = rows.some((item) => item.durationMs != null && !('metricsObserved' in item && !item.metricsObserved));
  const statusBadge = (status: (typeof statuses)[number]) =>
    <span className="stored-oracle-status" data-status={status}>{oracleLabel(status)}</span>;
  return <div className="stored-run-layout stored-oracles-layout"><main className="stored-run-main">
    <section className="stored-card">
      <header className="stored-oracles-heading"><ShieldCheck size={30} aria-hidden="true" /><div>
        <h3>Oracle results</h3><p className="stored-caption">Recorded verification outcomes. Each row represents a stored result, not a distribution.</p>
      </div>
        {groups.length > 1 && <label>View<select aria-label="Oracle iteration" value={iterationNumber}
          onChange={(event) => setIterationNumber(Number(event.target.value))}>
          {groups.map((item) => <option key={item.number} value={item.number}>Iteration {item.number}</option>)}
        </select></label>}
        <div className="stored-oracles-legend-inline">{statuses.map((status) => <span key={status} data-status={status}>{oracleLabel(status)}</span>)}</div>
      </header>
      {rows.length > 0 ? <div className="stored-oracles-table-scroll"><table className="stored-oracles-table">
        <thead><tr><th>Oracle</th><th>Recorded result{selected && ` · iteration ${selected.number}`}</th>{hasDuration && <th>Duration</th>}</tr></thead>
        <tbody>{rows.map((item) => <tr key={item.oracle}><th scope="row">{names[item.oracle] ?? item.oracle}</th>
          <td>{statusBadge(item.status)}</td>{hasDuration && <td>{item.durationMs != null &&
            !('metricsObserved' in item && !item.metricsObserved) && formatDuration(item.durationMs)}</td>}</tr>)}</tbody>
      </table></div> : <p className="stored-oracles-info"><Info size={18} aria-hidden="true" />No oracle observations recorded for this selection.</p>}
    </section>
    <div className="stored-oracles-secondary">
      {groups.length > 0 && oracleTypes.length > 0 && <section className="stored-card"><h3><BarChart3 size={19} aria-hidden="true" />Oracle results by iteration</h3>
        <p className="stored-caption">Recorded statuses; no aggregate pass rates are inferred.</p>
        <div className="stored-oracles-table-scroll"><table className="stored-oracles-table stored-oracle-matrix">
          <thead><tr><th>Oracle</th>{groups.map((group) => <th key={group.number}>Iteration {group.number}</th>)}</tr></thead>
          <tbody>{oracleTypes.filter((type) => !oracle || type === oracle).map((type) => <tr key={type}>
            <th scope="row">{names[type] ?? type}</th>{groups.map((group) => {
              const observation = group.observations.find((item) => item.oracle === type);
              return <td key={group.number}>{observation ? statusBadge(observation.status) : <span className="stored-oracle-missing">Not observed</span>}</td>;
            })}
          </tr>)}</tbody>
        </table></div>
      </section>}
      {(!oracle || oracle === 'FUNCTIONAL_TEST') && <section className="stored-card">
        <h3><FlaskConical size={19} aria-hidden="true" />Functional test details</h3>
        <p className="stored-caption">{selected && `Recorded iteration ${selected.number}`}</p>
        {notObserved && <p className="stored-oracles-info"><Info size={18} aria-hidden="true" />
          {functional ? 'No functional-test execution observed for this iteration.' : 'No functional-test observation recorded for this iteration.'}</p>}
        <dl>{functional && <><dt>Status</dt><dd>{statusBadge(functional.status)}</dd></>}
          {report?.totalTests != null && <><dt>Total tests</dt><dd>{formatNumber(report.totalTests)}</dd></>}
          {report?.passedTests != null && <><dt>Passed tests</dt><dd>{formatNumber(report.passedTests)}</dd></>}
          {report?.failedTests != null && <><dt>Failed tests</dt><dd>{formatNumber(report.failedTests)}</dd></>}
          {report?.passRate != null && <><dt>Pass rate</dt><dd>{new Intl.NumberFormat(undefined, { style: 'percent', maximumFractionDigits: 1 }).format(report.passRate)}</dd></>}
        </dl>
        {(reason || (report?.failureDetails?.length ?? 0) > 0) && <div className="stored-oracle-failure">
          {reason && <p>{reason}</p>}
          {report?.failureDetails?.slice(0, 1).map((failure, index) => <p key={index}>{failure.testName}: {failure.assertionMessage}</p>)}
        </div>}
      </section>}
    </div>
    <details className="stored-raw stored-oracles-additional"><summary>Additional oracle information</summary>
      <pre>{JSON.stringify(groups, null, 2)}</pre>
    </details>
  </main><aside className="stored-run-context">
    <section className="stored-card"><h3><FileText size={19} aria-hidden="true" />Run summary</h3><dl>
      {repository && <><dt>Repository</dt><dd className="stored-path" title={repository}>{repository}</dd></>}
      {summary && <><dt>Task ID</dt><dd>{summary.metadata.taskId}</dd><dt>Category</dt><dd>{summary.metadata.category}</dd>
        <dt>Strategy</dt><dd>{summary.metadata.mode === 'BASELINE' ? 'Baseline' : 'Multi-Agent'}</dd>
        <dt>Model</dt><dd>{summary.metadata.modelName}</dd>
        <dt>Recorded</dt><dd>{new Date(summary.metadata.timestamp).toLocaleString()}</dd></>}
      {runtime?.identityObserved && <><dt>Runtime</dt><dd>{runtime.runtime}</dd></>}
      {duration != null && <><dt>Total duration</dt><dd>{formatDuration(duration)}</dd></>}
      <dt>Outcome</dt><dd><span className="outcome-badge" data-outcome={run.session.autonomousStatus}>{autonomousLabel(run.session.autonomousStatus)}</span></dd>
    </dl></section>
    {oracleTypes.length > 1 && <section className="stored-card stored-oracles-filters"><h3><Filter size={19} aria-hidden="true" />Filters <small>(view only)</small></h3>
      <label className="stored-oracle-picker">Oracle<select value={oracle} onChange={(event) => setOracle(event.target.value)}>
        <option value="">All recorded oracles</option>{oracleTypes.map((type) => <option key={type} value={type}>{names[type] ?? type}</option>)}
      </select></label>
    </section>}
    {statuses.length > 0 && <section className="stored-card"><h3><Info size={19} aria-hidden="true" />Legend</h3>
      <dl className="stored-oracle-legend">{statuses.map((status) => <React.Fragment key={status}>
        <dt>{statusBadge(status)}</dt><dd>{descriptions[status] ?? oracleLabel(status)}</dd>
      </React.Fragment>)}</dl>
    </section>}
  </aside></div>;
}

type StoredPatchFile = {
  path: string; status?: string | undefined; text: string;
  lines: { text: string; kind: 'meta' | 'hunk' | 'context' | 'insertion' | 'deletion' }[];
  stats?: { insertions: number; deletions: number; hunks: number } | undefined;
};

function parseStoredPatch(text: string): StoredPatchFile[] {
  return text.split(/(?=^diff --git )/m).flatMap((part) => {
    const lines = part.split(/\r?\n/);
    const headers = lines.flatMap((line, index) => line.startsWith('--- ') && lines[index + 1]?.startsWith('+++ ') ? [index] : []);
    // Without Git boundaries, multiple header pairs cannot safely identify file sections.
    const header = headers[0];
    if (header === undefined || (!/^diff --git /m.test(part) && headers.length !== 1)) return [];
    const oldHeader = lines[header];
    const newHeader = lines[header + 1];
    if (oldHeader === undefined || newHeader === undefined) return [];
    const oldPath = oldHeader.slice(4).split('\t')[0];
    const newPath = newHeader.slice(4).split('\t')[0];
    const recordedPath = newPath === '/dev/null' ? oldPath : newPath;
    if (!recordedPath || recordedPath === '/dev/null') return [];
    const path = recordedPath.replace(/^"(.*)"$/, '$1').replace(/^[ab]\//, '');
    let oldRemaining = 0, newRemaining = 0, insertions = 0, deletions = 0, hunks = 0;
    let valid = true;
    const rendered = lines.map((line, index): StoredPatchFile['lines'][number] => {
      if (index <= header + 1) return { text: line, kind: 'meta' };
      const hunk = line.match(/^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@.*$/);
      if (hunk) {
        if (oldRemaining || newRemaining) valid = false;
        oldRemaining = Number(hunk[1] ?? 1);
        newRemaining = Number(hunk[2] ?? 1);
        hunks++;
        return { text: line, kind: 'hunk' };
      }
      if (line === '\\ No newline at end of file') return { text: line, kind: 'meta' };
      let kind: StoredPatchFile['lines'][number]['kind'] = 'context';
      if (oldRemaining > 0 || newRemaining > 0) {
        if (line.startsWith('+')) { newRemaining--; insertions++; kind = 'insertion'; }
        else if (line.startsWith('-')) { oldRemaining--; deletions++; kind = 'deletion'; }
        else if (line.startsWith(' ')) { oldRemaining--; newRemaining--; }
        else valid = false;
        if (oldRemaining < 0 || newRemaining < 0) valid = false;
      } else if (line.trim()) valid = false;
      return { text: line, kind };
    });
    const stats = valid && hunks > 0 && oldRemaining === 0 && newRemaining === 0 ? { insertions, deletions, hunks } : undefined;
    return [{
      path, text: part, lines: rendered, stats,
      status: oldPath === '/dev/null' ? 'ADDED' : newPath === '/dev/null' ? 'DELETED'
        : /^rename from /m.test(part) ? 'RENAMED' : hunks > 0 ? 'MODIFIED' : undefined
    }];
  });
}

type StoredPatchEntry = {
  id: string; label: string; text: string; representation: string;
  relationship?: string; applicability?: string; applicable?: boolean; final?: boolean;
};

type PatchEditorLine = {
  kind: StoredPatchFile['lines'][number]['kind']; text: string;
  oldNumber?: number; newNumber?: number; annotation?: string;
};
type PatchEditorRow = { old?: PatchEditorLine | undefined; next?: PatchEditorLine | undefined; heading?: string };

function patchEditorPresentation(file: StoredPatchFile): { unified: PatchEditorLine[]; split: PatchEditorRow[] } {
  const unified: PatchEditorLine[] = [];
  let oldNumber = 0, newNumber = 0;
  for (const line of file.lines) {
    if (line.kind === 'hunk') {
      const range = line.text.match(/^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/);
      if (range) { oldNumber = Number(range[1]); newNumber = Number(range[2]); }
      unified.push({ kind: 'hunk', text: line.text });
    } else if (line.kind === 'meta') {
      if (line.text === '\\ No newline at end of file') {
        const previous = unified.at(-1);
        if (previous !== undefined) previous.annotation = line.text;
      }
    } else if (line.kind === 'deletion') {
      unified.push({ kind: line.kind, text: line.text.slice(1), oldNumber: oldNumber++ });
    } else if (line.kind === 'insertion') {
      unified.push({ kind: line.kind, text: line.text.slice(1), newNumber: newNumber++ });
    } else if (line.text.startsWith(' ')) {
      unified.push({ kind: 'context', text: line.text.slice(1), oldNumber: oldNumber++, newNumber: newNumber++ });
    }
  }
  const split: PatchEditorRow[] = [];
  let removed: PatchEditorLine[] = [], added: PatchEditorLine[] = [];
  const flush = () => {
    for (let index = 0; index < Math.max(removed.length, added.length); index++) {
      split.push({ old: removed[index], next: added[index] });
    }
    removed = []; added = [];
  };
  for (const line of unified) {
    if (line.kind === 'deletion') removed.push(line);
    else if (line.kind === 'insertion') added.push(line);
    else {
      flush();
      split.push(line.kind === 'hunk' ? { heading: line.text } : { old: line, next: line });
    }
  }
  flush();
  return { unified, split };
}

function StoredPatchEditor({ file, entry }: {
  readonly file: StoredPatchFile | undefined; readonly entry: StoredPatchEntry | undefined;
}): React.JSX.Element {
  const [mode, setMode] = useState<'unified' | 'split'>('split');
  const presentation = file?.stats ? patchEditorPresentation(file) : undefined;
  const activeMode = presentation ? mode : 'unified';
  const renderLine = (line: PatchEditorLine | undefined, side: 'old' | 'next' | 'unified', annotated = false) =>
    <div className="stored-editor-row" data-kind={line?.kind ?? 'empty'} data-annotated={annotated || undefined}>
      <span className="stored-editor-gutter stored-editor-old">{side === 'next' ? line?.newNumber : line?.oldNumber}</span>
      {side === 'unified' && <span className="stored-editor-gutter stored-editor-new">{line?.newNumber}</span>}
      <span className="stored-editor-marker" aria-hidden="true">{line?.kind === 'deletion' ? '-' : line?.kind === 'insertion' ? '+' : ' '}</span>
      <code>{line?.text}{line?.annotation && <small className="stored-editor-annotation">{line.annotation}</small>}</code>
    </div>;
  return <section className="stored-card stored-patch-diff">
    <div className="stored-patch-editor-heading"><div className="stored-patch-editor-identity">
      <h3><FileText size={19} aria-hidden="true" /><span className="stored-patch-path" title={file?.path}>{file?.path ?? 'Recorded patch'}</span>
        {file?.status && <span className="stored-patch-file-status" data-status={file.status}>{file.status}</span>}</h3>
      {entry && <p className="stored-caption">{entry.representation} · {entry.label}{entry.relationship && ` · ${entry.relationship}`}</p>}
    </div>
      {entry && <div className="stored-editor-toggle" role="group" aria-label="Diff view">
        <button aria-pressed={activeMode === 'unified'} onClick={() => setMode('unified')}>Unified</button>
        <button aria-pressed={activeMode === 'split'} disabled={!presentation} onClick={() => setMode('split')}>Side-by-side</button>
      </div>}
    </div>
    {entry ? <>
      {presentation ? <div className="stored-editor" aria-label="Recorded patch diff" data-mode={activeMode}>
        {activeMode === 'split' && <div className="stored-editor-columns"><span>Original</span><span>Modified</span></div>}
        <div className="stored-editor-viewport">
          {activeMode === 'split' ? <div className="stored-editor-split">
            {(['old', 'next'] as const).map((side) => <div className="stored-editor-pane" key={side}
              aria-label={side === 'old' ? 'Original code' : 'Modified code'} tabIndex={0}>
              <div className="stored-editor-rows">{presentation.split.map((row, index) => row.heading !== undefined
                ? <div className="stored-editor-hunk" key={index}>{row.heading}</div>
                : <React.Fragment key={index}>{renderLine(row[side], side, !!(row.old?.annotation || row.next?.annotation))}</React.Fragment>)}</div>
            </div>)}
          </div> : <div className="stored-editor-pane stored-editor-unified" aria-label="Unified diff" tabIndex={0}>
            <div className="stored-editor-rows">{presentation.unified.map((line, index) => line.kind === 'hunk'
              ? <div className="stored-editor-hunk" key={index}>{line.text}</div>
              : <React.Fragment key={index}>{renderLine(line, 'unified', !!line.annotation)}</React.Fragment>)}</div>
          </div>}
        </div>
      </div> : <><p className="stored-caption">Line numbers and side-by-side are unavailable for this patch representation.</p>
        <pre className="stored-patch-code" aria-label="Recorded patch diff"><code>{entry.text}</code></pre></>}
      {file?.stats && <p className="stored-patch-counts"><span>+{file.stats.insertions}</span><span>−{file.stats.deletions}</span>
        <small>{file.stats.insertions + file.stats.deletions} changed lines</small></p>}
    </> : <p>No stored patch recorded.</p>}
  </section>;
}

function StoredPatchView({ run, summary }: {
  readonly run: PersistedStoredRun; readonly summary: RunSummary | undefined;
}): React.JSX.Element {
  const v5 = run.schemaVersion === 5 ? run : null;
  const entries: StoredPatchEntry[] = v5 ? v5.candidates.flatMap((candidate) => {
    const text = candidate.patch.appliedPatch ?? candidate.patch.normalizedPatch ?? candidate.patch.rawPatch;
    const iterations = v5.semanticIterations.filter((item) => item.candidateOrdinal === candidate.candidateOrdinal);
    return text.trim() ? [{
      id: `candidate-${candidate.candidateOrdinal}`, label: `Candidate ${candidate.candidateOrdinal}`, text,
      representation: candidate.patch.appliedPatch !== null ? 'Applied patch' : candidate.patch.normalizedPatch !== null ? 'Normalized patch' : 'Raw patch',
      relationship: iterations.length ? `Semantic iteration ${iterations.map((item) => item.semanticIteration).join(', ')}`
        : `Semantic target ${candidate.semanticIterationTarget}`,
      applicability: candidate.applicability.status
    }] : [];
  }) : run.session.iterations.flatMap((iteration) => typeof iteration.patchDiff === 'string' && iteration.patchDiff.trim() ? [{
    id: `iteration-${iteration.iteration}`, label: `Iteration ${iteration.iteration}`, text: iteration.patchDiff,
    representation: 'Recorded iteration patch', applicable: iteration.isApplicable
  }] : []);
  if (run.session.finalPatch?.trim()) entries.push({
    id: 'final', label: 'Final patch', text: run.session.finalPatch, representation: 'Recorded final patch', final: true
  });
  const [selectedId, setSelectedId] = useState(entries[entries.length - 1]?.id);
  const [fileIndex, setFileIndex] = useState(0);
  const entry = entries.find((item) => item.id === selectedId);
  const files = entry ? parseStoredPatch(entry.text) : [];
  const file = files[fileIndex];
  const statistics = files.flatMap((item) => item.stats ? [item.stats] : []);
  const gitFileCount = entry?.text.match(/^diff --git /gm)?.length;
  const totals = files.length > 0 && statistics.length === files.length &&
    (gitFileCount === undefined || gitFileCount === files.length) ? statistics.reduce((result, item) => ({
    insertions: result.insertions + item.insertions,
    deletions: result.deletions + item.deletions,
    hunks: result.hunks + item.hunks
  }), { insertions: 0, deletions: 0, hunks: 0 }) : undefined;
  const repository = storedRunRepository(run);
  const runtime = v5?.experimentProfile.runtimeIdentity;
  const duration = run.session.cumulativeTelemetry?.totalDurationMs;
  const technicalPatches = v5?.technicalAttempts.filter((attempt) => attempt.patch);
  return <div className="stored-patch-view">
    {files.length > 0 && <nav className="stored-card stored-patch-files" aria-label="Files in patch">
      <h3><FileText size={19} aria-hidden="true" />Files in patch</h3>
      <p className="stored-caption">Files recorded in the selected patch.</p>
      {files.map((item, index) => <button key={`${index}-${item.path}`} aria-pressed={fileIndex === index}
        title={item.path} onClick={() => setFileIndex(index)}>
        <span className="stored-patch-path">{item.path}</span>
        {item.status && <small className="stored-patch-file-status" data-status={item.status}>{item.status}</small>}
      </button>)}
    </nav>}
    <main className="stored-run-main">
      <StoredPatchEditor file={file} entry={entry} />
      {(file || totals) && <div className="stored-patch-information">
        {file && <section className="stored-card"><h3><FileText size={18} aria-hidden="true" />File information</h3><dl>
          {file.status && <><dt>Status</dt><dd>{file.status}</dd></>}
          <dt>Path</dt><dd className="stored-patch-path" title={file.path}>{file.path}</dd>
          {file.stats && <><dt>Changed lines</dt><dd>{file.stats.insertions + file.stats.deletions}
            {' '}<span className="stored-caption">(+{file.stats.insertions} / −{file.stats.deletions})</span></dd></>}
        </dl></section>}
        {totals && <section className="stored-card"><h3><BarChart3 size={18} aria-hidden="true" />Patch statistics</h3><dl>
          <dt>Insertions</dt><dd>{totals.insertions}</dd><dt>Deletions</dt><dd>{totals.deletions}</dd>
          <dt>Diff hunks</dt><dd>{totals.hunks}</dd><dt>Files in patch</dt><dd>{files.length}</dd>
          <dt>Total changed lines</dt><dd>{totals.insertions + totals.deletions}</dd>
        </dl></section>}
      </div>}
      {entries.length > 0 && <section className="stored-card">
        <h3><ListChecks size={19} aria-hidden="true" />Patch provenance</h3>
        <p className="stored-caption">Select a real stored patch. The final patch is identified separately from candidate records.</p>
        <div className="stored-patch-provenance">{entries.map((item) => <button key={item.id} aria-pressed={entry?.id === item.id}
          data-final={item.final || undefined} onClick={() => { setSelectedId(item.id); setFileIndex(0); }}>
          <strong>{item.label}{item.final && ' · FINAL'}</strong>
          <span>{item.relationship ?? item.representation}</span><small>View diff</small>
        </button>)}</div>
      </section>}
      {(entries.length > 0 || !!technicalPatches?.length || v5?.humanFinalization) && <details className="stored-raw stored-patch-additional">
        <summary>Additional patch information</summary>
        <p className="stored-caption">Recorded patch representations, metadata and technical attempt patches.</p>
        <pre>{JSON.stringify({ selectedPatch: entry, candidates: v5?.candidates,
          technicalAttempts: technicalPatches, humanFinalization: v5?.humanFinalization }, null, 2)}</pre>
      </details>}
    </main>
    <aside className="stored-run-context">
      <section className="stored-card"><h3><FileText size={19} aria-hidden="true" />Run summary</h3><dl>
        {repository && <><dt>Repository</dt><dd className="stored-patch-path" title={repository}>{repository}</dd></>}
        {summary && <><dt>Task ID</dt><dd>{summary.metadata.taskId}</dd><dt>Category</dt><dd>{summary.metadata.category}</dd>
          <dt>Strategy</dt><dd>{summary.metadata.mode === 'BASELINE' ? 'Baseline' : 'Multi-Agent'}</dd>
          <dt>Model</dt><dd>{summary.metadata.modelName}</dd>
          <dt>Recorded</dt><dd>{new Date(summary.metadata.timestamp).toLocaleString()}</dd></>}
        {runtime?.identityObserved && <><dt>Runtime</dt><dd>{runtime.runtime}</dd></>}
        {duration != null && <><dt>Total duration</dt><dd>{formatDuration(duration)}</dd></>}
        <dt>Outcome</dt><dd><span className="outcome-badge" data-outcome={run.session.autonomousStatus}>{autonomousLabel(run.session.autonomousStatus)}</span></dd>
      </dl></section>
      <section className="stored-card"><h3><Database size={19} aria-hidden="true" />Patch context</h3><dl>
        <dt>Target files</dt><dd>{run.session.targetFiles.length}</dd>
        <dt>Authoritative tests</dt><dd>{run.session.testFiles.length}</dd>
        {entry?.applicability && <><dt>Applicability</dt><dd>{entry.applicability}</dd></>}
        {entry?.applicable != null && <><dt>Applicable</dt><dd>{formatBoolean(entry.applicable)}</dd></>}
        {totals && <><dt>Patch size</dt><dd>{totals.insertions + totals.deletions} changed lines</dd></>}
        {entry?.relationship && <><dt>Recorded relationship</dt><dd>{entry.relationship}</dd></>}
      </dl></section>
      <section className="stored-card"><h3><UserRound size={19} aria-hidden="true" />Human finalization</h3>
        <span className="stored-status" data-finalization={run.session.finalizationStatus}>{run.session.finalizationStatus}</span>
        <p>{run.session.finalizationStatus === 'NOT_FINALIZED' ? 'No human approval or rejection has been recorded for this run.'
          : run.session.finalizationStatus === 'APPROVED' ? 'This run was approved by a human.' : 'This run was rejected by a human.'}</p>
        <p className="stored-caption">Human finalization does not change the autonomous outcome.</p>
      </section>
    </aside>
  </div>;
}

type StoredTelemetryValues = {
  prompt?: number | undefined; completion?: number | undefined; tokens?: number | undefined; inference?: number | undefined;
  oracle?: number | undefined; duration?: number | undefined; invocations?: number | undefined; attempts?: number | undefined;
};

function storedTelemetryNumber(value: number | null | undefined): number | undefined {
  return value != null && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function storedTelemetrySample(record: {
  promptTokens?: number | null; completionTokens?: number | null; tokenUsageAvailable?: boolean;
  inferenceDurationMs?: number; oracleDurationMs?: number | null; oracleDurationAvailable?: boolean; totalDurationMs?: number;
} | undefined): StoredTelemetryValues {
  const prompt = record?.tokenUsageAvailable === false ? undefined : storedTelemetryNumber(record?.promptTokens);
  const completion = record?.tokenUsageAvailable === false ? undefined : storedTelemetryNumber(record?.completionTokens);
  return {
    prompt, completion, tokens: prompt !== undefined && completion !== undefined ? prompt + completion : undefined,
    inference: storedTelemetryNumber(record?.inferenceDurationMs),
    oracle: record?.oracleDurationAvailable === false ? undefined : storedTelemetryNumber(record?.oracleDurationMs),
    duration: storedTelemetryNumber(record?.totalDurationMs)
  };
}

type StoredTelemetryBar = { label: string; value: number; prompt?: number; completion?: number };

function StoredTelemetryBars({ items, timing = false }: {
  readonly items: readonly StoredTelemetryBar[]; readonly timing?: boolean;
}): React.JSX.Element {
  const maximum = Math.max(0, ...items.map((item) => item.value));
  return <div className="stored-telemetry-bars" data-zero={maximum === 0 || undefined}>
    {items.map((item, index) => <div className="stored-telemetry-bar-column" key={item.label}>
      <div className="stored-telemetry-bar-track"><div className="stored-telemetry-bar" data-tone={index % 3}
        style={{ height: `${maximum > 0 ? item.value / maximum * 100 : 0}%` }} data-value={item.value}>
        <strong>{timing ? formatDuration(item.value) : formatNumber(item.value)}</strong>
        {item.prompt !== undefined && item.completion !== undefined && <><i data-part="prompt"
          title={`Prompt tokens: ${formatNumber(item.prompt)}`} style={{ height: `${item.value > 0 ? item.prompt / item.value * 100 : 0}%` }} />
          <i data-part="completion" title={`Completion tokens: ${formatNumber(item.completion)}`}
            style={{ height: `${item.value > 0 ? item.completion / item.value * 100 : 0}%` }} /></>}
      </div></div><span>{item.label}</span>
    </div>)}
  </div>;
}

function StoredTelemetry({ run, summary }: {
  readonly run: PersistedStoredRun; readonly summary: RunSummary | undefined;
}): React.JSX.Element {
  const v5 = run.schemaVersion === 5 ? run : null;
  const telemetry = run.session.cumulativeTelemetry;
  const metrics = summary?.analytics?.metrics;
  const sample = storedTelemetrySample(telemetry);
  const totals: StoredTelemetryValues = {
    ...sample,
    tokens: telemetry?.tokenUsageAvailable === false ? undefined : sample.tokens ??
      storedTelemetryNumber(metrics?.tokens ?? (summary?.metrics.tokenUsageAvailable ? summary.metrics.totalTokens : undefined)),
    inference: sample.inference ?? storedTelemetryNumber(metrics?.inferenceDurationMs),
    oracle: telemetry?.oracleDurationAvailable === false ? undefined : sample.oracle ?? storedTelemetryNumber(metrics?.oracleDurationMs),
    invocations: metrics?.coderInvocations != null && metrics.reviewerInvocations != null
      ? storedTelemetryNumber(metrics.coderInvocations + metrics.reviewerInvocations) : undefined,
    attempts: storedTelemetryNumber(metrics?.technicalAttempts)
  };
  const iterations = run.session.iterations.map((iteration) => {
    const semantic = v5?.semanticIterations.find((item) => item.verifiedIteration === iteration.iteration);
    return {
      number: iteration.iteration,
      values: { ...storedTelemetrySample(iteration.telemetry), attempts: storedTelemetryNumber(iteration.technicalAttempts) },
      state: semantic?.decision.converged ? 'CONVERGED' : semantic?.decision.shouldRefine ? 'REFINEMENT REQUESTED'
        : iteration.verification ? iteration.verification.verified ? 'VERIFIED' : 'NOT VERIFIED' : undefined
    };
  });
  const definitions = [
    { key: 'prompt', label: 'Prompt tokens', timing: false }, { key: 'completion', label: 'Completion tokens', timing: false },
    { key: 'tokens', label: 'Total tokens', timing: false }, { key: 'inference', label: 'Inference time', timing: true },
    { key: 'oracle', label: 'Oracle / verification time', timing: true }, { key: 'duration', label: 'Total autonomous time', timing: true },
    { key: 'invocations', label: 'Model invocations', timing: false }, { key: 'attempts', label: 'Technical attempts', timing: false }
  ] as const;
  const rows = definitions.filter((item) => totals[item.key] !== undefined || iterations.some((iteration) => iteration.values[item.key] !== undefined));
  const kpis = [
    { key: 'tokens', label: 'Total tokens', Icon: Database, tone: 'green', timing: false },
    { key: 'inference', label: 'Inference time', Icon: Clock3, tone: 'blue', timing: true },
    { key: 'oracle', label: 'Oracle / verification time', Icon: ShieldCheck, tone: 'orange', timing: true },
    { key: 'duration', label: 'Total autonomous time', Icon: ListChecks, tone: 'purple', timing: true }
  ] as const;
  const availableKpis = kpis.filter((item) => totals[item.key] !== undefined);
  const components: StoredTelemetryBar[] = telemetry?.agentUsage ? Object.entries(telemetry.agentUsage).flatMap(([role, usage]) => {
    const value = storedTelemetrySample(usage);
    return value.tokens !== undefined ? [{
      label: role === 'CODER' ? 'Coder' : role === 'REVIEWER' ? 'Reviewer' : role,
      value: value.tokens, prompt: value.prompt, completion: value.completion
    }] : [];
  }) : [
    { label: 'Coder', value: metrics?.coderTokens }, { label: 'Reviewer', value: metrics?.reviewerTokens }
  ].flatMap((item) => {
    const value = storedTelemetryNumber(item.value);
    return value !== undefined ? [{ label: item.label, value }] : [];
  });
  const timings = [
    { label: 'Inference', value: totals.inference }, { label: 'Oracle', value: totals.oracle }, { label: 'Total', value: totals.duration }
  ].flatMap((item) => item.value !== undefined ? [{ label: item.label, value: item.value }] : []);
  const repository = storedRunRepository(run);
  const runtime = v5?.experimentProfile.runtimeIdentity;
  const testCommand = v5?.experimentProfile.functionalTestOracleConfig;
  const semgrepProfile = v5?.experimentProfile.semgrepProfile;
  return <div className="stored-run-layout stored-telemetry-layout"><main className="stored-run-main">
    <section className="stored-card"><header className="stored-telemetry-heading"><ListChecks size={30} aria-hidden="true" /><div>
      <h3>Telemetry overview</h3><p className="stored-caption">Recorded resource usage and execution metrics for this run.</p>
    </div></header>
      {availableKpis.length > 0 ? <div className="stored-telemetry-kpis">{availableKpis.map(({ key, label, Icon, tone, timing }) =>
        <div className="stored-telemetry-kpi" data-tone={tone} data-metric={key} key={key}><Icon size={28} aria-hidden="true" />
          <div><strong>{timing ? formatDuration(totals[key]) : formatNumber(totals[key])}</strong><small>{label}</small></div>
        </div>)}</div> : <p>No aggregate timing or token metrics recorded.</p>}
    </section>
    {(components.length > 0 || timings.length > 0) && <div className="stored-telemetry-plots">
      {components.length > 0 && <section className="stored-card"><h3><BarChart3 size={19} aria-hidden="true" />Token usage by component</h3>
        <p className="stored-caption">Recorded agent token usage.</p><StoredTelemetryBars items={components} />
        {components.some((item) => item.prompt !== undefined && item.completion !== undefined) &&
          <div className="stored-telemetry-chart-legend"><span>Prompt tokens</span><span>Completion tokens</span></div>}
      </section>}
      {timings.length > 0 && <section className="stored-card"><h3><Clock3 size={19} aria-hidden="true" />Execution time breakdown</h3>
        <p className="stored-caption">Recorded durations; total is not an additional component.</p><StoredTelemetryBars items={timings} timing />
      </section>}
    </div>}
    {rows.length > 0 && <section className="stored-card"><h3><FileText size={19} aria-hidden="true" />Detailed telemetry metrics</h3>
      <p className="stored-caption">Iteration columns retain recorded telemetry snapshots, not summed per-iteration deltas. Unobserved values are shown as —.</p>
      <div className="stored-telemetry-table-scroll"><table className="stored-telemetry-table" style={{ minWidth: 180 + (iterations.length + 1) * 100 }}>
        <thead><tr><th>Metric</th><th>Total</th>{iterations.map((item) => <th key={item.number}>Iteration {item.number}</th>)}</tr></thead>
        <tbody>{rows.map((row) => <tr key={row.key} data-metric={row.key}><th scope="row">{row.label}</th>
          {[totals, ...iterations.map((item) => item.values)].map((values, index) => <td key={index} data-value={values[row.key]}>
            {values[row.key] === undefined ? '—' : row.timing ? formatDuration(values[row.key]) : formatNumber(values[row.key])}
          </td>)}</tr>)}</tbody>
      </table></div>
    </section>}
  </main><aside className="stored-run-context">
    <section className="stored-card"><h3><FileText size={19} aria-hidden="true" />Run summary</h3><dl>
      {repository && <><dt>Repository</dt><dd className="stored-path" title={repository}>{repository}</dd></>}
      {summary && <><dt>Run ID</dt><dd>{summary.metadata.runId}</dd><dt>Task ID</dt><dd>{summary.metadata.taskId}</dd>
        <dt>Category</dt><dd>{summary.metadata.category}</dd><dt>Strategy</dt><dd>{summary.metadata.mode === 'BASELINE' ? 'Baseline' : 'Multi-Agent'}</dd>
        <dt>Model</dt><dd>{summary.metadata.modelName}</dd><dt>Recorded</dt><dd>{new Date(summary.metadata.timestamp).toLocaleString()}</dd></>}
      {runtime?.identityObserved && <><dt>Runtime</dt><dd>{runtime.runtime}</dd></>}
      {totals.duration !== undefined && <><dt>Total duration</dt><dd>{formatDuration(totals.duration)}</dd></>}
      <dt>Outcome</dt><dd><span className="outcome-badge" data-outcome={run.session.autonomousStatus}>{autonomousLabel(run.session.autonomousStatus)}</span></dd>
    </dl></section>
    {(runtime?.identityObserved || testCommand || semgrepProfile) && <section className="stored-card">
      <h3><Database size={19} aria-hidden="true" />System information</h3><dl>
        {runtime?.identityObserved && <><dt>Recorded runtime</dt><dd>{runtime.runtime}</dd></>}
        {testCommand && <><dt>Test command</dt><dd>{[testCommand.command, ...testCommand.args].join(' ')}</dd></>}
        {semgrepProfile && <><dt>Semgrep profile</dt><dd>{semgrepProfile.id}</dd></>}
      </dl>
    </section>}
    {iterations.length > 0 && <section className="stored-card"><h3><ListChecks size={19} aria-hidden="true" />Iterations</h3>
      <p className="stored-caption">Recorded iteration snapshots.</p>
      <ol className="stored-telemetry-iterations">{iterations.map((item) => <li key={item.number}>
        <span className="stored-telemetry-iteration-number">{item.number}</span><div><strong>Iteration {item.number}</strong>
          {(item.values.tokens !== undefined || item.values.duration !== undefined) && <small>
            {[item.values.tokens !== undefined ? formatTokens(item.values.tokens) : undefined,
              item.values.duration !== undefined ? formatDuration(item.values.duration) : undefined].filter((value) => value !== undefined).join(' · ')}
          </small>}
          {item.state && <span className="stored-telemetry-iteration-state" data-state={item.state}>{item.state}</span>}
        </div>
      </li>)}</ol>
    </section>}
    <details className="stored-card stored-raw stored-telemetry-additional"><summary>Additional telemetry</summary>
      <p className="stored-caption">Raw recorded per-run and iteration metrics.</p>
      <pre>{JSON.stringify({ cumulativeTelemetry: telemetry, iterations: run.session.iterations.map((item) => ({
        iteration: item.iteration, telemetry: item.telemetry, agentUsage: item.agentUsage, technicalAttempts: item.technicalAttempts
      })) }, null, 2)}</pre>
    </details>
  </aside></div>;
}

function StoredRunView({ run, summary, view }: {
  readonly run: PersistedStoredRun; readonly summary: RunSummary | undefined; readonly view: StoredView;
}): React.JSX.Element {
  if (view === 'Overview') return <StoredOverview run={run} summary={summary} />;
  if (view === 'Timeline') return <StoredTimeline run={run} />;
  if (view === 'Oracles') return <StoredOracles run={run} summary={summary} />;
  if (view === 'Patch') return <StoredPatchView run={run} summary={summary} />;
  return <StoredTelemetry run={run} summary={summary} />;
}

export function StoredRunDetails({ run, summary, view }: {
  readonly run: PersistedStoredRun;
  readonly summary: RunSummary | undefined;
  readonly view?: StoredView;
}): React.JSX.Element {
  if (view) return <StoredRunView run={run} summary={summary} view={view} />;
  const v5 = run.schemaVersion === 5 ? run : null;
  const builds = v5?.semanticIterations.flatMap((item) => item.oracleObservations)
    .filter((item) => item.oracle === 'BUILD_SYNTAX' && item.status !== 'BLOCKED') ?? [];
  return <section aria-label="Archived run diagnostics" style={panel}>
    <div className="run-overview">
    <details><summary>Recorded environment / model configuration</summary>
      <p>Model: {replayPresentation(run).modelConfig.modelName}. Runtime profile ID: not separately recorded; effective BE configuration below.</p>
      <pre style={{ overflow: 'auto' }}>{JSON.stringify('experimentProfile' in run ? run.experimentProfile : run.modelConfig, null, 2)}</pre>
    </details>
    {summary ? <RunSummaryDetails run={summary} /> : <div>
      <strong>{autonomousLabel(run.session.autonomousStatus)}</strong>
      <p>Human finalization: {run.session.finalizationStatus}; analytics details: Unavailable.</p>
    </div>}
    </div>
    {!v5 ? <p>V5 technical records, patch provenance and Build evidence: Unknown — not recorded by this legacy schema.</p> : <>
      <div className="run-timeline">
      <h3>Technical attempts and patch provenance</h3>
      {v5.technicalAttempts.length === 0 && <p>No technical attempts recorded.</p>}
      {v5.technicalAttempts.map((attempt) => {
        const candidate = v5.candidates.find((item) => item.candidateOrdinal === attempt.candidateOrdinal);
        return <details key={attempt.technicalAttempt}>
          <summary>Technical attempt {attempt.technicalAttempt}: {attempt.rejection
            ? 'Technically applicable — rejected before apply (PRE_APPLY_POLICY)' : attempt.outcome}</summary>
          <p>Semantic target: {attempt.semanticIterationTarget}; Coder invocation: {attempt.coderInvocationId}</p>
          {candidate ? <p>Candidate {candidate.candidateOrdinal}: applicability {candidate.applicability.status}</p>
            : <p>No autonomous candidate</p>}
          {attempt.error && <p>Failure category: {attempt.error.category}; {attempt.error.message}</p>}
          {candidate && <PatchProvenance patch={candidate.patch} />}
          {attempt.patch && <PatchProvenance patch={attempt.patch} />}
          {v5.technicalGateObservations === undefined ? <p>Technical gate observations: Unavailable — pre-amendment record</p>
            : v5.technicalGateObservations.filter((gate) => gate.technicalAttempt === attempt.technicalAttempt).map((gate) =>
              <div key={gate.evaluationId}>
                <strong>{gate.representation} evaluation: {oracleLabel(gate.result?.status)}</strong>
                {gate.error && <p>Error: {gate.error.category} — {gate.error.message}</p>}
                {gate.result?.evidence.reason && <p>{gate.result.evidence.reason}</p>}
              </div>)}
        </details>;
      })}
      </div>
      <div className="run-oracles"><h3>Oracle observations and Build coverage</h3>
      {v5.semanticIterations.map((iteration) => <section key={iteration.semanticIteration}>
        <h4>Semantic iteration {iteration.semanticIteration}</h4>
        {iteration.oracleObservations.map((observation) => {
          const coverage = summary?.analytics?.buildCoverage[builds.indexOf(observation)];
          return <div key={observation.oracle}>
            <p>{observation.oracle}: {oracleLabel(observation.status)}</p>
            {observation.status === 'BLOCKED' && observation.blockedBy !== null &&
              <p>Blocked by {observation.blockedBy}: {observation.blockedReason ?? 'No further detail recorded'}</p>}
            {observation.oracle === 'BUILD_SYNTAX' && <p>Command: {oracleLabel(observation.status)};
              {' '}Coverage: {coverage === 'COMPLETE' ? 'Complete' : coverage === 'INCOMPLETE' ? 'Incomplete'
                : observation.status === 'BLOCKED' ? 'Not observed — Build blocked' : 'Unavailable'}</p>}
          </div>;
        })}
      </section>)}
      </div>
      {v5.humanFinalization && <details className="run-human-patch">
        <summary>Human finalization patch — separate from autonomous candidates</summary>
        <pre style={{ overflowX: 'auto' }}>{v5.humanFinalization.patch}</pre>
        {v5.humanFinalization.verification.map((result) => <p key={result.oracle}>Human {result.oracle}: {oracleLabel(result.status)}</p>)}
      </details>}
    </>}
  </section>;
}
