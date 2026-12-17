import React from 'react';
import { Activity, Check, ChevronRight, CircleDot, Database, File, FileCheck, FileText, Hourglass, List, Shield, X } from 'lucide-react';
import type { ComputationalTelemetry, OracleResult, OracleStatus } from '../../../src/types/domain.js';
import type { ExperimentCategory, LivePipelinePhase } from '../types.js';
import { MODEL_PRESETS, RUNTIME_PROFILES, type RuntimeSettings } from '../utils/runtimeSettings.js';
import { formatDuration, formatTokens, oracleLabel } from '../utils/semanticDisplay.js';
import { PipelineEventStream } from './PipelineEventStream.js';

export type BaselineLiveProgress = {
  readonly inspectionObserved?: true;
} & Readonly<Partial<Record<'BUILD_SYNTAX' | 'SEMGREP' | 'TEST_HARNESS', boolean>>>;

interface Props {
  readonly taskId: string;
  readonly repoPath: string;
  readonly category: ExperimentCategory;
  readonly targetFiles: readonly string[];
  readonly testFiles: readonly string[];
  readonly settings: RuntimeSettings | null;
  readonly livePhase: LivePipelinePhase | null;
  readonly liveProgress?: BaselineLiveProgress | undefined;
  readonly oracleResults?: readonly Pick<OracleResult, 'oracle' | 'status'>[] | undefined;
  readonly telemetry?: ComputationalTelemetry | undefined;
  readonly candidatePatch?: string | undefined;
  readonly patchSection: React.ReactNode;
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

export function BaselineRunningView({
  taskId, repoPath, category, targetFiles, testFiles, settings, livePhase,
  liveProgress, oracleResults, telemetry, candidatePatch, patchSection, advancedDetails, logs
}: Props): React.JSX.Element {
  const phase = livePhase === null ? 'Not available' : {
    INSPECTION: 'Inspection', EVALUATION: 'Evaluation', REFINEMENT: 'Refinement'
  }[livePhase];
  const model = settings === null ? '\u2014'
    : MODEL_PRESETS.find((item) => item.identifier === settings.modelIdentifier)?.label ?? settings.modelIdentifier;
  const runtime = settings === null ? '\u2014'
    : RUNTIME_PROFILES[settings.runtimeProfile].runLabel;
  const language = settings === null ? '\u2014'
    : RUNTIME_PROFILES[settings.runtimeProfile].language;
  const oracleStatus = (oracle: OracleResult['oracle']) => oracleResults?.find((item) => item.oracle === oracle)?.status;
  const oracleTone = (oracle: OracleResult['oracle'], progress: boolean | undefined) => {
    const status = oracleStatus(oracle);
    return status !== undefined ? observationTone(status)
      : progress === false ? 'current' : progress === true ? 'observed' : 'unobserved';
  };
  const hasCandidate = candidatePatch !== undefined && candidatePatch.trim().length > 0;
  const steps = [
    { label: 'Inspection', help: 'Analyze task and context',
      tone: !liveProgress?.inspectionObserved ? 'unobserved' : livePhase === 'INSPECTION' ? 'current' : 'observed',
      observation: 'Observed' },
    { label: 'Candidate', help: 'Generate candidate patch', tone: hasCandidate ? 'observed' : 'unobserved',
      observation: 'Observed' },
    { label: 'Applicability', help: 'Check patch applicability', tone: observationTone(oracleStatus('APPLICABILITY')) },
    { label: 'Build', help: 'Compile and check syntax', tone: oracleTone('BUILD_SYNTAX', liveProgress?.BUILD_SYNTAX) },
    { label: 'Semgrep', help: 'Static analysis (SAST)', tone: oracleTone('SEMGREP', liveProgress?.SEMGREP) },
    { label: 'Functional Test', help: 'Run test harness', tone: oracleTone('FUNCTIONAL_TEST', liveProgress?.TEST_HARNESS) },
    { label: 'Complete', help: 'Finalize outcome', tone: 'unobserved' }
  ];
  const tokens = telemetry?.tokenUsageAvailable && telemetry.promptTokens !== null && telemetry.completionTokens !== null
    ? telemetry.promptTokens + telemetry.completionTokens : null;
  const executionFields = [
    ['Strategy', 'Baseline (Single-Agent)'], ['Model', model], ['Runtime', runtime], ['Language', language],
    ['Start time', '\u2014'], ['Elapsed time', '\u2014'],
    ['Target files', String(targetFiles.length)], ['Authoritative tests', String(testFiles.length)]
  ];
  const telemetryFields = [
    ['Total tokens', formatTokens(tokens, '\u2014')],
    ['Inference time', formatDuration(telemetry?.inferenceDurationMs, '\u2014')],
    ['Oracle time', formatDuration(telemetry?.oracleDurationAvailable ? telemetry.oracleDurationMs : null, '\u2014')],
    ['Total autonomous time', formatDuration(telemetry?.totalDurationMs, '\u2014')]
  ];

  return <>
    <header className="baseline-heading execution-run-header" aria-label="Run header">
      <div className="baseline-hero">
        <span className="baseline-live-label">LIVE SESSION</span>
        <div className="baseline-title"><h1>Baseline Run</h1></div>
        <p><span>Task {taskId}</span><span>{'\u2022'}</span><span>{category}</span><span>{'\u2022'}</span>
          <span className="baseline-hero-repository" title={repoPath}>{repoPath}</span></p>
      </div>
    </header>
    <div className="baseline-content">
      <section className="baseline-card baseline-pipeline" aria-label="Execution pipeline">
        <header className="baseline-panel-heading"><List aria-hidden="true" /><div><h2>Execution pipeline</h2>
          <p>Live progress and recorded oracle verdicts.</p></div></header>
        <ol className="baseline-pipeline-steps">{steps.map((step) => <li key={step.label} data-state={step.tone}>
          <span className="baseline-step-marker pipeline-marker" aria-hidden="true">
            {step.tone === 'completed' ? <Check size={10} /> : step.tone === 'failed' ? <X size={10} /> : null}
          </span>
          <strong>{step.label}</strong><small>{step.help}
            {step.tone === 'observed' && <><br />{step.observation ?? 'Finished; verdict unavailable'}</>}
          </small>
          {step.tone !== 'observed' &&
            <span className="baseline-sr-only">{step.tone === 'unobserved' ? 'Not observed' : step.tone}</span>}
        </li>)}</ol>
        <ul className="baseline-pipeline-legend" aria-label="Pipeline status legend">{[
          ['completed', 'Completed'], ['current', 'Current'], ['observed', 'Observed / Verdict pending'],
          ['unobserved', 'Not observed'], ['failed', 'Failed'], ['blocked', 'Blocked']
        ].map(([tone, label]) => <li key={tone}><i data-state={tone} className="pipeline-marker" aria-hidden="true">
          {tone === 'completed' ? <Check size={10} /> : tone === 'failed' ? <X size={10} /> : null}
        </i>{label}</li>)}</ul>
      </section>
      <section className="baseline-card baseline-autonomous" aria-label="Autonomous outcome">
        <Activity aria-hidden="true" /><div><h2>Autonomous outcome</h2><strong>RUNNING</strong>
          <small>Terminal outcome not yet observed. Current phase: {phase}.</small></div>
      </section>
      <div className="baseline-evidence-grid">
        <section className="baseline-card baseline-verification" aria-label="Verification results">
          <header className="baseline-panel-heading"><Shield aria-hidden="true" /><div><h2>Verification <em>(current observations)</em></h2>
            <p>Status of verification steps for the current candidate.</p></div></header>
          <ul>{([
            ['BUILD_SYNTAX', 'Build / Syntax', CircleDot],
            ['SEMGREP', 'Semgrep SAST', File],
            ['FUNCTIONAL_TEST', 'Functional Tests', FileCheck]
          ] as const).map(([oracle, label, Icon]) => {
            const status = oracleStatus(oracle);
            return <li key={oracle} data-state={observationTone(status)}><Icon size={14} aria-hidden="true" /><strong>{label}</strong>
              <span className="baseline-observation"><i data-state={observationTone(status)} />{status === undefined ? 'Not observed' : oracleLabel(status)}</span>
              <span>{'\u2014'}</span></li>;
          })}</ul>
        </section>
        <section className="baseline-card baseline-patch" aria-label="Patch Workspace">
          <header><FileText size={23} aria-hidden="true" /><h2>Patch Workspace</h2></header>
          {hasCandidate ? patchSection
            : <div className="baseline-patch-empty"><FileText size={26} aria-hidden="true" /><strong>No candidate patch observed.</strong>
              <p>Not available yet. Read-only during execution.</p></div>}
        </section>
      </div>
      <section className="baseline-card baseline-human" aria-label="Human finalization">
        <h2><Hourglass size={19} aria-hidden="true" />Human finalization</h2>
        <div className="terminal-human-status"><strong>Available after autonomous execution completes</strong></div>
        <p>Human approval or rejection does not change the autonomous outcome.</p>
      </section>
      <section className="baseline-card baseline-execution-details" aria-label="Execution details">
        <h2><FileText size={19} aria-hidden="true" />Execution details</h2>
        <dl>{executionFields.map(([label, value]) => <React.Fragment key={label}><dt>{label}</dt><dd>{value}</dd></React.Fragment>)}</dl>
        <details className="baseline-advanced execution-advanced"><summary><ChevronRight size={16} aria-hidden="true" /><span><strong>Advanced execution details</strong>
          <small>Read-only configuration and available iterations/candidates.</small></span></summary>{advancedDetails}</details>
      </section>
      <section className="baseline-telemetry-logs" aria-label="Telemetry and logs">
        <h2 className="execution-group-heading">Telemetry &amp; Logs</h2>
        <section className="baseline-info-card baseline-telemetry" aria-label="Telemetry live">
          <h2><Database size={20} aria-hidden="true" />Telemetry <em>(live)</em></h2>
          <dl>{telemetryFields.map(([label, value]) => <React.Fragment key={label}><dt>{label}</dt><dd>{value}</dd></React.Fragment>)}</dl>
        </section>
        <PipelineEventStream logs={logs} isRunning baselineRunning />
      </section>
    </div>
  </>;
}
