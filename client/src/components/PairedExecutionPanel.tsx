import React from 'react';
import { ModalFrame } from './ModalFrame.js';
import type {
  PairedExecutionRequestBody,
  PairedExecutionView,
  PairedRunOutcome
} from '../utils/pairedExecution.js';

interface PairedExecutionConfirmationProps {
  readonly taskId: string;
  readonly request: PairedExecutionRequestBody;
  readonly acknowledged: boolean;
  readonly running: boolean;
  readonly onAcknowledgedChange: (acknowledged: boolean) => void;
  readonly onCancel: () => void;
  readonly onConfirm: () => void;
}

export function PairedExecutionConfirmation({
  taskId,
  request,
  acknowledged,
  running,
  onAcknowledgedChange,
  onCancel,
  onConfirm
}: PairedExecutionConfirmationProps): React.JSX.Element {
  return <ModalFrame title="Confirm paired comparison" onClose={onCancel}>
    <p className="paired-confirmation-lead">
      This runs Baseline first, then Multi-Agent, on two independent copies of the approved source snapshot.
      The source repository itself is not used as a treatment worktree.
    </p>
    <div className="paired-confirmation-summary">
      <dl>
        <dt>Task</dt><dd>{taskId}</dd>
        <dt>Category</dt><dd>{request.category}</dd>
        <dt>Source repository</dt><dd><code>{request.sourceRepository}</code></dd>
        <dt>Runtime</dt><dd>{request.runtimeProfile}</dd>
        <dt>Model</dt><dd>{request.modelConfig.modelIdentifier}</dd>
      </dl>
    </div>
    <ul className="paired-strategy-explanation">
      <li><strong>Baseline:</strong> Coder only.</li>
      <li><strong>Multi-Agent:</strong> Coder + Reviewer + Self-Refinement.</li>
    </ul>
    <p className="paired-confirmation-safety">
      The server independently checks its approved-repository allowlist. Your confirmation does not grant
      authorization. Pair completion means both comparable runs were recorded; it does not mean either run converged.
    </p>
    <label className="paired-disposable-confirmation">
      <input type="checkbox" checked={acknowledged} disabled={running}
        onChange={(event) => onAcknowledgedChange(event.target.checked)} />
      I confirm this is an explicitly authorized disposable source repository.
    </label>
    <div className="paired-confirmation-actions">
      <button type="button" disabled={running} onClick={onCancel}>Cancel</button>
      <button type="button" className="primary-button" disabled={!acknowledged || running}
        onClick={() => {
          if (acknowledged && !running) onConfirm();
        }}>
        {running ? 'Starting paired comparison…' : 'Confirm and run paired comparison'}
      </button>
    </div>
  </ModalFrame>;
}

interface PairedExecutionPanelProps {
  readonly result: PairedExecutionView | null;
  readonly running: boolean;
  readonly loadingRunId: string | null;
  readonly onOpenRun: (runId: string) => void;
}

function TreatmentResult({
  label,
  role,
  result,
  loadingRunId,
  onOpenRun
}: {
  readonly label: string;
  readonly role: 'baseline' | 'multiAgent';
  readonly result: PairedRunOutcome | null;
  readonly loadingRunId: string | null;
  readonly onOpenRun: (runId: string) => void;
}): React.JSX.Element {
  const runId = result?.runId ?? null;
  return <section className="paired-treatment" aria-label={`${label} outcome`}>
    <h3>{label}</h3>
    <dl>
      <dt>Autonomous outcome</dt><dd>{result?.autonomousStatus ?? 'Not run'}</dd>
      <dt>Run ID</dt><dd><code>{runId ?? '—'}</code></dd>
      {result?.status && <><dt>Session status</dt><dd>{result.status}</dd></>}
      {result?.finalizationStatus && <><dt>Finalization</dt><dd>{result.finalizationStatus}</dd></>}
      {result?.candidateVerified !== null && result?.candidateVerified !== undefined &&
        <><dt>Candidate verified</dt><dd>{String(result.candidateVerified)}</dd></>}
    </dl>
    {result?.failureMessage && <p className="paired-treatment-failure">{result.failureMessage}</p>}
    {runId && <button type="button" className="paired-artifact-button"
      disabled={loadingRunId !== null}
      onClick={() => onOpenRun(runId)}>
      {loadingRunId === runId ? 'Opening V5 artifact…' : `Open ${label} V5 artifact`}
    </button>}
    {!runId && <p className="paired-no-run">No persisted run was returned for this treatment.</p>}
    <span className="paired-treatment-key" aria-hidden="true">{role === 'baseline' ? 'B' : 'M'}</span>
  </section>;
}

