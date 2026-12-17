import React, { useEffect, useRef, useState } from 'react';
import { Activity, ArrowLeft, Database, Eye, Files, LayoutDashboard, Lock, Play, ShieldCheck } from 'lucide-react';
import type { ExperimentCategory, RunSummary } from '../../../src/types/analytics.js';
import type { PersistedStoredRun } from '../../../src/types/storedRun.js';
import { fetchStoredRun, type HistoryResult } from '../utils/history.js';
import { HistoryNotice } from './HistoryNotice.js';
import { storedRunRepository, StoredRunDetails } from './RunDetails.js';
import { RunListControls } from './RunListControls.js';
import { DEFAULT_RUN_FILTERS, runtimeLabel, visibleRuns } from '../utils/runList.js';
import { formatDuration, formatNumber, isObservedNumber } from '../utils/semanticDisplay.js';

const runColumns = [
  ['status', 'Status'], ['task', 'Task ID'], ['id', 'Run ID'], ['category', 'Category'], ['runtime', 'Runtime'],
  ['model', 'Model'], ['strategy', 'Strategy'], ['tokens', 'Tokens'], ['inference', 'Inference Time'],
  ['oracle', 'Oracle Time'], ['date', 'Date'], ['actions', 'Actions']
] as const;

export function StoredRunList({ runs, disabled, replayDisabled = false, onInspect, onReplay }: {
  readonly runs: readonly RunSummary[]; readonly disabled: boolean;
  readonly replayDisabled?: boolean;
  readonly onInspect: (run: RunSummary) => void; readonly onReplay: (run: RunSummary) => void;
}): React.JSX.Element {
  return <div className="experimental-run-ledger" tabIndex={0} role="region" aria-label="Stored runs table">
    <table>
      <colgroup>{runColumns.map(([key]) => <col key={key} className={`run-col-${key}`} />)}</colgroup>
      <thead><tr>{runColumns.map(([key, label]) => <th key={key} scope="col">{label}</th>)}</tr></thead>
      <tbody>{runs.map((run, index) => <tr key={`${run.metadata.runId}-${index}`}>
        <td><span className="runs-status-badge" data-outcome={run.metadata.autonomousStatus}
          title={`Human finalization: ${run.metadata.finalizationStatus}`}>{run.metadata.autonomousStatus}</span></td>
        <td><span className="run-cell-name" title={run.metadata.taskId}>{run.metadata.taskId}</span></td>
        <td><code className="runs-id" title={run.metadata.runId}>{run.metadata.runId.slice(0, 8)}</code></td>
        <td><span className="runs-category-badge" data-category={run.metadata.category}>{run.metadata.category}</span></td>
        <td>{runtimeLabel(run.runtime)}</td>
        <td><span className="run-cell-name" title={run.metadata.modelName}>{run.metadata.modelName}</span></td>
        <td><span className="runs-strategy-badge" data-mode={run.metadata.mode}>{run.metadata.mode === 'BASELINE' ? 'Baseline' : 'Multi-Agent'}</span></td>
        <td>{run.metrics.tokenUsageAvailable && isObservedNumber(run.metrics.totalTokens) ? formatNumber(run.metrics.totalTokens) : '—'}</td>
        <td>{isObservedNumber(run.analytics?.metrics.inferenceDurationMs) ? formatDuration(run.analytics.metrics.inferenceDurationMs) : '—'}</td>
        <td>{isObservedNumber(run.analytics?.metrics.oracleDurationMs) ? formatDuration(run.analytics.metrics.oracleDurationMs) : '—'}</td>
        <td>{run.metadata.timestamp ? <time dateTime={run.metadata.timestamp}>
          <span>{new Date(run.metadata.timestamp).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })}</span>
          <span>{new Date(run.metadata.timestamp).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}</span>
        </time> : '—'}</td>
        <td><div className="runs-actions">
          <button className="runs-action" type="button" disabled={disabled} onClick={() => onInspect(run)}><Eye size={14} aria-hidden="true" />Inspect</button>
          <button className="runs-action" type="button" disabled={disabled || replayDisabled} onClick={() => onReplay(run)}><Play size={12} fill="currentColor" aria-hidden="true" />Replay</button>
        </div></td>
      </tr>)}
      {runs.length === 0 && <tr><td colSpan={runColumns.length}>No runs match these display filters.</td></tr>}
    </tbody></table>
  </div>;
}
export function StoredInspection({ run, summary, replayDisabled = true, onReplay }: {
  readonly run: PersistedStoredRun; readonly summary: RunSummary;
  readonly replayDisabled?: boolean; readonly onReplay?: () => void;
}): React.JSX.Element {
  const [view, setView] = useState<'Overview' | 'Timeline' | 'Oracles' | 'Patch' | 'Telemetry'>('Overview');
  const repository = storedRunRepository(run);
  return <section aria-label="STORED RUN" data-read-only="true" className={`stored-inspection stored-run-redesigned inspect-${view.toLowerCase()}`}>
    <header className="stored-run-heading"><div>
      <h2><Lock className="stored-shell-lock" size={29} aria-hidden="true" />STORED RUN <span>READ ONLY</span></h2>
      <strong>{summary.metadata.taskId} / {summary.metadata.runId}</strong>
      <p className="stored-shell-metadata"><span>{summary.metadata.category}</span>
        <span>{runtimeLabel(summary.runtime)}</span>
        {repository && <span className="stored-path" title={repository}>{repository}</span>}
        <span>{summary.metadata.mode === 'BASELINE' ? 'Baseline' : 'Multi-Agent'}</span><span>{summary.metadata.modelName}</span></p>
      <time dateTime={summary.metadata.timestamp}>Recorded {new Date(summary.metadata.timestamp).toLocaleString()}</time>
    </div><div className="stored-readonly-notice"><Lock size={19} aria-hidden="true" /><p>This is a stored experiment.<br />No changes can be made.</p>
      {onReplay && <button disabled={replayDisabled} onClick={onReplay}>Replay (read-only)</button>}
    </div></header>
    <nav className="section-tabs" aria-label="Stored run sections">{([
      ['Overview', LayoutDashboard], ['Timeline', Activity], ['Oracles', ShieldCheck], ['Patch', Files], ['Telemetry', Database]
    ] as const).map(([tab, Icon]) =>
      <button key={tab} aria-pressed={tab === view} onClick={() => setView(tab)}><Icon size={17} aria-hidden="true" />{tab}</button>)}</nav>
    <StoredRunDetails key={`${summary.metadata.runId}-${view}`} run={run} summary={summary} view={view} />
    {view !== 'Overview' && <details className="stored-raw"><summary>Additional information · persisted artifact</summary><pre>{JSON.stringify(run, null, 2)}</pre></details>}
  </section>;
}
export function StoredRuns({ history, loading, error, category, onCategoryChange, modelOptionRuns, filters, onFiltersChange, locked, onReplay }: {
  readonly history: HistoryResult; readonly loading: boolean; readonly error: string | null;
  readonly category: 'ALL' | ExperimentCategory;
  readonly onCategoryChange: (category: 'ALL' | ExperimentCategory) => void;
  readonly modelOptionRuns: readonly RunSummary[];
  readonly filters: typeof DEFAULT_RUN_FILTERS;
  readonly onFiltersChange: (filters: typeof DEFAULT_RUN_FILTERS) => void;
  readonly locked: boolean;
  readonly onReplay: (run: PersistedStoredRun, summary: RunSummary) => void;
}): React.JSX.Element {
  const [requestError, setRequestError] = useState<{ action: 'inspect' | 'replay'; detail: string | null } | null>(null);
  const [pendingAction, setPendingAction] = useState<'inspect' | 'replay' | null>(null);
  const requestInFlight = useRef(false);
  const [inspected, setInspected] = useState<{ run: PersistedStoredRun; summary: RunSummary } | null>(null);
  const inspectionGeneration = useRef(0);
  useEffect(() => () => { inspectionGeneration.current += 1; }, []);
  const backToRuns = () => {
    inspectionGeneration.current += 1;
    requestInFlight.current = false;
    setInspected(null); setPendingAction(null); setRequestError(null);
  };
  const open = async (summary: RunSummary, replay: boolean) => {
    if ((replay && locked) || requestInFlight.current) return;
    const action = replay ? 'replay' : 'inspect';
    const generation = inspectionGeneration.current;
    requestInFlight.current = true;
    setPendingAction(action); setRequestError(null);
    try {
      const run = await fetchStoredRun(summary.metadata.runId);
      if (generation !== inspectionGeneration.current) return;
      if (replay) onReplay(run, summary);
      else setInspected({ run, summary });
    } catch (reason: unknown) {
      if (generation !== inspectionGeneration.current) return;
      setRequestError({ action, detail: reason instanceof Error ? reason.message : null });
    } finally {
      if (generation === inspectionGeneration.current) {
        requestInFlight.current = false;
        setPendingAction(null);
      }
    }
  };
  const busy = pendingAction !== null;
  if (inspected) return <div className="analytics-stored-run">
    <button type="button" className="text-button stored-back" onClick={backToRuns}><ArrowLeft size={15} aria-hidden="true" />Back to Runs</button>
    {requestError && <p role="alert">{requestError.detail ?? 'Stored artifact failed.'}</p>}
    <StoredInspection key={inspected.summary.metadata.runId} {...inspected} replayDisabled={locked || busy}
      onReplay={() => void open(inspected.summary, true)} />
  </div>;
  const shown = visibleRuns(history.runs, { ...filters, model: DEFAULT_RUN_FILTERS.model });
  return <section className="experimental-runs" aria-label="Experimental Runs">
    <fieldset className="runs-toolbar" aria-label="Run filters">
      <label className="runs-category-filter">Task Category
        <select value={category} onChange={(event) => {
          const value = event.target.value;
          if (value === 'ALL' || value === 'REPAIR' || value === 'CREATE') onCategoryChange(value);
        }}><option value="ALL">All</option><option value="REPAIR">Repair</option><option value="CREATE">Create</option></select>
      </label>
      <RunListControls runs={modelOptionRuns} value={filters} onChange={onFiltersChange} />
    </fieldset>
    <div className="runs-results-summary">
      {!loading && !error && <strong className="runs-result-count" role="status">{shown.length.toLocaleString()} {shown.length === 1 ? 'run' : 'runs'} found</strong>}
      {(loading || error || history.errors.length > 0) && <div className="runs-history-notice">
        <HistoryNotice loading={loading} error={error} result={history} />
      </div>}
    </div>
    {requestError && <div role="alert" className="runs-request-error">
      {requestError.action === 'inspect' ? <><strong>Unable to load stored run.</strong>
        {requestError.detail && <small>{requestError.detail}</small>}</> : requestError.detail ?? 'Stored artifact failed.'}
    </div>}
    {busy && <p role="status" className="runs-pending"><span className="runs-spinner" aria-hidden="true" />
      {pendingAction === 'inspect' ? 'Loading stored run…' : 'Loading replay…'}</p>}
    {!loading && !error && <StoredRunList runs={shown} disabled={busy} replayDisabled={locked}
      onInspect={(run) => void open(run, false)} onReplay={(run) => void open(run, true)} />}
  </section>;
}