export function PairedExecutionPanel({
  result,
  running,
  loadingRunId,
  onOpenRun
}: PairedExecutionPanelProps): React.JSX.Element | null {
  if (!running && result === null) return null;
  const status = running ? 'RUNNING' : result?.status ?? 'FAILED';
  return <section className="paired-execution-panel" aria-labelledby="paired-execution-title"
    aria-busy={running || undefined} data-pair-status={status}>
    <header className="paired-panel-heading">
      <div>
        <span className="paired-panel-eyebrow">AUTHORITATIVE COMPARISON</span>
        <h2 id="paired-execution-title">Paired Baseline / Multi-Agent run</h2>
      </div>
      <strong className="paired-status-badge" data-status={status} role="status">{status}</strong>
    </header>
    {running
      ? <p role="status">Running Baseline first, followed by Multi-Agent. The pair is not complete until both artifacts are validated.</p>
      : <>
        {result?.failure && <p className="paired-result-failure">
          {result.failure.phase && <strong>{result.failure.phase}: </strong>}{result.failure.message}
        </p>}
        {result?.backendStatus === 'NON_COMPARABLE' &&
          <p className="paired-result-note">Backend status: NON_COMPARABLE. This is shown as INCOMPLETE here.</p>}
        {(result?.cleanup || result?.repositoryPaths) && <section className="paired-cleanup" aria-label="Disposable copy cleanup">
          <h3>Disposable copy cleanup</h3>
          <dl>
            <dt>Cleanup status</dt><dd>{result.cleanup?.status ?? 'Not reported'}</dd>
            {result.cleanup?.error && <><dt>Cleanup details</dt><dd>{result.cleanup.error}</dd></>}
          </dl>
          {result.cleanup?.status === 'RETAINED' &&
            <p>Disposable copies were retained. Cleanup status is separate from pair status.</p>
          }
          {result.repositoryPaths && <dl>
            <dt>Baseline retained path</dt><dd><code>{result.repositoryPaths.baseline ?? 'Not returned'}</code></dd>
            <dt>Multi-Agent retained path</dt><dd><code>{result.repositoryPaths.multiAgent ?? 'Not returned'}</code></dd>
          </dl>}
          {result.cleanup?.status === 'RETAINED' && !result.repositoryPaths &&
            <p>Retained copy paths were not returned.</p>}
        </section>}
        {result?.identity && <section className="paired-identity" aria-label="Shared experiment identity">
          <h3>Shared experiment identity</h3>
          <dl>
            <dt>Experiment</dt><dd><code>{result.identity.experimentId}</code></dd>
            <dt>Replicate</dt><dd><code>{result.identity.replicateId}</code></dd>
            <dt>Block</dt><dd><code>{result.identity.blockId}</code></dd>
          </dl>
        </section>}
        <div className="paired-treatment-grid">
          <TreatmentResult label="Baseline" role="baseline" result={result?.baseline ?? null}
            loadingRunId={loadingRunId} onOpenRun={onOpenRun} />
          <TreatmentResult label="Multi-Agent" role="multiAgent" result={result?.multiAgent ?? null}
            loadingRunId={loadingRunId} onOpenRun={onOpenRun} />
        </div>
        <p className="paired-completion-note">
          Pair status describes whether comparable runs were recorded. It is separate from each treatment’s convergence outcome.
        </p>
      </>}
  </section>;
}
