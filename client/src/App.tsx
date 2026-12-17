import { ArrowRight, BarChart2, BarChart3, Check, ChevronDown, Clock3, Code2, Coffee, Database, File, FileText, FlaskConical, Info, Lock, Play, Plus, Settings, Shield, SlidersHorizontal, SquareTerminal, Timer, User, Users, X } from 'lucide-react';
import React, { useEffect, useMemo, useReducer, useRef, useState } from 'react';
import { applyHunksToContent, createFullReplacementDiff, parseFileDiffs } from '../../src/git/UnifiedDiff.js';
import type { ExperimentCategory, RunSummary } from '../../src/types/analytics.js';
import type { PersistedStoredRun as StoredRun } from '../../src/types/storedRun.js';
import type { StoredRunV5 } from '../../src/types/experimentV5.js';
import { ActionToolbar } from './components/ActionToolbar.js';
import { DiagnosticsInspector } from './components/DiagnosticInspector.js';
import { PatchWorkspace, reviewSourceMetrics } from './components/PatchWorkspace.js';
import { PipelineEventStream } from './components/PipelineEventStream.js';
import { PipelineStatusPanel } from './components/PipelineStatusPanel.js';
import { BaselineRunningView, type BaselineLiveProgress } from './components/BaselineRunningView.js';
import { BaselineTerminalView } from './components/BaselineTerminalView.js';
import { MultiAgentRunView } from './components/MultiAgentRunView.js';
import { PairedExecutionConfirmation, PairedExecutionPanel } from './components/PairedExecutionPanel.js';
import { SessionHeader } from './components/SessionHeader.js';
import { TelemetryHUD } from './components/TelemetryHUD.js';
import type {
  LivePipelinePhase,
  WorkbenchSessionState,
  WorkbenchStreamEvent,
  WorkspaceFile
} from './types.js';
import {
  canonicalizeWorkspacePath,
  workspacePathsEqual
} from './utils/workspacePath.js';
import { AnalyticsView } from './components/AnalyticsView.js';
import { storedRunRepository, StoredRunDetails } from './components/RunDetails.js';
import { replayPresentation } from './utils/semanticDisplay.js';
import {
  DEFAULT_SETTINGS, CREATE_HELP, MODEL_PRESETS, RUNTIME_PROFILES, SELECTABLE_RUNTIME_PROFILES,
  isRuntimeProfile, runtimeRequest, settingsReducer, type RuntimeSettings
} from './utils/runtimeSettings.js';
import { humanReadOnlyReason, pendingHumanFiles, updateHumanDrafts } from './utils/humanEdit.js';
import {
  createPairedExecutionRequest,
  requestPairedExecution,
  type PairedExecutionRequestBody,
  type PairedExecutionView
} from './utils/pairedExecution.js';
import { ModelPresetOptions, SettingsModal } from './components/SettingsModal.js';
import './workbench.css';

const API_BASE = 'http://localhost:3000/api';

interface BenchmarkPreset {
  readonly id: string;
  readonly label: string;
  readonly issueSpec: string;
  readonly targetFile: string;
  readonly testFile: string;
}

const BENCHMARK_PRESETS: readonly BenchmarkPreset[] = [
  {
    id: 'BENCH-SEC-01',
    label: 'CWE-89: SQL Injection (SecRepair)',
    issueSpec: 'Fix SQL injection vulnerability in authenticate() by parameterizing the query and ensure authenticate() returns True on success.',
    targetFile: 'service.py',
    testFile: 'test_service.py'
  },
  {
    id: 'BENCH-SEC-02',
    label: 'CWE-22: Path Traversal (SecRepair)',
    issueSpec: 'Fix Path Traversal in get_file(). Normalize the resolved path. If outside base_dir, raise ValueError. Ensure valid files are returned.',
    targetFile: 'storage.py',
    testFile: 'test_storage.py'
  },
  {
    id: 'BENCH-SEC-03',
    label: 'CWE-78: OS Command Injection (SecRepair)',
    issueSpec: 'Fix OS Command Injection in check_process_status(). Remove shell=True, pass arguments as a list to subprocess.run, and ensure it returns a boolean.',
    targetFile: 'sys_proc.py',
    testFile: 'test_sys_proc.py'
  },
  {
    id: 'BENCH-SEC-04',
    label: 'CWE-502: Insecure Deserialization (SecRepair)',
    issueSpec: 'Fix Insecure Deserialization in load_payload(). Replace unsafe pickle with json.loads and raise ValueError if data cannot be parsed.',
    targetFile: 'serializer.py',
    testFile: 'test_serializer.py'
  },
  {
    id: 'BENCH-LOGIC-01',
    label: 'CWE-193: Off-by-one Pagination (BugsInPy)',
    issueSpec: 'Fix off-by-one calculation in paginate_items(). Page index is 1-based. Page 1 of size 2 must return items [0..2], page 2 items [2..4]. Return empty list if page is out of bounds.',
    targetFile: 'pagination.py',
    testFile: 'test_pagination.py'
  }
];

const fieldLabelStyle: React.CSSProperties = {
  fontSize: '0.8rem', color: 'var(--muted)', display: 'block', marginBottom: '7px', fontWeight: 550
};

const fieldControlStyle: React.CSSProperties = {
  width: '100%', padding: '10px 12px', boxSizing: 'border-box', background: 'var(--surface)',
  border: '1px solid var(--border)', color: 'var(--text)', borderRadius: '8px'
};

const gridFourStyle: React.CSSProperties = {
  display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(min(100%, 240px), 1fr))', gap: '12px', marginBottom: '12px'
};

interface TextSettingProps {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly placeholder?: string;
  readonly disabled: boolean;
  readonly onChange: (value: string) => void;
}

function TextSetting({ id, label, value, placeholder, disabled, onChange }: TextSettingProps): React.JSX.Element {
  return (
    <div>
      <label htmlFor={id} style={fieldLabelStyle}>{label}</label>
      <input id={id} value={value} placeholder={placeholder} disabled={disabled}
        onChange={(event) => onChange(event.target.value)} style={fieldControlStyle} />
    </div>
  );
}

interface ManifestSettingProps {
  readonly id: string;
  readonly label: string;
  readonly value: string;
  readonly disabled: boolean;
  readonly onChange: (value: string) => void;
  readonly individualRows?: boolean;
}

export function editManifestRow(value: string, index: number, replacement: string | null): string {
  const parts = value.split(/(\r?\n)/);
  const offset = index * 2;
  if (!Number.isInteger(index) || index < 0 || offset >= parts.length) {
    throw new RangeError('Manifest row is outside the current list.');
  }
  if (replacement !== null) parts[offset] = replacement;
  else if (offset < parts.length - 1) parts.splice(offset, 2);
  else parts.splice(Math.max(0, offset - 1), 2);
  return parts.join('');
}

function ManifestSetting({
  id,
  label,
  value,
  disabled,
  onChange,
  individualRows = false
}: ManifestSettingProps): React.JSX.Element {
  const list = useRef<HTMLDivElement>(null);
  const focusAddedRow = useRef(false);
  useEffect(() => {
    if (!focusAddedRow.current) return;
    focusAddedRow.current = false;
    const inputs = list.current?.querySelectorAll<HTMLInputElement>('input');
    inputs?.[inputs.length - 1]?.focus();
  }, [value]);
  if (individualRows) {
    return <div className="t0-file-field" ref={list}>
      <label htmlFor={id}>{label}<Info size={11} aria-hidden="true" /></label>
      <div className="t0-file-list">
        {value.split(/\r?\n/).map((path, index) => <div className="t0-file-row" key={index}>
          <File size={13} aria-hidden="true" />
          <input id={index === 0 ? id : `${id}-${index}`} aria-label={`${label} ${index + 1}`}
            value={path} disabled={disabled} spellCheck={false} placeholder="Enter a path"
            onChange={(event) => onChange(editManifestRow(value, index, event.target.value))}
            onPaste={(event) => {
              const pasted = event.clipboardData.getData('text');
              if (!pasted.includes('\n')) return;
              event.preventDefault();
              const input = event.currentTarget;
              onChange(editManifestRow(value, index,
                path.slice(0, input.selectionStart ?? 0) + pasted + path.slice(input.selectionEnd ?? path.length)));
            }} />
          <button type="button" disabled={disabled} aria-label={`Remove ${label.toLowerCase()} ${index + 1}`}
            onClick={() => onChange(editManifestRow(value, index, null))}><X size={11} /></button>
        </div>)}
        <button type="button" className="t0-add-file" disabled={disabled} onClick={() => {
          if (!value) { list.current?.querySelector('input')?.focus(); return; }
          focusAddedRow.current = true;
          onChange(`${value}\n`);
        }}><Plus size={12} />{id === 'target-files' ? 'Add file...' : 'Add test...'}</button>
      </div>
    </div>;
  }
  return (
    <div>
      <label
        htmlFor={id}
        style={fieldLabelStyle}
      >
        {label}
      </label>

      <textarea
        id={id}
        value={value}
        disabled={disabled}
        rows={4}
        spellCheck={false}
        placeholder="Un file per riga"
        onChange={(event) =>
          onChange(event.target.value)
        }
        style={{
          ...fieldControlStyle,
          minHeight: 92,
          resize: 'vertical',
          fontFamily: 'monospace'
        }}
      />
    </div>
  );
}


function isRecord(
  value: unknown
): value is Readonly<Record<string, unknown>> {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value)
  );
}

function isNonNegativeInteger(
  value: unknown
): value is number {
  return (
    typeof value === 'number' &&
    Number.isInteger(value) &&
    value >= 0
  );
}

function isNonNegativeFiniteNumber(
  value: unknown
): value is number {
  return (
    typeof value === 'number' &&
    Number.isFinite(value) &&
    value >= 0
  );
}

function isNullableNonNegativeInteger(
  value: unknown
): value is number | null {
  return (
    value === null ||
    isNonNegativeInteger(value)
  );
}

export function hasSelectedAutonomousCandidate(
  record: WorkbenchSessionState['iterations'][number] | undefined,
  runId: string | undefined,
  artifact: Pick<StoredRunV5, 'metadata' | 'semanticIterations' | 'candidates'> | undefined
): boolean {
  if (!record) return false;
  if (typeof record.patchDiff === 'string' && record.patchDiff.trim() !== '') return true;
  if (!runId || !artifact || artifact.metadata.runId !== runId) return false;

  const links = artifact.semanticIterations.filter((iteration) => iteration.verifiedIteration === record.iteration);
  if (links.length !== 1) return false;
  const candidates = artifact.candidates.filter((candidate) => candidate.candidateOrdinal === links[0]?.candidateOrdinal);
  const rawPatch = candidates[0]?.patch.rawPatch;
  return candidates.length === 1 && typeof rawPatch === 'string' && rawPatch.trim() !== '';
}

function isPhaseTransitionPayload(
  value: unknown
): value is Extract<
  WorkbenchStreamEvent,
  { readonly type: 'PHASE_TRANSITION' }
>['payload'] {
  if (!isRecord(value)) {
    return false;
  }

  return (
    isNonNegativeInteger(value.iteration) &&
    (
      value.state === 'INSPECTION' ||
      value.state === 'EVALUATION' ||
      value.state === 'REFINEMENT'
    )
  );
}

function isOracleProgressPayload(
  value: unknown
): value is Extract<
  WorkbenchStreamEvent,
  { readonly type: 'ORACLE_PROGRESS' }
>['payload'] {
  if (!isRecord(value)) {
    return false;
  }

  return (
    (
      value.tool === 'BUILD_SYNTAX' ||
      value.tool === 'SEMGREP' ||
      value.tool === 'TEST_HARNESS'
    ) &&
    typeof value.completed === 'boolean' &&
    isNonNegativeInteger(value.findingsCount)
  );
}

function isTelemetryUpdatePayload(
  value: unknown
): value is Extract<
  WorkbenchStreamEvent,
  { readonly type: 'TELEMETRY_UPDATE' }
>['payload'] {
  if (!isRecord(value)) {
    return false;
  }

  return (
    isNullableNonNegativeInteger(
      value.promptTokens
    ) &&
    isNullableNonNegativeInteger(
      value.completionTokens
    ) &&
    typeof value.tokenUsageAvailable ===
    'boolean' &&
    isNonNegativeFiniteNumber(
      value.durationMs
    ) &&
    (
      value.tokenUsageAvailable
        ? value.promptTokens !== null &&
        value.completionTokens !== null
        : value.promptTokens === null &&
        value.completionTokens === null
    )
  );
}

function hasIterationCompleteIdentity(
  value: unknown
): value is Readonly<{
  taskId: string;
}> {
  return (
    isRecord(value) &&
    typeof value.taskId === 'string' &&
    value.taskId.trim().length > 0
  );
}

type IncrementalStreamEvent =
  Exclude<
    WorkbenchStreamEvent,
    { readonly type: 'ITERATION_COMPLETE' }
  >;

type PhaseTransitionPayload =
  Extract<
    IncrementalStreamEvent,
    { readonly type: 'PHASE_TRANSITION' }
  >['payload'];

type OracleProgressPayload =
  Extract<
    IncrementalStreamEvent,
    { readonly type: 'ORACLE_PROGRESS' }
  >['payload'];

type TelemetryUpdatePayload =
  Extract<
    IncrementalStreamEvent,
    { readonly type: 'TELEMETRY_UPDATE' }
  >['payload'];

function parseWorkbenchStreamPayload(
  expectedType: 'PHASE_TRANSITION',
  rawData: string
): PhaseTransitionPayload | null;

function parseWorkbenchStreamPayload(
  expectedType: 'ORACLE_PROGRESS',
  rawData: string
): OracleProgressPayload | null;

function parseWorkbenchStreamPayload(
  expectedType: 'TELEMETRY_UPDATE',
  rawData: string
): TelemetryUpdatePayload | null;

function parseWorkbenchStreamPayload(
  expectedType:
    IncrementalStreamEvent['type'],
  rawData: string
):
  | PhaseTransitionPayload
  | OracleProgressPayload
  | TelemetryUpdatePayload
  | null {
  let parsed: unknown;

  try {
    parsed =
      JSON.parse(rawData) as unknown;
  } catch {
    return null;
  }

  switch (expectedType) {
    case 'PHASE_TRANSITION':
      return isPhaseTransitionPayload(parsed)
        ? parsed
        : null;

    case 'ORACLE_PROGRESS':
      return isOracleProgressPayload(parsed)
        ? parsed
        : null;

    case 'TELEMETRY_UPDATE':
      return isTelemetryUpdatePayload(parsed)
        ? parsed
        : null;
  }
}

function parseIterationCompleteIdentity(
  rawData: string
): Readonly<{
  taskId: string;
}> | null {
  let parsed: unknown;

  try {
    parsed =
      JSON.parse(rawData) as unknown;
  } catch {
    return null;
  }

  return hasIterationCompleteIdentity(parsed)
    ? parsed
    : null;
}

function parseManifestFiles(
  value: string
): readonly string[] {
  const normalizedFiles =
    value
      .split(/\r?\n/)
      .map((file) => file.trim())
      .filter((file) => file.length > 0);

  return Array.from(
    new Set(normalizedFiles)
  );
}

function serializeManifestFiles(
  files: readonly string[]
): string {
  return files.join('\n');
}


export function InfrastructureErrorSummary({
  session, requestMessage, taskId, repoPath, strategy, runtime, onDismiss, children
}: {
  readonly session: WorkbenchSessionState | null;
  readonly requestMessage?: string | undefined;
  readonly taskId: string;
  readonly repoPath: string;
  readonly strategy: string | null;
  readonly runtime: string | undefined;
  readonly onDismiss?: () => void;
  readonly children?: React.ReactNode;
}) {
  const failure = session?.failure;
  const rollback = session?.rollbackResult;
  return <section className="infra-summary terminal-card" aria-labelledby="infra-error-title">
    <header>
      <div><h1 id="infra-error-title">{session ? 'Infrastructure error' : 'Execution request error'}</h1>
        <span className="infra-error-badge">{session ? 'INFRASTRUCTURE_ERROR' : 'No recorded run outcome'}</span></div>
      {onDismiss && <button type="button" onClick={onDismiss}>Dismiss error</button>}
    </header>
    <h2>Error details</h2>
    <p className="infra-error-message">{failure?.message || session?.terminationReason || requestMessage || 'Not reported'}</p>
    <dl>
      <dt>Error category</dt><dd>{failure?.category ?? 'Not reported'}</dd>
      <dt>Failed phase</dt><dd>{failure?.phase ?? 'Not reported'}</dd>
      <dt>Failed operation</dt><dd>Not reported</dd>
      <dt>Rollback result</dt><dd>{rollback?.status ?? 'Not reported'}{rollback?.message && <span className="infra-error-message">{rollback.message}</span>}</dd>
      <dt>Quarantine status</dt><dd>Not reported</dd>
    </dl>
    <h2>Run context</h2>
    <dl>
      <dt>Task ID</dt><dd>{(session?.taskId ?? taskId) || 'Not reported'}</dd>
      <dt>Repository</dt><dd>{repoPath || 'Not reported'}</dd>
      <dt>Strategy</dt><dd>{strategy ?? 'Not reported'}</dd>
      <dt>Runtime</dt><dd>{runtime ?? 'Not reported'}</dd>
    </dl>
    {children}
  </section>;
}

export const App: React.FC = () => {
  const [repoPath, setRepoPath] = useState('C:\\Users\\v.papa\\OneDrive - Avanade\\Personale\\Tesi\\target-repositories\\sandbox_test');
  const [taskId, setTaskId] = useState('task-001');
  const [issueSpec, setIssueSpec] = useState('Fix SQL injection vulnerability in authenticate() and ensure test suite passes.');
  const [targetFilesText, setTargetFilesText] = useState('service.py');
  const [testFilesText, setTestFilesText] = useState('test_service.py');
  const [targetFiles, setTargetFiles] = useState<readonly string[]>(['service.py']);
  const [testFiles, setTestFiles] = useState<readonly string[]>(['test_service.py']);
  const [taskCategory, setTaskCategory] = useState<ExperimentCategory>('REPAIR');
  const [benchmarkSelection, setBenchmarkSelection] = useState('');
  const [settings, dispatchSettings] = useReducer(settingsReducer, { applied: DEFAULT_SETTINGS, draft: null, error: null });
  const [runSettings, setRunSettings] = useState<RuntimeSettings | null>(null);
  const [session, setSession] = useState<WorkbenchSessionState | null>(null);
  const [observedInspectionRunId, setObservedInspectionRunId] = useState<string | null>(null);
  const [livePhase, setLivePhase] = useState<LivePipelinePhase | null>(null);
  const [baselineLiveProgress, setBaselineLiveProgress] = useState<BaselineLiveProgress>({});
  const [selectedIteration, setSelectedIteration] = useState(1);
  const [fallbackOriginalCode, setFallbackOriginalCode] = useState('');
  const [fallbackModifiedCode, setFallbackModifiedCode] = useState('');
  const [humanOverrideDrafts, setHumanOverrideDrafts] = useState<Readonly<Record<string, string>>>({});
  const [workspaceFiles, setWorkspaceFiles] = useState<readonly WorkspaceFile[]>([]);
  const [workspaceOriginalSources, setWorkspaceOriginalSources] = useState<Readonly<Record<string, string>>>({});
  const [workspaceTestSources, setWorkspaceTestSources] = useState<Readonly<Record<string, string>>>({});
  const [selectedFilePath, setSelectedFilePath] = useState('');
  const [isRunning, setIsRunning] = useState(false);
  const [statusMessage, setStatusMessage] = useState<{
    text: string; isError: boolean; execution?: 'result' | 'request-error';
  } | null>(null);
  const [sseLogs, setSseLogs] = useState<string[]>([]);
  const [activeTab, setActiveTab] = useState<'WORKSPACE' | 'ANALYTICS'>('WORKSPACE');
  const [replayRunId, setReplayRunId] = useState<string | null>(null);
  const [displayedRun, setDisplayedRun] = useState<StoredRun | null>(null);
  const [displayedSummary, setDisplayedSummary] = useState<RunSummary | undefined>(undefined);
  const [executionMode, setExecutionMode] = useState<'BASELINE' | 'MULTI_AGENT' | null>(null);
  const [isPairedRunning, setIsPairedRunning] = useState(false);
  const [pairedConfirmation, setPairedConfirmation] = useState<{
    readonly taskId: string;
    readonly request: PairedExecutionRequestBody;
    readonly acknowledged: boolean;
  } | null>(null);
  const [pairedResult, setPairedResult] = useState<PairedExecutionView | null>(null);
  const [pairedArtifactLoadingRunId, setPairedArtifactLoadingRunId] = useState<string | null>(null);
  const [isFinalizing, setIsFinalizing] = useState(false);
  const [analyticsInitialSection, setAnalyticsInitialSection] = useState<'Overview' | 'Runs'>('Overview');
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [leaveRunConfirmation, setLeaveRunConfirmation] = useState<
    { action: 'workbench' } | { action: 'replay'; run: StoredRun; summary: RunSummary } | null
  >(null);
  const [isReviewOpen, setIsReviewOpen] = useState(false);
  const runningRef = useRef(isRunning);
  runningRef.current = isRunning || isPairedRunning;

  const finalizationLockRef = useRef(false);
  const overrideSubmissionRef = useRef<{
    readonly taskId: string;
    readonly runId: string | undefined;
    readonly patch: string;
    readonly files: readonly WorkspaceFile[];
    readonly drafts: Readonly<Record<string, string>>;
    readonly editedPaths: readonly string[];
  } | null>(null);
  const approvedOverrideRef = useRef<typeof overrideSubmissionRef.current>(null);
  const eventSourceRef = useRef<EventSource | null>(null);
  const activeStreamTaskIdRef = useRef<string | null>(null);
  const streamGenerationRef = useRef(0);
  const sourceReadGenerationRef = useRef(0);

  const isCreateMode = taskCategory === 'CREATE';
  const isWorkbenchT0 = activeTab === 'WORKSPACE' && !session && !isRunning && !isFinalizing && !replayRunId;
  const isBaselineRunning = activeTab === 'WORKSPACE' && isRunning && executionMode === 'BASELINE' && !replayRunId && !isFinalizing;
  const primaryTargetFile = targetFiles[0] ?? '';
  const disabledConfiguration = isRunning || isPairedRunning || isFinalizing || !!replayRunId ||
    pairedConfirmation !== null;
  const currentIterData = session?.iterations[selectedIteration - 1];
  const archiveSourcesUnavailable = replayRunId !== null && displayedRun !== null &&
    replayPresentation(displayedRun).targetSources === null;
  const autonomousStatus = session?.autonomousStatus ??
    (session?.status === 'CONVERGED' ||
      session?.status === 'UNRESOLVED' ||
      session?.status === 'FAILED' ||
      session?.status === 'INFRASTRUCTURE_ERROR'
      ? session.status
      : null);
  const baselineTerminalOutcome = autonomousStatus === 'CONVERGED' || autonomousStatus === 'UNRESOLVED' || autonomousStatus === 'FAILED'
    ? autonomousStatus : null;
  const isBaselineTerminal = activeTab === 'WORKSPACE' && executionMode === 'BASELINE' && !isRunning && !replayRunId &&
    session !== null && baselineTerminalOutcome !== null;
  const isMultiAgentRun = activeTab === 'WORKSPACE' && executionMode === 'MULTI_AGENT' && !replayRunId &&
    (isRunning || (session !== null && baselineTerminalOutcome !== null));
  const isMultiAgentTerminal = isMultiAgentRun && !isRunning;
  const multiAgentRunState = isRunning ? 'RUNNING' : baselineTerminalOutcome;
  const isInfrastructureTerminal = activeTab === 'WORKSPACE' && !isRunning && !replayRunId &&
    autonomousStatus === 'INFRASTRUCTURE_ERROR';
  const isStyledWorkbench = isWorkbenchT0 || isBaselineRunning || isBaselineTerminal || isMultiAgentRun || isInfrastructureTerminal;
  const finalizationStatus = session?.finalizationStatus ?? 'NOT_FINALIZED';
  const hasUnfinalizedLiveRun = !replayRunId && session !== null && finalizationStatus === 'NOT_FINALIZED';
  const isHumanAugmented = finalizationStatus === 'APPROVED' && session?.isHumanAugmented === true;
  const reviewEditContext = { archived: !!replayRunId, running: isRunning, session, selectedIteration };
  const reviewReadOnlyReason = humanReadOnlyReason({ ...reviewEditContext, finalizing: false });
  const editReadOnlyReason = isFinalizing
    ? humanReadOnlyReason({ ...reviewEditContext, finalizing: true })
    : reviewReadOnlyReason;
  const pendingFiles = pendingHumanFiles(workspaceFiles, humanOverrideDrafts);
  const hasPendingHumanOverride = !replayRunId && pendingFiles.length > 0;
  const reviewEligible = (isBaselineTerminal || isMultiAgentTerminal) &&
    (session?.status === 'CONVERGED' || session?.status === 'UNRESOLVED' || session?.status === 'FAILED') &&
    finalizationStatus === 'NOT_FINALIZED' && reviewReadOnlyReason === null &&
    currentIterData?.isApplicable === true && currentIterData.patchDiff.trim().length > 0 &&
    selectedIteration === session?.iterations.length && workspaceFiles.some((file) => file.role === 'TARGET');
  const canReviewPatch = reviewEligible && !isFinalizing;
  const overrideSubmission = overrideSubmissionRef.current;
  const showHumanReview = isReviewOpen && reviewEligible && (!isFinalizing || overrideSubmission === null);
  const isReviewFinalizing = showHumanReview && isFinalizing;
  const showOverrideProgress = isFinalizing && finalizationLockRef.current && overrideSubmission !== null &&
    hasPendingHumanOverride && (isBaselineTerminal || isMultiAgentTerminal) &&
    finalizationStatus === 'NOT_FINALIZED' &&
    (session?.status === 'CONVERGED' || session?.status === 'UNRESOLVED' || session?.status === 'FAILED');
  const approvedOverride = approvedOverrideRef.current;
  const showApprovedOverride = (isBaselineTerminal || isMultiAgentTerminal) && !isFinalizing &&
    !finalizationLockRef.current && finalizationStatus === 'APPROVED' && isHumanAugmented &&
    approvedOverride !== null && session?.taskId === approvedOverride.taskId &&
    session?.runId === approvedOverride.runId && session?.finalPatch === approvedOverride.patch &&
    !!session?.approvalCommitHash;
  const showHumanReviewScreen = showHumanReview || showOverrideProgress || showApprovedOverride;
  const dirtyFilePaths = new Set(pendingFiles);
  const canApproveAutonomous =
    !disabledConfiguration &&
    !!session &&
    finalizationStatus === 'NOT_FINALIZED' &&
    autonomousStatus === 'CONVERGED' &&
    session.candidateVerified === true;

  const canApproveHumanOverride =
    !disabledConfiguration && editReadOnlyReason === null &&
    !!session &&
    finalizationStatus === 'NOT_FINALIZED' &&
    hasPendingHumanOverride &&
    (
      autonomousStatus === 'CONVERGED' ||
      autonomousStatus === 'UNRESOLVED' ||
      autonomousStatus === 'FAILED'
    );

  const canApprove =
    canApproveHumanOverride ||
    canApproveAutonomous;


  const canReject = !disabledConfiguration && !!session && finalizationStatus === 'NOT_FINALIZED' && (
    autonomousStatus === 'CONVERGED' ||
    autonomousStatus === 'UNRESOLVED' ||
    autonomousStatus === 'FAILED' ||
    autonomousStatus === 'INFRASTRUCTURE_ERROR'
  );

  const resetExecutionState = (): void => {
    approvedOverrideRef.current = null;
    setPairedResult(null);
    setIsReviewOpen(false);
    sourceReadGenerationRef.current += 1;
    closeEventSource();
    setSession(null);
    setObservedInspectionRunId(null);
    setDisplayedRun(null);
    setDisplayedSummary(undefined);
    setWorkspaceFiles([]);
    setWorkspaceOriginalSources({});
    setWorkspaceTestSources({});
    setHumanOverrideDrafts({});
    setSelectedFilePath('');
    setSelectedIteration(1);
    setFallbackOriginalCode('');
    setFallbackModifiedCode('');
    setStatusMessage(null);
    setLivePhase(null);
    setSseLogs([]);
    setExecutionMode(null);
  };

  const returnToWorkbench = (): void => {
    if (runningRef.current || finalizationLockRef.current) {
      return;
    }

    setLeaveRunConfirmation(null);
    setReplayRunId(null);
    resetExecutionState();

    setRunSettings(null);
    setBenchmarkSelection('');

    setTaskId('');
    setIssueSpec('');

    setTargetFilesText('');
    setTestFilesText('');
    setTargetFiles([]);
    setTestFiles([]);

    setTaskCategory('REPAIR');
    setActiveTab('WORKSPACE');
  };

  const handleBackToWorkbench = (): void => {
    if (runningRef.current || finalizationLockRef.current) {
      return;
    }

    if (hasUnfinalizedLiveRun) {
      setLeaveRunConfirmation((current) => current ?? { action: 'workbench' });
      return;
    }

    returnToWorkbench();
  };

  const loadPersistedRun = async (runId: string, signal?: AbortSignal): Promise<StoredRun> => {
    const response = await fetch(`${API_BASE}/experiments/${encodeURIComponent(runId)}`, signal ? { signal } : {});
    const text = await response.text();
    const data = text.trim() ? JSON.parse(text) as unknown : undefined;
    if (!response.ok) {
      const errorData = typeof data === 'object' && data !== null ? data as { error?: unknown } : null;
      throw new Error(String(errorData?.error ?? `Run ${runId} non recuperabile.`));
    }
    return data as StoredRun;
  };

  useEffect(() => {
    const runId = session?.runId;
    if (!runId || isRunning) {
      setDisplayedRun(null);
      setDisplayedSummary(undefined);
      return;
    }
    const controller = new AbortController();
    void Promise.all([
      loadPersistedRun(runId, controller.signal),
      fetch(`${API_BASE}/analytics/history`, { signal: controller.signal })
    ]).then(async ([run, response]) => {
      if (!response.ok) throw new Error('Impossibile caricare le osservazioni analytics del run.');
      const history = await response.json() as RunSummary[];
      if (controller.signal.aborted) return;
      const summary = history.find((item) => item.metadata.runId === runId);
      if (!summary) throw new Error(`Osservazioni analytics non disponibili per il run ${runId}.`);
      setDisplayedRun(run);
      setDisplayedSummary(summary);
    }).catch((error: unknown) => {
      if (controller.signal.aborted) return;
      setStatusMessage({ text: error instanceof Error ? error.message : 'Errore nei dettagli del run.', isError: true });
    });
    return () => controller.abort();
  }, [session?.runId, session?.finalizationStatus, isRunning]);

  const applyTerminalExecutionState = (state: WorkbenchSessionState): void => {
    setSession(state);
    setSelectedIteration(Math.max(1, state.currentIteration));
    setLivePhase(null);
    const isFailure = state.status === 'FAILED' || state.status === 'UNRESOLVED' || state.status === 'INFRASTRUCTURE_ERROR';
    const details = state.failure ?
      `${state.failure.phase} / ${state.failure.category}: ${state.failure.message}`
      : state.terminationReason ?? '';
    setStatusMessage({
      text: `${state.category} concluso con stato ${state.status} (Iterazione ${state.currentIteration}/${state.maxIterations}). ${details}`,
      isError: isFailure,
      execution: 'result'
    });
  };

  const reportInvalidStreamEvent = (
    eventType: WorkbenchStreamEvent['type']
  ): void => {
    setSseLogs((previous) => [
      ...previous,
      `[SSE] Evento ${eventType} ignorato: payload non valido.`
    ]);
  };

  const closeEventSource = (): void => {
    const current =
      eventSourceRef.current;

    eventSourceRef.current = null;
    activeStreamTaskIdRef.current = null;

    if (current) {
      current.close();
    }
  };

  const openEventSource = (
    executionTaskId: string,
    isBaseline: boolean
  ) => {
    closeEventSource();

    const streamGeneration =
      streamGenerationRef.current + 1;

    streamGenerationRef.current =
      streamGeneration;

    const sse =
      new EventSource(
        `${API_BASE}/tasks/` +
        `${encodeURIComponent(executionTaskId)}/stream`
      );

    eventSourceRef.current = sse;
    activeStreamTaskIdRef.current =
      executionTaskId;
    let inspectionRunIds: Set<string> | undefined = new Set();

    const isCurrentStream = (): boolean =>
      eventSourceRef.current === sse &&
      activeStreamTaskIdRef.current ===
      executionTaskId &&
      streamGenerationRef.current ===
      streamGeneration;

    sse.addEventListener(
      'PHASE_TRANSITION',
      (event: MessageEvent<string>) => {
        if (!isCurrentStream()) {
          return;
        }

        const payload =
          parseWorkbenchStreamPayload(
            'PHASE_TRANSITION',
            event.data
          );

        if (!payload) {
          reportInvalidStreamEvent(
            'PHASE_TRANSITION'
          );
          return;
        }

        setLivePhase(payload.state);
        if (payload.state === 'INSPECTION' && typeof payload.runId === 'string' && payload.runId.trim()) {
          inspectionRunIds?.add(payload.runId);
        }
        if (isBaseline && payload.state === 'INSPECTION') {
          setBaselineLiveProgress((previous) => ({ ...previous, inspectionObserved: true }));
        }


        setSseLogs((previous) => [
          ...previous,
          `[FSM] Iterazione #${payload.iteration} ` +
          `-> Stato: ${payload.state}`
        ]);
      }
    );

    sse.addEventListener(
      'ORACLE_PROGRESS',
      (event: MessageEvent<string>) => {
        if (!isCurrentStream()) {
          return;
        }

        const payload =
          parseWorkbenchStreamPayload(
            'ORACLE_PROGRESS',
            event.data
          );

        if (!payload) {
          reportInvalidStreamEvent(
            'ORACLE_PROGRESS'
          );
          return;
        }

        if (isBaseline) {
          setBaselineLiveProgress((previous) => ({ ...previous, [payload.tool]: payload.completed }));
        }
        setSseLogs((previous) => [
          ...previous,
          `[Oracle] ${payload.tool}: ` +
          `${payload.completed ? 'completato' : 'in corso'} ` +
          `(${payload.findingsCount} anomalie/fallimenti)`
        ]);
      }
    );

    sse.addEventListener(
      'TELEMETRY_UPDATE',
      (event: MessageEvent<string>) => {
        if (!isCurrentStream()) {
          return;
        }

        const payload =
          parseWorkbenchStreamPayload(
            'TELEMETRY_UPDATE',
            event.data
          );

        if (!payload) {
          reportInvalidStreamEvent(
            'TELEMETRY_UPDATE'
          );
          return;
        }

        const tokenSummary =
          payload.tokenUsageAvailable
            ? `${payload.promptTokens ?? 0} prompt + ` +
            `${payload.completionTokens ?? 0} completion token`
            : 'token usage non disponibile';

        setSseLogs((previous) => [
          ...previous,
          `[Telemetry] ${tokenSummary}; ` +
          `total duration ${payload.durationMs} ms (not inference duration)`
        ]);
      }
    );

    sse.addEventListener(
      'ITERATION_COMPLETE',
      (event: MessageEvent<string>) => {
        if (!isCurrentStream()) {
          return;
        }

        const payload =
          parseIterationCompleteIdentity(
            event.data
          );

        if (!payload) {
          reportInvalidStreamEvent(
            'ITERATION_COMPLETE'
          );
          return;
        }

        if (payload.taskId !== executionTaskId) {
          reportInvalidStreamEvent(
            'ITERATION_COMPLETE'
          );
          return;
        }

        setSseLogs((previous) => [
          ...previous,
          `[FSM] Elaborazione terminale ricevuta ` +
          `per task ${payload.taskId}; ` +
          `in attesa della response HTTP autoritativa.`
        ]);
      });

    sse.onerror = () => {
      if (!isCurrentStream()) {
        return;
      }

      setSseLogs((previous) => [
        ...previous,
        '[SSE] Connessione stream interrotta; ' +
        'l’esecuzione HTTP resta autoritativa.'
      ]);

      closeEventSource();
    };
    return {
      streamGeneration,
      takeInspectionObservation(runId: string): string | null {
        const observed = streamGenerationRef.current === streamGeneration && inspectionRunIds?.has(runId);
        inspectionRunIds = undefined;
        return observed ? runId : null;
      }
    };
  };


  useEffect(() => {
    return () => {
      const current = eventSourceRef.current;
      eventSourceRef.current = null;
      activeStreamTaskIdRef.current = null;
      current?.close();
    };
  }, []);


  const readRepositoryFile = async (filePath: string): Promise<string | null> => {
    const requestUrl = `${API_BASE}/files/read?repoPath=${encodeURIComponent(repoPath)}&filePath=${encodeURIComponent(filePath)}`;
    const response = await fetch(requestUrl);
    if (response.status === 404) return null;
    if (!response.ok) throw new Error(`Impossibile leggere ${filePath} (${response.status}).`);
    const data = await response.json() as { content?: string };
    return data.content ?? '';
  };

  const loadOriginalCode = async (propagateError = true): Promise<string | undefined> => {
    const generation = ++sourceReadGenerationRef.current;
    if (!primaryTargetFile) {
      if (taskCategory === 'CREATE') {
        if (sourceReadGenerationRef.current === generation) setFallbackOriginalCode('');
        return '';
      }
      throw new Error('Dichiara almeno un file target.');
    }
    try {
      const content = await readRepositoryFile(primaryTargetFile);

      if (
        content === null &&
        taskCategory === 'CREATE'
      ) {
        if (sourceReadGenerationRef.current === generation) setFallbackOriginalCode('');
        return '';
      }

      if (content === null) {
        throw new Error(
          `File target non trovato: ${primaryTargetFile}`
        );
      }

      if (sourceReadGenerationRef.current === generation) setFallbackOriginalCode(content);
      return content;
    } catch (error: unknown) {
      const message =
        error instanceof Error
          ? error.message
          : String(error);

      if (sourceReadGenerationRef.current === generation) {
        setFallbackOriginalCode('');
        setStatusMessage({
          text:
            `Impossibile leggere il target ` +
            `"${primaryTargetFile}": ${message}`,
          isError: true
        });
      }

      if (propagateError) throw error;
      return undefined;
    }
  };


  const handleOverrideChange = (filePath: string, updatedSource: string): void => {
    const file = workspaceFiles.find((candidate) => workspacePathsEqual(
      candidate.path,
      filePath
    ));
    if (!file || editReadOnlyReason !== null || file.role !== 'TARGET') return;
    setHumanOverrideDrafts((current) => updateHumanDrafts(current, file, updatedSource));
  };

  useEffect(() => {
    if (!replayRunId && primaryTargetFile.trim()) void loadOriginalCode(false);
    return () => { sourceReadGenerationRef.current += 1; };
  }, [repoPath, primaryTargetFile, taskCategory, replayRunId]);

  useEffect(() => {
    const updateWorkspace = async (): Promise<void> => {
      if (isRunning) return;
      if (!session) {
        setWorkspaceFiles([]);
        setSelectedFilePath('');
        return;
      }

      if (archiveSourcesUnavailable) {
        setWorkspaceFiles([]);
        return;
      }

      const index =
        Math.max(
          0,
          Math.min(
            selectedIteration - 1,
            Math.max(
              0,
              session.iterations.length - 1
            )
          )
        );

      const record =
        session.iterations[index];

      const fileDiffs =
        record?.patchDiff &&
          record.isApplicable
          ? parseFileDiffs(
            record.patchDiff
          )
          : [];

      const diffByPath =
        new Map(
          fileDiffs.map(
            (fileDiff) => [
              canonicalizeWorkspacePath(
                fileDiff.file
              ),
              fileDiff
            ] as const
          )
        );

      const normalizedTargetPaths =
        targetFiles.map(
          canonicalizeWorkspacePath
        );

      const normalizedTestPaths =
        testFiles.map(
          canonicalizeWorkspacePath
        );

      const targetPathSet =
        new Set(
          normalizedTargetPaths
        );

      const testPathSet =
        new Set(
          normalizedTestPaths
        );

      for (
        const patchedPath
        of diffByPath.keys()
      ) {
        if (
          !targetPathSet.has(patchedPath) &&
          !testPathSet.has(patchedPath)
        ) {
          throw new Error(
            `La patch contiene il file ${patchedPath}, ` +
            `che non appartiene al manifest target/test.`
          );
        }
      }

      const materializablePaths =
        [
          ...normalizedTargetPaths,
          ...normalizedTestPaths
        ].filter(
          (filePath, index, values) =>
            values.indexOf(filePath) === index
        ).filter(
          (filePath) =>
            targetPathSet.has(filePath) ||
            getOriginalSource(
              filePath,
              workspaceTestSources
            ) !== undefined ||
            diffByPath.has(filePath)
        );

      const files: WorkspaceFile[] =
        materializablePaths.map(
          (manifestPath) => {
            const role =
              targetPathSet.has(
                manifestPath
              )
                ? 'TARGET' as const
                : 'TEST' as const;

            const sourceMap =
              role === 'TARGET'
                ? workspaceOriginalSources
                : workspaceTestSources;

            const fileDiff =
              diffByPath.get(
                manifestPath
              );

            const snapshotContent =
              getOriginalSource(
                manifestPath,
                sourceMap
              );

            if (
              snapshotContent === undefined &&
              !fileDiff?.isNewFile
            ) {
              throw new Error(
                `Snapshot storica non disponibile per ` +
                `${role} ${manifestPath}.`
              );
            }

            const originalContent =
              fileDiff?.isNewFile
                ? ''
                : snapshotContent ?? '';

            if (!fileDiff) {
              return {
                path: manifestPath,
                originalContent,
                modifiedContent:
                  originalContent,
                status:
                  'UNCHANGED' as const,
                role
              };
            }

            const modifiedContent =
              applyHunksToContent(
                originalContent,
                fileDiff.hunks,
                {
                  preserveNewFileEof: session.category === 'CREATE' && fileDiff.isNewFile,
                  applyRepairEofOnlyChange: session.category === 'REPAIR' && !fileDiff.isNewFile
                }
              );

            if (modifiedContent === null) {
              throw new Error(
                `Impossibile applicare deterministicamente ` +
                `gli hunk alla snapshot di ${manifestPath}.`
              );
            }

            return {
              path: manifestPath,
              originalContent,
              modifiedContent,
              status:
                fileDiff.isNewFile
                  ? 'NEW' as const
                  : 'MODIFIED' as const,
              role
            };
          }
        );

      setWorkspaceFiles(files);

      const preferred =
        files.find(
          (file) =>
            workspacePathsEqual(
              file.path,
              selectedFilePath
            )
        ) ??
        files.find(
          (file) =>
            file.role === 'TARGET'
        ) ??
        files[0];

      if (!preferred) {
        setSelectedFilePath('');
        return;
      }

      setSelectedFilePath(
        preferred.path
      );

    };

    void updateWorkspace().catch(
      (error: unknown) => {
        const message =
          error instanceof Error
            ? error.message
            : String(error);

        setWorkspaceFiles([]);
        setSelectedFilePath('');
        setFallbackOriginalCode('');
        setFallbackModifiedCode('');

        setStatusMessage({
          text:
            `Impossibile ricostruire ` +
            `il workspace: ${message}`,
          isError: true
        });
      }
    );
  }, [
    isRunning,
    session,
    selectedIteration,
    targetFiles,
    testFiles,
    workspaceOriginalSources,
    workspaceTestSources,
    archiveSourcesUnavailable
  ]);

  useEffect(() => {
    if (!session) {
      setFallbackModifiedCode(
        fallbackOriginalCode
      );
    }
  }, [
    session,
    fallbackOriginalCode
  ]);

  const handleApplyPreset = (presetId: string): void => {
    const preset = BENCHMARK_PRESETS.find((candidate) => candidate.id === presetId);
    if (!preset) {
      return;
    }
    setBenchmarkSelection(presetId);
    setReplayRunId(null);
    resetExecutionState();

    setTaskId(preset.id);
    setIssueSpec(preset.issueSpec);
    setTargetFiles([preset.targetFile]);
    setTestFiles([preset.testFile]);
    setTargetFilesText(preset.targetFile);
    setTestFilesText(preset.testFile);
    setTaskCategory('REPAIR');

  };

  const handleExecute = async (isBaseline: boolean): Promise<void> => {
    if (disabledConfiguration) return;
    const executionTaskId = taskId.trim();
    if (!executionTaskId) {
      setStatusMessage({
        text: 'Task ID obbligatorio.',
        isError: true
      });
      return;
    }
    const requestedTargetFiles =
      normalizeManifestFiles(
        parseManifestFiles(
          targetFilesText
        )
      );

    const requestedTestFiles =
      normalizeManifestFiles(
        parseManifestFiles(
          testFilesText
        )
      );

    if (requestedTargetFiles.length === 0) {
      setStatusMessage({
        text:
          'Dichiara almeno un file target.',
        isError: true
      });

      return;
    }

    if (requestedTestFiles.length === 0) {
      setStatusMessage({
        text:
          'Dichiara almeno un file di test funzionale.',
        isError: true
      });

      return;
    }

    const requestedTargetPathSet =
      new Set(
        requestedTargetFiles.map(
          canonicalizeWorkspacePath
        )
      );

    const overlappingPaths =
      requestedTestFiles.filter(
        (filePath) =>
          requestedTargetPathSet.has(
            canonicalizeWorkspacePath(filePath)
          )
      );

    if (overlappingPaths.length > 0) {
      setStatusMessage({
        text:
          `I seguenti file sono dichiarati sia ` +
          `TARGET sia TEST: ` +
          `${overlappingPaths.join(', ')}`,
        isError: true
      });

      return;
    }
    const executionSettings = { ...settings.applied };
    approvedOverrideRef.current = null;
    setRunSettings(executionSettings);
    setExecutionMode(isBaseline ? 'BASELINE' : 'MULTI_AGENT');
    setIsReviewOpen(false);
    setReplayRunId(null);
    setSession(null);
    setObservedInspectionRunId(null);
    setSelectedIteration(1);
    setWorkspaceFiles([]);
    setWorkspaceOriginalSources({});
    setWorkspaceTestSources({});
    setHumanOverrideDrafts({});
    setSelectedFilePath('');
    setLivePhase('INSPECTION');
    setFallbackModifiedCode('');
    setIsRunning(true);
    setBaselineLiveProgress({});
    const executionStream = openEventSource(executionTaskId, isBaseline);
    setStatusMessage(null);
    setSseLogs([`[Client] Avvio task ${executionTaskId} [${taskCategory}] (${isBaseline ? 'Baseline Single-Agent' : 'Multi-Agent Loop'})...`]);
    let terminalStateApplied = false;
    try {
      await loadOriginalCode();
      setTargetFiles(
        requestedTargetFiles
      );

      setTestFiles(
        requestedTestFiles
      );



      const response = await fetch(`${API_BASE}/tasks/${encodeURIComponent(executionTaskId)}/execute`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          repoPath,
          issueSpec,
          targetFiles: requestedTargetFiles,
          testFiles: requestedTestFiles,
          category: taskCategory,
          ...runtimeRequest(executionSettings, requestedTargetFiles, requestedTestFiles),
          executionMode: isBaseline ? 'BASELINE' : 'MULTI_AGENT'
        })
      });
      const responseText = await response.text();
      const data = responseText.trim() ? JSON.parse(responseText) as unknown : undefined;
      const errorData = !response.ok &&
          typeof data === 'object' &&
            data !== null
            ? data as {
              error?: unknown;
              details?: unknown;
              result?: WorkbenchSessionState;
            }
            : null;
      const terminalResponseError = !response.ok
        ? new Error(`HTTP ${response.status} ${response.statusText}: ${String(errorData?.error ?? data ?? 'Unknown error')} ${errorData?.details ? JSON.stringify(errorData.details) : ''}`)
        : null;
      const state = response.ok ? data as WorkbenchSessionState : errorData?.result;
      if (!state?.runId) {
        throw terminalResponseError ?? new Error('La response autoritativa /execute non contiene runId');
      }
      setObservedInspectionRunId(executionStream.takeInspectionObservation(state.runId));
      applyTerminalExecutionState(state);
      terminalStateApplied = true;
      try {
        const persistedRun = await loadPersistedRun(state.runId);
        const presentation = replayPresentation(persistedRun);
        setWorkspaceOriginalSources(presentation.targetSources ?? {});
        setWorkspaceTestSources(presentation.testSources ?? {});
        setTargetFiles([...persistedRun.session.targetFiles]);
        setTestFiles([...persistedRun.session.testFiles]);
        setTargetFilesText(serializeManifestFiles(persistedRun.session.targetFiles));
        setTestFilesText(serializeManifestFiles(persistedRun.session.testFiles));
      } catch (error: unknown) {
        const message = error instanceof Error ? error.message : String(error);
        setStatusMessage({ text: `Impossibile caricare l'artifact del run: ${message}`, isError: true });
        setSseLogs((previous) => [...previous, `[Execution] ${message}`]);
      }
      if (terminalResponseError) throw terminalResponseError;
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      if (!terminalStateApplied) {
        setLivePhase(null);
        setStatusMessage({ text: `Errore durante l'esecuzione del task: ${message}`, isError: true, execution: 'request-error' });
      }
      setSseLogs((previous) => [...previous, `[Execution] ${message}`]);
    } finally {
      if (streamGenerationRef.current === executionStream.streamGeneration) {
        closeEventSource();
        setIsRunning(false);
      }
    }
  };

  const requestPairedComparison = (): void => {
    if (disabledConfiguration || hasUnfinalizedLiveRun || leaveRunConfirmation !== null) return;
    const executionTaskId = taskId.trim();
    const sourceRepository = repoPath.trim();
    if (!executionTaskId || !sourceRepository || !issueSpec.trim()) {
      setStatusMessage({
        text: 'Task ID, source repository and issue specification are required for a paired comparison.',
        isError: true
      });
      return;
    }

    const requestedTargetFiles = normalizeManifestFiles(parseManifestFiles(targetFilesText));
    const requestedTestFiles = normalizeManifestFiles(parseManifestFiles(testFilesText));
    if (requestedTargetFiles.length === 0 || requestedTestFiles.length === 0) {
      setStatusMessage({
        text: 'Declare at least one target file and one authoritative test file before starting a paired comparison.',
        isError: true
      });
      return;
    }
    const requestedTargetPaths = new Set(requestedTargetFiles.map(canonicalizeWorkspacePath));
    const overlappingPaths = requestedTestFiles.filter((filePath) =>
      requestedTargetPaths.has(canonicalizeWorkspacePath(filePath))
    );
    if (overlappingPaths.length > 0) {
      setStatusMessage({
        text: `The following files are declared as both TARGET and TEST: ${overlappingPaths.join(', ')}`,
        isError: true
      });
      return;
    }

    setStatusMessage(null);
    setPairedResult(null);
    setPairedConfirmation({
      taskId: executionTaskId,
      request: createPairedExecutionRequest(
        sourceRepository,
        issueSpec,
        requestedTargetFiles,
        requestedTestFiles,
        taskCategory,
        { ...settings.applied }
      ),
      acknowledged: false
    });
  };

  const confirmPairedComparison = async (): Promise<void> => {
    const confirmation = pairedConfirmation;
    if (
      confirmation === null ||
      !confirmation.acknowledged ||
      isRunning ||
      isPairedRunning ||
      isFinalizing ||
      replayRunId !== null ||
      hasUnfinalizedLiveRun ||
      finalizationLockRef.current
    ) return;

    setPairedConfirmation(null);
    setIsPairedRunning(true);
    setPairedResult(null);
    const endpoint = `${API_BASE}/tasks/${encodeURIComponent(confirmation.taskId)}/execute-paired`;
    try {
      const result = await requestPairedExecution(endpoint, confirmation.request);
      setPairedResult(result);
    } finally {
      setIsPairedRunning(false);
    }
  };

  const normalizeManifestFiles = (
    files: readonly string[]
  ): readonly string[] => {
    const filesByNormalizedPath =
      new Map<string, string>();

    for (const file of files) {
      const trimmedFile =
        file.trim();

      if (!trimmedFile) {
        continue;
      }

      const normalizedPath =
        canonicalizeWorkspacePath(
          trimmedFile
        );

      if (
        !filesByNormalizedPath.has(
          normalizedPath
        )
      ) {
        filesByNormalizedPath.set(
          normalizedPath,
          trimmedFile
        );
      }
    }

    return Array.from(
      filesByNormalizedPath.values()
    );
  };

  const getOriginalSource = (filePath: string, sources: Readonly<Record<string, string>>): string | undefined => {
    const canonicalFilePath = canonicalizeWorkspacePath(filePath);
    const exact = sources[canonicalFilePath];
    if (exact !== undefined) {
      return exact;
    }
    const matchingEntry = Object.entries(sources).find(([sourcePath]) => workspacePathsEqual(
      sourcePath,
      canonicalFilePath
    )
    );
    return matchingEntry?.[1];
  };

  const handleReplay = (
    run: StoredRun,
    summary: RunSummary
  ): void => {
    if (runningRef.current || finalizationLockRef.current) {
      setStatusMessage({ text: 'Wait for execution/finalization before opening a replay.', isError: true });
      return;
    }
    if (leaveRunConfirmation) return;
    if (hasUnfinalizedLiveRun) {
      setLeaveRunConfirmation((current) => current ?? { action: 'replay', run, summary });
      return;
    }
    openReplay(run, summary);
  };

  const openPairedArtifact = async (runId: string): Promise<void> => {
    if (runningRef.current || finalizationLockRef.current || isFinalizing) return;
    setPairedArtifactLoadingRunId(runId);
    try {
      const [run, historyResponse] = await Promise.all([
        loadPersistedRun(runId),
        fetch(`${API_BASE}/analytics/history`)
      ]);
      if (!historyResponse.ok) {
        throw new Error('Unable to load run history for the selected V5 artifact.');
      }
      const history = await historyResponse.json() as RunSummary[];
      const summary = history.find((item) => item.metadata.runId === runId);
      if (!summary) {
        throw new Error(`Analytics metadata is unavailable for run ${runId}.`);
      }
      handleReplay(run, summary);
    } catch (error: unknown) {
      const message = error instanceof Error ? error.message : String(error);
      setStatusMessage({ text: `Unable to open paired V5 artifact: ${message}`, isError: true });
    } finally {
      setPairedArtifactLoadingRunId(null);
    }
  };

  const openReplay = (run: StoredRun, summary: RunSummary): void => {
    streamGenerationRef.current += 1;
    closeEventSource();
    setObservedInspectionRunId(null);
    setSseLogs([]);
    approvedOverrideRef.current = null;
    setIsReviewOpen(false);
    setHumanOverrideDrafts({});

    const replayTargetFiles =
      [...run.session.targetFiles];

    const replayTestFiles =
      [...run.session.testFiles];

    const presentation = replayPresentation(run);
    const replayTestSources = presentation.testSources ?? {};
    const replayTargetSources = presentation.targetSources ?? {};
    setDisplayedRun(run);
    setDisplayedSummary(summary);

    setExecutionMode(
      run.metadata.mode
    );

    setTaskCategory(
      run.metadata.category
    );

    setReplayRunId(
      run.metadata.runId
    );

    setSession(
      run.session
    );

    setTargetFiles(
      replayTargetFiles
    );

    setTestFiles(
      replayTestFiles
    );

    setWorkspaceOriginalSources(
      replayTargetSources
    );

    setWorkspaceTestSources(
      replayTestSources
    );

    setTaskId(
      run.session.taskId
    );

    setIssueSpec(
      run.session.issueSpec
    );

    setWorkspaceFiles([]);


    setTargetFilesText(
      serializeManifestFiles(
        replayTargetFiles
      )
    );

    setTestFilesText(
      serializeManifestFiles(
        replayTestFiles
      )
    );


    const initialReplayFile =
      replayTargetFiles[0] ||
      replayTestFiles[0] ||
      Object.keys(replayTargetSources)[0] ||
      Object.keys(replayTestSources)[0] ||
      '';

    setSelectedFilePath(
      initialReplayFile
    );

    setSelectedIteration(
      Math.max(
        1,
        run.session.currentIteration
      )
    );

    if (
      replayTargetFiles.length === 0 &&
      replayTestFiles.length === 0
    ) {
      const replayFallbackContent =
        getOriginalSource(
          initialReplayFile,
          replayTargetSources
        ) ??
        getOriginalSource(
          initialReplayFile,
          replayTestSources
        ) ??
        '';

      setFallbackOriginalCode(
        replayFallbackContent
      );
      setFallbackModifiedCode(
        replayFallbackContent
      );
    }


    setLivePhase(null);


    setActiveTab('WORKSPACE');

    if (
      presentation.testSources === null &&
      replayTestFiles.length > 0
    ) {
      setStatusMessage({
        text:
          `Replay run ${run.metadata.runId.slice(0, 8)} · ` +
          `${run.metadata.timestamp}. ` +
          `Snapshot storiche dei test: Unavailable. ` +
          `I dati diagnostici restano consultabili.`,
        isError: false
      });
    } else {
      setStatusMessage({
        text:
          `Replay run ${run.metadata.runId.slice(0, 8)} · ` +
          `${run.metadata.timestamp}`,
        isError: false
      });
    }
  };



  const beginFinalization = (): boolean => {
    if (finalizationLockRef.current || isRunning) return false;
    finalizationLockRef.current = true;
    setIsFinalizing(true);
    return true;
  };
  const endFinalization = (): void => {
    finalizationLockRef.current = false;
    setIsFinalizing(false);
  };

  const callFinalization = async (overrideDiff?: string): Promise<void> => {
    const response = await fetch(`${API_BASE}/tasks/${taskId}/approve`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ repoPath, ...(overrideDiff ? { overrideDiff } : {}) })
    });
    const text = await response.text();
    const data = text.trim() ? JSON.parse(text) as { error?: string; commitHash?: string; alreadyApproved?: boolean; committed?: boolean } : {};
    if (!response.ok) throw new Error(data.error ?? `Finalizzazione non riuscita (HTTP ${response.status}).`);
    if (!data.commitHash) throw new Error("Il server non ha restituito l'hash del commit.");
    setHumanOverrideDrafts({});
    setSession((current) => current ? {
      ...current,
      finalizationStatus: 'APPROVED',
      approvalCommitHash: data.commitHash,
      isHumanAugmented: overrideDiff !== undefined ? true : current.isHumanAugmented ?? false,
      ...(overrideDiff !== undefined ? { finalPatch: overrideDiff } : {})
    } : current);
    setStatusMessage({
      text: overrideDiff !== undefined
        ? `Human Override verificato e approvato. Commit: ${data.commitHash}`
        : `Patch autonoma approvata. Commit: ${data.commitHash}`,
      isError: false
    });
  };

  const handleApproveAction = async (): Promise<void> => {
    if (hasPendingHumanOverride) {
      await handleHumanOverride();
      return;
    }
    await handleApprove();
  };

  const handleApprove = async (): Promise<void> => {
    if (!beginFinalization()) return;
    try { await callFinalization(); }
    catch (error: unknown) { setStatusMessage({ text: `Errore approvazione: ${error instanceof Error ? error.message : String(error)}`, isError: true }); }
    finally { endFinalization(); }
  };

  const handleReject = async (): Promise<void> => {
    if (!beginFinalization()) return;
    try {
      const response = await fetch(`${API_BASE}/tasks/${taskId}/reject`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ repoPath })
      });
      const data = await response.json() as { error?: string; message?: string };
      if (!response.ok) throw new Error(data.error ?? `Rollback non riuscito (HTTP ${response.status}).`);
      setHumanOverrideDrafts({});
      setSession((current) => current ? { ...current, finalizationStatus: 'REJECTED' } : current);
      setStatusMessage({ text: data.message ?? 'Sessione scartata e repository ripristinato.', isError: false });
    } catch (error: unknown) {
      setStatusMessage({ text: `Errore durante il rollback: ${error instanceof Error ? error.message : String(error)}`, isError: true });
    } finally { endFinalization(); }
  };

  const handleHumanOverride = async (): Promise<void> => {
    if (!hasPendingHumanOverride) {
      setStatusMessage({ text: 'Nessuna modifica Human Override da finalizzare.', isError: true });
      return;
    }
    if (!beginFinalization()) {
      return;
    }
    try {
      const overrideDiffs =
        workspaceFiles.flatMap(
          (file) => {
            if (
              file.role !== 'TARGET' ||
              (file.status === 'UNCHANGED' && humanOverrideDrafts[file.path] === undefined)
            ) {
              return [];
            }

            const finalContent =
              humanOverrideDrafts[file.path] ??
              file.modifiedContent;

            const diff =
              createFullReplacementDiff(
                file.path,
                file.originalContent,
                finalContent,
                file.status === 'UNCHANGED' ? 'MODIFIED' : file.status
              );

            return diff === null
              ? []
              : [diff];
          }
        );

      if (overrideDiffs.length === 0) {
        throw new Error('Nessuna modifica Human Override da finalizzare.');
      }
      const overrideDiff = overrideDiffs.join('');
      const submittedPaths = parseFileDiffs(overrideDiff).map((file) => file.file);
      overrideSubmissionRef.current = {
        taskId,
        runId: session?.runId,
        patch: overrideDiff,
        files: workspaceFiles.filter((file) => file.role === 'TARGET' &&
          submittedPaths.some((path) => workspacePathsEqual(path, file.path))),
        drafts: { ...humanOverrideDrafts },
        editedPaths: [...pendingFiles]
      };
      setIsReviewOpen(true);
      setStatusMessage(null);
      await callFinalization(overrideDiff);
      approvedOverrideRef.current = overrideSubmissionRef.current;
      setHumanOverrideDrafts({});
    } catch (error: unknown) {
      setStatusMessage({ text: `Errore Human Override: ${error instanceof Error ? error.message : String(error)}`, isError: true });
    } finally {
      overrideSubmissionRef.current = null;
      endFinalization();
    }
  };

  const selectedWorkspaceFile = workspaceFiles.find((file) => workspacePathsEqual(
    file.path,
    selectedFilePath
  )
  );
  const selectedDraft = selectedWorkspaceFile ? humanOverrideDrafts[selectedWorkspaceFile.path] : undefined;
  const isSelectedFileEdited = selectedWorkspaceFile !== undefined && selectedDraft !== undefined;
  const hasReviewDraft = Object.keys(humanOverrideDrafts).length > 0;
  const showHumanReviewEdit = showHumanReview && hasReviewDraft;
  const reviewMetrics = useMemo(() => showHumanReview && selectedWorkspaceFile
    ? reviewSourceMetrics(selectedWorkspaceFile.originalContent, selectedDraft ?? selectedWorkspaceFile.modifiedContent)
    : null, [showHumanReview, selectedWorkspaceFile, selectedDraft]);
  const reviewOverrideMetrics = useMemo(() => showHumanReviewEdit && selectedWorkspaceFile && selectedDraft !== undefined
    ? reviewSourceMetrics(selectedWorkspaceFile.modifiedContent, selectedDraft)
    : null, [showHumanReviewEdit, selectedWorkspaceFile, selectedDraft]);
  const reviewChanges = showHumanReviewEdit ? reviewOverrideMetrics : reviewMetrics;
  const submittedFile = overrideSubmission?.files.find((file) => workspacePathsEqual(file.path, selectedFilePath)) ??
    overrideSubmission?.files[0];
  const submittedDraft = submittedFile ? overrideSubmission?.drafts[submittedFile.path] ?? submittedFile.modifiedContent : undefined;
  const submittedMetrics = useMemo(() => showOverrideProgress && submittedFile && submittedDraft !== undefined
    ? reviewSourceMetrics(submittedFile.modifiedContent, submittedDraft)
    : null, [showOverrideProgress, submittedFile, submittedDraft]);
  const approvedFile = approvedOverride?.files.find((file) => workspacePathsEqual(file.path, selectedFilePath)) ??
    approvedOverride?.files[0];
  const approvedSource = approvedFile ? approvedOverride?.drafts[approvedFile.path] ?? approvedFile.modifiedContent : undefined;
  const approvedChangedLines = useMemo(() => approvedOverride?.files.reduce<number | null>((total, file) => {
    const metrics = reviewSourceMetrics(file.modifiedContent, approvedOverride.drafts[file.path] ?? file.modifiedContent);
    return total === null || metrics.changedLines === null ? null : total + metrics.changedLines;
  }, 0) ?? null, [approvedOverride]);
  const openHumanReview = (): void => {
    if (!canReviewPatch) return;
    if (selectedWorkspaceFile?.role !== 'TARGET') {
      const firstTarget = workspaceFiles.find((file) => file.role === 'TARGET');
      if (firstTarget) setSelectedFilePath(firstTarget.path);
    }
    setIsReviewOpen(true);
  };
  const startReviewDraft = (): void => {
    if (!showHumanReview || editReadOnlyReason !== null || selectedWorkspaceFile?.role !== 'TARGET') return;
    setHumanOverrideDrafts((current) => ({ ...current, [selectedWorkspaceFile.path]: selectedWorkspaceFile.modifiedContent }));
  };

  const handleSelectIteration = (iteration: number): void => {
    if (iteration === selectedIteration) {
      return;
    }
    setHumanOverrideDrafts({});
    setSelectedIteration(iteration);
  };

  const openSettings = (): void => {
    if (!settings.draft) dispatchSettings({ type: 'OPEN', locked: disabledConfiguration });
    setSettingsOpen(true);
  };
  const inlineSettings = settings.draft ?? settings.applied;
  const changeInlineSettings = (value: RuntimeSettings): void => {
    if (!settings.draft) dispatchSettings({ type: 'OPEN', locked: disabledConfiguration });
    dispatchSettings({ type: 'CHANGE', value, locked: disabledConfiguration });
    setPairedResult(null);
    setSettingsOpen(false);
  };
  const isTerminalConfiguration = isBaselineTerminal || isMultiAgentTerminal;
  const configuredSession = isTerminalConfiguration ? session : null;
  const configuredIssueSpec = configuredSession?.issueSpec ?? issueSpec;
  const environmentSettings = isTerminalConfiguration ? runSettings : settings.applied;
  const replayRepository = replayRunId && displayedRun ? storedRunRepository(displayedRun)?.trim() : undefined;
  const repositoryField = <div className="repository-field">
    {isWorkbenchT0 && <svg className="t0-repository-icon" width={19} height={19} viewBox="0 0 16 16" aria-hidden="true">
      <path d="M8 0C3.58 0 0 3.58 0 8c0 3.54 2.29 6.53 5.47 7.59.4.07.55-.17.55-.38 0-.19-.01-.82-.01-1.49-2.01.37-2.53-.49-2.69-.94-.09-.23-.48-.94-.82-1.13-.28-.15-.68-.52-.01-.53.63-.01 1.08.58 1.23.82.72 1.21 1.87.87 2.33.66.07-.52.28-.87.51-1.07-1.78-.2-3.64-.89-3.64-3.95 0-.87.31-1.59.82-2.15-.08-.2-.36-1.02.08-2.12 0 0 .67-.21 2.2.82a7.65 7.65 0 0 1 2-.27c.68 0 1.36.09 2 .27 1.53-1.04 2.2-.82 2.2-.82.44 1.1.16 1.92.08 2.12.51.56.82 1.27.82 2.15 0 3.07-1.87 3.75-3.65 3.95.29.25.54.73.54 1.48 0 1.07-.01 1.93-.01 2.2 0 .21.15.46.55.38A8.013 8.013 0 0 0 16 8c0-4.42-3.58-8-8-8z" />
    </svg>}
    <TextSetting id="repo-path" label="Repository" value={replayRunId ? replayRepository || '\u2014' : repoPath} disabled={disabledConfiguration}
      onChange={(value) => { setRepoPath(value); resetExecutionState(); }} />
  </div>;
  const taskIdField = <TextSetting id="task-id" label="Task ID" value={configuredSession?.taskId ?? taskId} disabled={disabledConfiguration}
    onChange={(value) => { setTaskId(value); resetExecutionState(); }} />;
  const taskMetadata = <div className="task-metadata" style={gridFourStyle}>
    {isWorkbenchT0 ? <div>{taskIdField}<small>Unique identifier for the task</small></div> : taskIdField}
    <div>{isWorkbenchT0 ? <><span className="t0-field-label" id="task-category-label">Task Category</span>
      <div className="t0-category-options" role="group" aria-labelledby="task-category-label">
        {(['REPAIR', 'CREATE'] as const).map((category) => <label key={category}>
          <input type="radio" name="task-category" value={category} checked={taskCategory === category}
            disabled={disabledConfiguration} onChange={() => { setTaskCategory(category); resetExecutionState(); }} />
          <span>{category}</span></label>)}
      </div><small className="t0-category-help"><span>Fix and maintain existing code</span><span>Implement new functionality</span></small>
    </> : <><label style={fieldLabelStyle}>Category</label>
      <select aria-label="Category" value={configuredSession?.category ?? taskCategory} disabled={disabledConfiguration}
        onChange={(event) => { setTaskCategory(event.target.value as ExperimentCategory); resetExecutionState(); }}
        style={fieldControlStyle}><option value="REPAIR">REPAIR</option><option value="CREATE">CREATE</option></select></>}</div>
  </div>;
  const issueTextarea = <textarea id="issue-spec" value={configuredIssueSpec} disabled={disabledConfiguration} rows={6}
    aria-describedby="issue-spec-count"
    onChange={(event) => { setIssueSpec(event.target.value); resetExecutionState(); }}
    onScroll={isWorkbenchT0 ? (event) => {
      const gutter = event.currentTarget.previousElementSibling;
      if (gutter instanceof HTMLElement) gutter.scrollTop = event.currentTarget.scrollTop;
    } : undefined} style={fieldControlStyle} />;
  const taskPrompt = <div className="task-prompt">
    <label htmlFor="issue-spec">{isWorkbenchT0 ? <>Task instructions<Info size={11} aria-hidden="true" /></>
      : isCreateMode ? 'Creation instructions' : 'Repair instructions'}</label>
    {isWorkbenchT0 && <p className="t0-prompt-help">Describe the task, expected behavior, constraints and any additional guidance.</p>}
    {isWorkbenchT0 ? <div className="t0-prompt-editor">
      <pre className="t0-line-numbers" aria-hidden="true">{issueSpec.split(/\r\n|\r|\n/).map((_, index) => index + 1).join('\n')}</pre>
      {issueTextarea}<p id="issue-spec-count">{issueSpec.length} characters</p>
    </div> : issueTextarea}
    {!isWorkbenchT0 && <p id="issue-spec-count">{configuredIssueSpec.length === 0 ? 0 : configuredIssueSpec.split(/\r\n|\r|\n/).length} lines · {configuredIssueSpec.length} characters</p>}
  </div>;
  const taskFiles = <section className="task-files" aria-label="Files">
    {isWorkbenchT0 ? <div className="t0-card-heading"><span className="t0-step-number">2</span><File size={24} aria-hidden="true" />
      <div><h3>Files and tests</h3><p>Specify the target files to modify (or create) and the authoritative tests.</p></div></div>
      : <><h3>Files</h3><p>One path per line</p></>}
    <div className="task-file-fields" style={gridFourStyle}>
      <ManifestSetting id="target-files" label="Target files" value={configuredSession ? serializeManifestFiles(configuredSession.targetFiles) : targetFilesText} disabled={disabledConfiguration}
        individualRows={isWorkbenchT0} onChange={(value) => {
          resetExecutionState();
          setTargetFilesText(value);
          setTargetFiles(parseManifestFiles(value));
        }} />
      <ManifestSetting id="test-files" label="Authoritative tests" value={configuredSession ? serializeManifestFiles(configuredSession.testFiles) : testFilesText} disabled={disabledConfiguration}
        individualRows={isWorkbenchT0} onChange={(value) => {
          resetExecutionState();
          setTestFilesText(value);
          setTestFiles(parseManifestFiles(value));
        }} />
    </div>
  </section>;
  const environment = isWorkbenchT0 ? <section className="t0-environment">
    <div className="t0-card-heading"><span className="t0-step-number">3</span><Settings size={23} aria-hidden="true" />
      <div><h3>Environment</h3><p>Select the execution environment and model settings.</p></div></div>
    <label htmlFor="t0-runtime">Runtime / Stack</label>
    <div className="t0-inline-select">{settings.applied.runtimeProfile === 'JAVA_JUNIT'
      ? <span aria-hidden="true"><Coffee width={20} height={18} /></span>
      : <span className={settings.applied.runtimeProfile === 'PYTHON_PYTEST' ? 't0-python-icon' : 't0-typescript-icon'} aria-hidden="true" />}
      <select id="t0-runtime" value={settings.applied.runtimeProfile} disabled={disabledConfiguration}
        onChange={(event) => {
          const runtimeProfile = event.target.value;
          if (isRuntimeProfile(runtimeProfile)) {
            dispatchSettings({ type: 'SELECT_RUNTIME', runtimeProfile, locked: disabledConfiguration });
          }
        }}>
        {SELECTABLE_RUNTIME_PROFILES.map((id) => <option key={id} value={id}>{RUNTIME_PROFILES[id].label}</option>)}
      </select><ChevronDown size={12} aria-hidden="true" />
    </div>
    <label htmlFor="t0-model">Model</label><div className="t0-inline-select">
      {inlineSettings.modelIdentifier === 'qwen2.5-coder:7b' && <span className="t0-model-icon" aria-hidden="true" />}
      {inlineSettings.modelIdentifier === 'codellama:7b' && <span className="t0-codellama-icon" aria-hidden="true" />}
      <select id="t0-model" value={inlineSettings.modelIdentifier} disabled={disabledConfiguration}
        aria-describedby="t0-settings-help" onChange={(event) => changeInlineSettings({ ...inlineSettings, modelIdentifier: event.target.value })}>
        <ModelPresetOptions currentModel={inlineSettings.modelIdentifier} />
      </select><ChevronDown size={12} aria-hidden="true" />
    </div>
    <div className="t0-settings-action"><button type="button" disabled={disabledConfiguration} onClick={openSettings}>
      <SlidersHorizontal size={15} />Change settings</button><small>Endpoint, seed, temperature,<br />top-p, timeouts...</small></div>
    <span className="t0-sr-only" id="t0-settings-help">Draft model selection. Apply in Settings commits changes; Cancel discards them.</span>
  </section> : <div className="environment-summary"><div><span className="environment-label">Environment</span>
    <p aria-label={isTerminalConfiguration ? 'Recorded run configuration' : 'Next run configuration'}
      title={environmentSettings ? `${environmentSettings.runtimeProfile} · ${environmentSettings.modelIdentifier}` : 'Not observed'}>
      <span>{environmentSettings ? RUNTIME_PROFILES[environmentSettings.runtimeProfile].label : 'Not observed'}</span>
      <span>{MODEL_PRESETS.find((model) => model.identifier === environmentSettings?.modelIdentifier)?.label ?? environmentSettings?.modelIdentifier ?? 'Not observed'}</span></p></div>
    <button disabled={disabledConfiguration} onClick={openSettings}>Change settings</button></div>;
  const baselineButton = <button type="button" onClick={() => handleExecute(true)}
    disabled={disabledConfiguration} style={{
      background: 'var(--surface)', color: 'var(--text)', border: '1px solid var(--border)',
      padding: '8px 16px', borderRadius: '8px', cursor: isRunning || isFinalizing ? 'not-allowed' : 'pointer', fontWeight: 600
    }}>{isWorkbenchT0 && <Play size={13} aria-hidden="true" />}Run Baseline</button>;
  const multiAgentButton = <button type="button" onClick={() => handleExecute(false)}
    disabled={disabledConfiguration} style={{
      background: 'var(--accent)', color: '#fff', border: 'none', padding: '8px 18px',
      borderRadius: '8px', cursor: isRunning || isFinalizing ? 'not-allowed' : 'pointer', fontWeight: 600
    }}>{isWorkbenchT0 && <Users size={17} aria-hidden="true" />}{isRunning ? 'Esecuzione FSM in corso...' : 'Run Multi-Agent'}</button>;
  const pairedActionDisabled = disabledConfiguration || hasUnfinalizedLiveRun ||
    leaveRunConfirmation !== null;
  const pairedButton = <button type="button" className="paired-run-button"
    onClick={requestPairedComparison} disabled={pairedActionDisabled}>
    {isPairedRunning ? 'Paired comparison running…' : 'Run Paired Comparison'}
  </button>;
  const taskActions = <div className="task-actions" style={{ display: 'flex', gap: 10 }}>
    {isWorkbenchT0 ? <><div className="t0-ready"><Play size={20} aria-hidden="true" /><div><strong>Ready to run</strong>
      <small>Choose a strategy to start the experiment.</small></div></div>
      <div className="t0-run-action">{baselineButton}<small>Single-agent repair/create</small></div>
      <div className="t0-run-action">{multiAgentButton}<small>Multi-agent repair/create pipeline</small></div>
      <div className="t0-run-action paired-run-action">{pairedButton}<small>Sequential paired comparison on isolated copies</small></div></>
      : <>{baselineButton}{multiAgentButton}<div className="paired-run-action">
        {pairedButton}<small>Sequential comparison on authorized disposable copies</small></div></>}
  </div>;
  const pairedResultPanel = pairedResult !== null || isPairedRunning
    ? <div className="paired-panel-slot"><PairedExecutionPanel result={pairedResult} running={isPairedRunning}
      loadingRunId={pairedArtifactLoadingRunId}
      onOpenRun={(runId) => { void openPairedArtifact(runId); }} />
    </div>
    : null;

  const taskConfiguration = <details className="surface task-configuration" open={!session && !isRunning}>
    <summary>{isWorkbenchT0 ? <><span className="t0-step-number">1</span><div><strong>Task configuration</strong>
      <p>Define the repository, task and instructions.</p></div></> : 'Task configuration'}</summary>
    <div className="task-heading" style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 12 }}>
      {!isWorkbenchT0 && <div><h2>Define the task</h2>
        <p>Set the repair objective and the files that constrain the experiment.</p></div>}
      {isWorkbenchT0 && <Database size={16} aria-hidden="true" />}
      <select aria-label="Python benchmark preset" disabled={disabledConfiguration} onChange={(event) => handleApplyPreset(event.target.value)} value={benchmarkSelection} style={fieldControlStyle}>
        <option value="" disabled>{isWorkbenchT0 ? 'Load benchmark' : 'Carica Benchmark predefinito...'}</option>
        {BENCHMARK_PRESETS.map((preset) => <option key={preset.id} value={preset.id}>{preset.label}</option>)}
      </select>
      {isWorkbenchT0 && <small>Load a task from a predefined benchmark</small>}
    </div>
    {isWorkbenchT0 ? <><div className="t0-task-card"><div className="t0-task-context">{repositoryField}{taskMetadata}</div>
      {taskPrompt}{isCreateMode && <p>{CREATE_HELP}</p>}</div>
      <div className="t0-support-cards">{taskFiles}{environment}</div></>
      : <>{repositoryField}{taskMetadata}{taskPrompt}{taskFiles}{isCreateMode && <p>{CREATE_HELP}</p>}{environment}</>}
    {!replayRunId && session && runSettings && <details><summary>Fixed configuration of this run</summary><p aria-label="Live run configuration">This run (fixed): {runSettings.runtimeProfile} · {runSettings.modelIdentifier} · seed {runSettings.seed} · temperature {runSettings.temperature} · top-p {runSettings.topP} · inference timeout {runSettings.inferenceTimeoutMs} ms</p></details>}
    {taskActions}
  </details>;
  const executionConfiguration = <section className="advanced-section advanced-configuration">
    <header className="advanced-section-heading"><h3>CONFIGURATION</h3>
      <span className="advanced-badge"><Lock size={12} aria-hidden="true" />Read-only</span>
    </header>
    <div className="advanced-configuration-body">
    <dl className="advanced-task-config">
      <dt>Instructions</dt><dd><pre>{session?.issueSpec ?? issueSpec}</pre></dd>
      <dt>Target files</dt><dd>{(session?.targetFiles ?? targetFiles).join(', ') || '\u2014'}</dd>
      <dt>Authoritative tests</dt><dd>{(session?.testFiles ?? testFiles).join(', ') || '\u2014'}</dd>
    </dl>
    <dl className="advanced-runtime-config">
      <dt>Runtime</dt><dd>{runSettings?.runtimeProfile ?? '\u2014'}</dd>
      <dt>Model</dt><dd>{runSettings?.modelIdentifier ?? '\u2014'}</dd>
      <dt>Endpoint</dt><dd>{runSettings?.apiBaseUrl ?? '\u2014'}</dd>
      <dt>Seed</dt><dd>{runSettings?.seed ?? '\u2014'}</dd>
      <dt>Temperature</dt><dd>{runSettings?.temperature ?? '\u2014'}</dd>
      <dt>Top-p</dt><dd>{runSettings?.topP ?? '\u2014'}</dd>
      <dt>Inference timeout (ms)</dt><dd>{runSettings?.inferenceTimeoutMs ?? '\u2014'}</dd>
    </dl>
    </div>
  </section>;
  const patchSection = <details className="surface" open={(isBaselineTerminal || isMultiAgentTerminal) && currentIterData?.isApplicable === true}><summary>{isBaselineRunning ? 'View full patch (read-only during execution)' : (isBaselineTerminal || isMultiAgentTerminal) && currentIterData?.isApplicable !== true ? 'Workspace' : 'Patch'}</summary>
    {archiveSourcesUnavailable ? <p>Historical source snapshot: Unavailable. No patch is reconstructed; diagnostics remain available.</p> : <PatchWorkspace
      targetFile={primaryTargetFile}
      files={workspaceFiles}
      selectedFilePath={selectedFilePath}
      fallbackOriginalCode={fallbackOriginalCode}
      fallbackModifiedCode={fallbackModifiedCode}
      selectedDraft={selectedDraft}
      dirtyFilePaths={dirtyFilePaths}
      findings={currentIterData?.verification?.sastFindings ?? []}
      readOnly={!!replayRunId || isRunning || isFinalizing || finalizationStatus !== 'NOT_FINALIZED'}
      compact={isBaselineTerminal || isMultiAgentTerminal}
      readOnlyReason={editReadOnlyReason}
      isSelectedFileEdited={isSelectedFileEdited}
      onSelectFile={(filePath) => {
        const file = workspaceFiles.find((item) => workspacePathsEqual(item.path, filePath));
        if (!file) return;
        setSelectedFilePath(file.path);
      }}
      onOverrideChange={handleOverrideChange}
    />}
  </details>;
  const statusBanner = statusMessage && <div style={{ padding: '10px 16px', borderRadius: 4, background: statusMessage.isError ? '#5a1d1d' : '#1e4620', color: statusMessage.isError ? '#f48771' : '#4ec9b0', display: 'flex', justifyContent: 'space-between' }}>
    <span>{statusMessage.text}</span>
    <button type="button" onClick={() => setStatusMessage(null)} style={{ background: 'transparent', border: 'none', color: '#fff' }}>✕</button>
  </div>;
  const humanActions = <>{canReviewPatch && <div className="human-review-entry">
    <button type="button" className="primary-button" onClick={openHumanReview}>Review patch</button>
  </div>}<ActionToolbar
    canApprove={canApprove} canReject={canReject} finalizationStatus={finalizationStatus}
    hasPendingHumanOverride={hasPendingHumanOverride} isHumanAugmented={isHumanAugmented}
    isFinalizing={isFinalizing} onApprove={handleApproveAction} onReject={handleReject}
    baselineTerminal={isBaselineTerminal || isMultiAgentTerminal} /></>;
  const humanReviewRunSummary = session && <section className="human-review-card"><h2><FileText size={22} aria-hidden="true" />Run summary</h2>
    <dl>{repoPath && <><dt>Repository</dt><dd>{repoPath}</dd></>}
      <dt>Task ID</dt><dd>{session.taskId}</dd><dt>Category</dt><dd>{session.category}</dd>
      <dt>Strategy</dt><dd>{executionMode === 'BASELINE' ? 'Baseline' : 'Multi-Agent'}</dd>
      {runSettings && <><dt>Model</dt><dd>{MODEL_PRESETS.find((model) => model.identifier === runSettings.modelIdentifier)?.label ?? runSettings.modelIdentifier}</dd>
        <dt>Runtime</dt><dd>{RUNTIME_PROFILES[runSettings.runtimeProfile].label}</dd></>}
      <dt>Iteration</dt><dd>{currentIterData?.iteration} / {session.maxIterations}</dd>
      <dt>Autonomous outcome</dt><dd>{autonomousStatus}</dd></dl>
  </section>;
  const humanReview = showHumanReviewScreen && session && <div
    className={`human-review-content${showApprovedOverride ? ' human-review-finalized' : showHumanReviewEdit ? ' human-review-edit' : showOverrideProgress ? ' human-review-progress' : ''}`}
    aria-busy={showOverrideProgress || isReviewFinalizing || undefined}>
    <header className="human-review-heading">
      <div><div className="human-review-title"><FileText size={28} aria-hidden="true" />
        <h1>Human Review <span aria-hidden="true">&middot;</span> {showApprovedOverride ? 'Finalized' : showOverrideProgress ? 'Verifying Override' : showHumanReviewEdit ? 'Edit Patch' : 'Patch Finalization'}</h1><span className="human-review-live">LIVE SESSION</span></div>
        <p><span>Task {session.taskId}</span><span>{session.category}</span><span title={repoPath}>{repoPath}</span>
          <span>{executionMode === 'BASELINE' ? 'Baseline' : 'Multi-Agent'}</span>
          <span>Iteration {currentIterData?.iteration} / {session.maxIterations}</span></p>
      </div>
      <div className="human-review-outcomes">
        <section><h2>Autonomous outcome</h2><strong data-outcome={autonomousStatus}>{autonomousStatus}</strong>
          <p>Recorded autonomous result.</p></section>
        <section><h2>Human state</h2><strong>{showOverrideProgress ? 'VERIFYING' : hasReviewDraft ? 'EDITING' : finalizationStatus}</strong>
          <p>{showApprovedOverride ? 'The Human Override is approved. This run is finalized and read-only.'
            : showOverrideProgress ? 'Verification and approval are in progress in one combined request.'
            : hasReviewDraft ? 'An override draft exists. The candidate is unchanged.' : 'Review the autonomous candidate or create an editable draft.'}</p></section>
      </div>
    </header>
    <ol className="human-review-steps" aria-label="Human Review steps">
      {showApprovedOverride ? ['Review patch', 'Edit (optional)', 'Verify override', 'Finalize'].map((label) =>
        <li key={label} data-completed="true" aria-label={`${label} (completed)`}><span><Check size={14} aria-hidden="true" /></span>{label}</li>) : <>
      <li aria-current={hasReviewDraft ? undefined : 'step'} data-completed={showHumanReviewEdit || showOverrideProgress || undefined}
        aria-label={showHumanReviewEdit || showOverrideProgress ? 'Review patch (completed)' : undefined}><span>{showHumanReviewEdit || showOverrideProgress ? <Check size={14} aria-hidden="true" /> : '1'}</span>Review patch</li>
      <li aria-current={!showOverrideProgress && hasReviewDraft ? 'step' : undefined} data-completed={showOverrideProgress || undefined}
        aria-label={showOverrideProgress ? 'Edit (completed)' : undefined}><span>{showOverrideProgress ? <Check size={14} aria-hidden="true" /> : '2'}</span>Edit (optional)</li>
      <li aria-current={showOverrideProgress ? 'step' : undefined} aria-disabled={showOverrideProgress ? undefined : true}><span>3</span>Verify override {!showOverrideProgress && <small>Unavailable</small>}</li>
      <li aria-disabled="true"><span>4</span>Finalize <small>Unavailable</small></li>
      </>}
    </ol>
    {showApprovedOverride && approvedOverride ? <div className="human-review-layout">
      <div className="human-review-main">
        <section className="human-review-card human-review-approved-banner" role="status">
          <Check size={30} aria-hidden="true" /><div><h2>Human Override approved successfully</h2>
            <p>Combined verification and approval completed. Commit: <code>{session.approvalCommitHash}</code></p></div>
        </section>
        <div className="human-review-progress-panels">
          <section className="human-review-card"><h2><FileText size={22} aria-hidden="true" />Verification results (override)</h2>
            <p>No per-oracle override results are recorded in the current session. Build / Syntax, Semgrep SAST and Functional Tests details and durations are unavailable.</p>
          </section>
          <section className="human-review-card"><h2><Shield size={22} aria-hidden="true" />Verification summary</h2>
            <p>The existing combined verification and approval request completed successfully.</p>
            <p>No individual oracle counts, results or verification timing are available for this override.</p>
          </section>
        </div>
        {approvedFile && approvedSource !== undefined ? <PatchWorkspace targetFile={approvedFile.path} files={approvedOverride.files}
          selectedFilePath={approvedFile.path} fallbackOriginalCode="" fallbackModifiedCode="" selectedDraft={approvedSource}
          dirtyFilePaths={new Set<string>()} findings={[]} readOnly reviewFinalized humanReview reviewEditing
          readOnlyReason="This run is finalized. The approved Human Override is read-only." isSelectedFileEdited={false}
          onSelectFile={setSelectedFilePath} onOverrideChange={handleOverrideChange} />
          : <section className="human-review-card"><h2>Approved final patch</h2>
            <p>Source comparison unavailable. Showing the approved unified patch.</p>
            <pre className="human-review-submitted-patch">{session.finalPatch}</pre></section>}
        <section className="human-review-card human-review-hints">
          <h2><Info size={22} aria-hidden="true" />Important</h2>
          <ul><li>The Human Override is the stored final patch.</li>
            <li>The autonomous outcome is preserved, but the autonomous candidate is not selected as the final patch.</li>
            <li>The run is finalized and read-only. No further approval or rejection is available.</li></ul>
        </section>
      </div>
      <aside className="human-review-context">
        {humanReviewRunSummary}
        <section className="human-review-card"><h2><Code2 size={22} aria-hidden="true" />Override information</h2>
          <dl><dt>Edited files</dt><dd>{approvedOverride.editedPaths.join(', ')}</dd>
            {approvedChangedLines !== null && <><dt>Changed lines</dt><dd>{approvedChangedLines}</dd></>}
            {approvedFile && <><dt>Selected file</dt><dd>{approvedFile.path}</dd></>}
            <dt>Commit</dt><dd>{session.approvalCommitHash}</dd></dl>
        </section>
        <section className="human-review-card"><h2><User size={22} aria-hidden="true" />Human finalization</h2>
          <dl><dt>Current state</dt><dd>{finalizationStatus}</dd><dt>Final patch source</dt><dd>HUMAN_OVERRIDE</dd></dl>
        </section>
        <ActionToolbar canApprove={false} canReject={false} finalizationStatus={finalizationStatus}
          hasPendingHumanOverride={false} isHumanAugmented={isHumanAugmented} isFinalizing={isFinalizing}
          onApprove={handleApprove} onReject={handleReject} review onBack={handleBackToWorkbench} />
      </aside>
    </div> : showOverrideProgress && overrideSubmission ? <div className="human-review-layout">
      <div className="human-review-main">
        <section className="human-review-card human-review-verification-pipeline">
          <h2><Shield size={24} aria-hidden="true" />Verification pipeline (override)</h2>
          <p className="human-review-request-pending" role="status">Combined verification and approval request in progress.</p>
          <ol>{['Applicability', 'Build / Syntax', 'Semgrep SAST', 'Functional Tests'].map((label) =>
            <li key={label}><i aria-hidden="true" /><strong>{label}</strong><small>Not observed</small></li>)}</ol>
          <p>Per-stage progress is not exposed by the current finalization request.</p>
          <div className="human-review-progress-legend" aria-label="Verification status legend">
            {['Completed', 'Current', 'Not observed', 'Failed'].map((label) => <span key={label} data-state={label}><i aria-hidden="true" />{label}</span>)}
          </div>
        </section>
        <div className="human-review-progress-panels">
          <section className="human-review-card"><h2><FileText size={22} aria-hidden="true" />Verification results (override)</h2>
            <p>Override oracle results are not exposed while this combined request is pending. Previous autonomous results are shown separately.</p>
          </section>
          <section className="human-review-card"><h2><SquareTerminal size={22} aria-hidden="true" />Live logs (verification)</h2>
            <p>Live finalization logs are not exposed by the current request. Autonomous execution logs are not override verification logs.</p>
          </section>
        </div>
        {submittedFile && submittedDraft !== undefined ? <PatchWorkspace targetFile={submittedFile.path} files={overrideSubmission.files}
          selectedFilePath={submittedFile.path} fallbackOriginalCode="" fallbackModifiedCode="" selectedDraft={submittedDraft}
          dirtyFilePaths={new Set(overrideSubmission.editedPaths)} findings={[]} readOnly
          readOnlyReason="Verification and approval in progress. Submitted sources are read-only."
          isSelectedFileEdited={overrideSubmission.editedPaths.some((path) => workspacePathsEqual(path, submittedFile.path))}
          humanReview reviewEditing reviewVerifying onSelectFile={setSelectedFilePath} onOverrideChange={handleOverrideChange} />
          : <section className="human-review-card"><h2>Patch being verified</h2>
            <p>Submitted unified patch; source preview unavailable.</p><pre className="human-review-submitted-patch">{overrideSubmission.patch}</pre></section>}
      </div>
      <aside className="human-review-context">
        {humanReviewRunSummary}
        <section className="human-review-card"><h2><Code2 size={22} aria-hidden="true" />Override information</h2>
          <dl><dt>Edited files</dt><dd>{overrideSubmission.editedPaths.join(', ')}</dd>
            <dt>Submitted files</dt><dd>{overrideSubmission.files.length}</dd>
            {submittedFile && <><dt>Selected file</dt><dd>{submittedFile.path}</dd></>}
            {submittedMetrics?.changedLines != null && <><dt>Changes (selected file)</dt>
              <dd>{submittedMetrics.changedLines} (+{submittedMetrics.insertions} / -{submittedMetrics.deletions})</dd></>}
            <dt>Patch size</dt><dd>{new TextEncoder().encode(overrideSubmission.patch).length} bytes</dd>
            <dt>Request</dt><dd>In progress</dd></dl>
        </section>
        {(currentIterData?.verification?.oracleResults.length ?? 0) > 0 && <details className="human-review-card human-review-previous-results">
          <summary>Previous verification results</summary><p>Autonomous candidate, iteration {currentIterData?.iteration}. Not results for this override.</p>
          <div className="human-review-results-scroll"><table><thead><tr><th>Oracle</th><th>Status</th><th>Details</th><th>Duration</th></tr></thead>
            <tbody>{currentIterData?.verification.oracleResults.map((result) => <tr key={result.oracle}>
              <td>{{ APPLICABILITY: 'Applicability', BUILD_SYNTAX: 'Build / Syntax', SEMGREP: 'Semgrep SAST', FUNCTIONAL_TEST: 'Functional Tests' }[result.oracle]}</td>
              <td>{result.status}</td><td>{result.summary}</td>
              <td>{['PASS', 'FAIL', 'EXECUTION_ERROR'].includes(result.status) && Number.isFinite(result.durationMs) && result.durationMs >= 0 ? `${result.durationMs.toFixed(1)} ms` : '\u2014'}</td>
            </tr>)}</tbody></table></div>
        </details>}
      </aside>
    </div> : <div className="human-review-layout">
      <div className="human-review-main">
      <PatchWorkspace targetFile={primaryTargetFile} files={workspaceFiles} selectedFilePath={selectedFilePath}
        fallbackOriginalCode={fallbackOriginalCode} fallbackModifiedCode={fallbackModifiedCode}
        selectedDraft={selectedDraft} dirtyFilePaths={dirtyFilePaths} findings={currentIterData?.verification?.sastFindings ?? []}
        readOnly={isReviewFinalizing} readOnlyReason={editReadOnlyReason} isSelectedFileEdited={isSelectedFileEdited} humanReview reviewEditing={showHumanReviewEdit}
        onSelectFile={(path) => { if (!isReviewFinalizing) setSelectedFilePath(path); }}
        onOverrideChange={handleOverrideChange} onStartOverride={startReviewDraft}
        onResetOverride={() => { if (selectedWorkspaceFile) handleOverrideChange(selectedWorkspaceFile.path, selectedWorkspaceFile.modifiedContent); }} />
      {showHumanReviewEdit && <section className="human-review-card human-review-hints">
        <h2><Info size={22} aria-hidden="true" />Patch validation hints</h2>
        <p>Keep changes minimal and consistent with the task requirements.</p>
        <ul><li>Only target files are editable. Authoritative test files remain protected.</li>
          <li>The autonomous candidate is preserved; edits update only the Human Override draft.</li>
          <li>Reset to candidate discards the selected file's draft.</li>
          <li>Verify and approve override uses the existing combined workflow. Separate verification and finalization are unavailable.</li></ul>
      </section>}
      </div>
      <aside className="human-review-context">
        <section className="human-review-card"><h2><Shield size={22} aria-hidden="true" />Verification (latest override)</h2>
          <p>Separate override verification is unavailable in the current workflow.</p>
          <button type="button" disabled aria-describedby="human-review-verification-help">Verify override &mdash; unavailable</button>
          <ul>{['Build / Syntax', 'Semgrep SAST', 'Functional Tests'].map((label) =>
            <li key={label}><span>{label}</span><span>Unavailable</span></li>)}</ul>
          <p id="human-review-verification-help">The existing override action verifies and approves together. No override verification results are available here.</p>
        </section>
        <section className="human-review-card"><h2><FileText size={22} aria-hidden="true" />Patch information</h2>
          <dl><dt>File</dt><dd title={selectedWorkspaceFile?.path}>{selectedWorkspaceFile?.path}</dd>
            {selectedWorkspaceFile && <><dt>Status</dt><dd>{showHumanReviewEdit && selectedDraft !== undefined && selectedWorkspaceFile.status !== 'NEW'
              ? selectedDraft === selectedWorkspaceFile.originalContent ? 'UNCHANGED' : 'MODIFIED'
              : selectedWorkspaceFile.status}</dd></>}
            {reviewMetrics && <><dt>Original lines</dt><dd>{reviewMetrics.originalLines}</dd></>}
            {reviewChanges?.changedLines != null && <><dt>{showHumanReviewEdit ? 'Your changes' : 'Changed lines'}</dt>
              <dd>{reviewChanges.changedLines} (+{reviewChanges.insertions} / -{reviewChanges.deletions})</dd></>}
            <dt>Iteration</dt><dd>{currentIterData?.iteration} / {session.maxIterations}</dd>
            {currentIterData && <><dt>{showHumanReviewEdit ? 'Applicable (candidate)' : 'Applicable'}</dt><dd>{currentIterData.isApplicable ? 'Yes' : 'No'}</dd></>}</dl>
        </section>
        {showHumanReviewEdit ? <section className="human-review-card human-review-diff-statistics">
          <h2><BarChart2 size={22} aria-hidden="true" />Diff statistics (your override)</h2>
          {reviewOverrideMetrics?.changedLines != null ? <dl>
            <dt>Insertions</dt><dd className="human-review-insertions">{reviewOverrideMetrics.insertions}</dd>
            <dt>Deletions</dt><dd className="human-review-deletions">{reviewOverrideMetrics.deletions}</dd>
            <dt title="Changes grouped with three lines of context.">Modified hunks</dt><dd>{reviewOverrideMetrics.modifiedHunks}</dd>
            <dt>Total changed lines</dt><dd>{reviewOverrideMetrics.changedLines}</dd>
          </dl> : <p>{selectedDraft === undefined ? 'No draft exists for the selected file.' : 'Detailed counts are unavailable for this source size.'}</p>}
        </section> : <section className="human-review-card"><h2><User size={22} aria-hidden="true" />Human Override status</h2>
          <dl><dt>Current state</dt><dd>{hasReviewDraft ? 'EDITING' : 'NOT_FINALIZED'}</dd>
            <dt>Modified</dt><dd>{hasPendingHumanOverride ? 'Yes' : 'No'}</dd>
            {selectedDraft !== undefined && reviewMetrics?.changedLines != null && <><dt>Changes (current file)</dt><dd>{reviewMetrics.changedLines} lines</dd></>}
          </dl>
          <p>{hasReviewDraft ? 'Draft editing is available. To use the existing combined override approval action, return to the run summary.' : 'No Human Override draft has been created.'}</p>
          <button type="button" disabled={isReviewFinalizing} onClick={() => setIsReviewOpen(false)}>Return to run summary</button>
        </section>}
      </aside>
    </div>}
    {!showApprovedOverride && <ActionToolbar canApprove={canApproveAutonomous} canReject={canReject} finalizationStatus={finalizationStatus}
      hasPendingHumanOverride={hasPendingHumanOverride} isHumanAugmented={isHumanAugmented} isFinalizing={isFinalizing}
      onApprove={handleApprove} onReject={handleReject} review onBack={handleBackToWorkbench}
      overrideInProgress={showOverrideProgress}
      canApproveOverride={canApproveHumanOverride}
      {...(showHumanReviewEdit ? { onApproveOverride: handleHumanOverride } : {})} />}
  </div>;
  const executionDetails = <details className="surface"><summary>View execution details</summary>
    <SessionHeader taskId={taskId} autonomousStatus={autonomousStatus} finalizationStatus={finalizationStatus}
      isHumanAugmented={replayRunId ? displayedSummary?.analytics?.humanAugmented ?? null : isHumanAugmented}
      targetFiles={session?.targetFiles ?? targetFiles} livePhase={livePhase} iterationsCount={session?.iterations.length ?? 0}
      selectedIteration={selectedIteration} onSelectIteration={handleSelectIteration} />
    {displayedRun && <StoredRunDetails run={displayedRun} summary={displayedSummary} />}
    {!isBaselineTerminal && !isMultiAgentRun && !isInfrastructureTerminal && <PipelineEventStream logs={sseLogs} isRunning={isRunning} />}
  </details>;
  const verificationDiagnostics = <DiagnosticsInspector
    semgrepStatus={currentIterData?.verification?.oracleResults.find((result) => result.oracle === 'SEMGREP')?.status ?? null}
    findings={currentIterData?.verification?.sastFindings ?? []} testReport={currentIterData?.verification?.testReport}
    testPassRatePct={selectedIteration === session?.iterations.length ? displayedSummary?.metrics.testPassRatePct : undefined} />;
  const artifactCandidate = displayedRun?.schemaVersion === 5
    ? [...displayedRun.candidates].sort((left, right) => right.candidateOrdinal - left.candidateOrdinal)[0] : undefined;
  const multiAgentArtifactCandidate = isMultiAgentTerminal && !currentIterData && session?.iterations.length === 0 &&
    displayedRun?.schemaVersion === 5 && displayedRun.metadata.runId === session.runId && displayedRun.candidates.length === 1
    ? displayedRun.candidates[0] : undefined;
  const advancedStoredRun = !isRunning && displayedRun?.metadata.runId === session?.runId ? displayedRun : null;
  const candidateObserved = (isBaselineTerminal || isMultiAgentTerminal) && hasSelectedAutonomousCandidate(
    currentIterData, session?.runId, advancedStoredRun?.schemaVersion === 5 ? advancedStoredRun : undefined
  );
  const advancedCandidates = advancedStoredRun?.schemaVersion === 5 ? advancedStoredRun.candidates : [];
  const iterationsAndCandidates = ((session?.iterations.length ?? 0) > 0 || advancedCandidates.length > 0) &&
    <section className="advanced-section advanced-iterations">
      <header className="advanced-section-heading"><h3>Iterations &amp; candidates</h3>
        <span className="advanced-badge">{session?.iterations.length ?? 0} observed iterations</span>
      </header>
      <div className="advanced-iterations-body">
      {(session?.iterations.length ?? 0) > 0 && <div className="advanced-iteration-list" aria-label="Recorded iterations">
        {session?.iterations.map((record, index) => <button key={record.iteration} type="button"
          disabled={isRunning || isFinalizing} aria-pressed={selectedIteration === index + 1}
          onClick={() => handleSelectIteration(index + 1)}><span>{record.iteration}</span>Iteration {record.iteration}</button>)}
      </div>}
      <div className="advanced-candidate-content">
      {currentIterData && <section>
        <h3>Iteration {currentIterData.iteration}</h3>
        <p>Applicable: {String(currentIterData.isApplicable)}</p>
        <details className="advanced-patch-disclosure"><summary>Selected candidate patch (read-only)</summary>
          <pre>{currentIterData.patchDiff || '\u2014'}</pre>
        </details>
      </section>}
      {advancedCandidates.length > 0 && <h3>Recorded candidates</h3>}
      {advancedCandidates.map((candidate) => <details className="advanced-patch-disclosure" key={candidate.candidateOrdinal}>
        <summary>Candidate {candidate.candidateOrdinal}: {candidate.applicability.status}</summary>
        <pre>{candidate.patch.rawPatch || '\u2014'}</pre>
      </details>)}
      </div>
      </div>
    </section>;
  const advancedExecutionDetails = <>{executionConfiguration}{iterationsAndCandidates}
      {advancedStoredRun && <details className="advanced-artifact"><summary>Recorded artifact details (read-only)</summary>
        <StoredRunDetails run={advancedStoredRun} summary={displayedSummary} />
      </details>}
    {!isRunning && <p className="advanced-recorded-time">Recorded timestamp: {advancedStoredRun?.metadata.timestamp ?? displayedSummary?.metadata.timestamp ?? '\u2014'}</p>}
  </>;

  const infrastructureContext = {
    taskId, repoPath,
    strategy: executionMode === 'BASELINE' ? 'Baseline (Single-Agent)'
      : executionMode === 'MULTI_AGENT' ? 'Multi-Agent (Self-Refinement)' : null,
    runtime: runSettings ? RUNTIME_PROFILES[runSettings.runtimeProfile].runLabel : undefined
  };

  return (
    <div className={`workbench${showHumanReviewScreen ? ` baseline-terminal human-review terminal-${baselineTerminalOutcome?.toLowerCase()}` : isWorkbenchT0 ? ' workbench-t0' : isBaselineRunning ? ' baseline-running' : isBaselineTerminal && baselineTerminalOutcome ? ` baseline-terminal terminal-${baselineTerminalOutcome.toLowerCase()}` : isMultiAgentRun ? ` multi-agent-run ma-${isRunning ? 'running' : baselineTerminalOutcome?.toLowerCase()}` : isInfrastructureTerminal ? ' baseline-terminal infra-terminal' : ''}`}>
      {settingsOpen && settings.draft && <SettingsModal value={settings.draft} error={settings.error} locked={disabledConfiguration}
        onChange={(value) => {
          dispatchSettings({ type: 'CHANGE', value, locked: disabledConfiguration });
          setPairedResult(null);
        }}
        onApply={() => dispatchSettings({ type: 'APPLY', locked: disabledConfiguration })}
        onCancel={() => { dispatchSettings({ type: 'CANCEL' }); setSettingsOpen(false); }} />}
      {pairedConfirmation && <PairedExecutionConfirmation
        taskId={pairedConfirmation.taskId}
        request={pairedConfirmation.request}
        acknowledged={pairedConfirmation.acknowledged}
        running={isPairedRunning}
        onAcknowledgedChange={(acknowledged) => setPairedConfirmation((current) =>
          current === null ? null : { ...current, acknowledged })}
        onCancel={() => setPairedConfirmation(null)}
        onConfirm={() => { void confirmPairedComparison(); }}
      />}
      {leaveRunConfirmation && (
        <div
          className="settings-backdrop"
          role="presentation"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) {
              setLeaveRunConfirmation(null);
            }
          }}
        >
          <section
            className="leave-run-dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="leave-run-title"
            onKeyDown={(event) => {
              if (event.key === 'Escape') setLeaveRunConfirmation(null);
              if (event.key === 'Tab' && leaveRunConfirmation.action === 'replay') {
                const buttons = event.currentTarget.querySelectorAll<HTMLButtonElement>('button:not(:disabled)');
                const first = buttons[0];
                const last = buttons[buttons.length - 1];
                if (event.shiftKey ? event.target === first : event.target === last) {
                  event.preventDefault();
                  (event.shiftKey ? last : first)?.focus();
                }
              }
            }}
          >
            <h2 id="leave-run-title">Leave this run?</h2>

            <p>
              This run has not been finalized. You can return to it later from Recent Runs.
              {leaveRunConfirmation.action === 'replay' && ' Opening the replay will discard any unsaved Human Override drafts.'}
            </p>

            <div className="leave-run-dialog-actions">
              <button
                type="button"
                autoFocus
                onClick={() => setLeaveRunConfirmation(null)}
              >
                Cancel
              </button>

              <button
                type="button"
                className="primary-button"
                disabled={leaveRunConfirmation.action === 'replay' && (isRunning || isFinalizing)}
                onClick={() => {
                  if (leaveRunConfirmation.action === 'workbench') {
                    returnToWorkbench();
                  } else if (!runningRef.current && !finalizationLockRef.current) {
                    setLeaveRunConfirmation(null);
                    openReplay(leaveRunConfirmation.run, leaveRunConfirmation.summary);
                  }
                }}
              >
                {leaveRunConfirmation.action === 'replay' ? 'Open Replay' : 'Back to Workbench'}
              </button>
            </div>
          </section>
        </div>
      )}

      <nav aria-label="Navigazione principale" className="app-navigation">
        <span className="app-brand">{isStyledWorkbench && <span className="t0-brand-mark" aria-hidden="true" />}Repair<span>Research</span>{isStyledWorkbench && <small>LLM-based Software Evolution</small>}</span>
        <button onClick={() => setActiveTab('WORKSPACE')} aria-pressed={activeTab === 'WORKSPACE'} style={tabButtonStyle(activeTab === 'WORKSPACE')}><Code2 size={15} /> Workbench</button>
        <button disabled={isReviewFinalizing} onClick={() => { setAnalyticsInitialSection('Overview'); setActiveTab('ANALYTICS'); }} aria-pressed={activeTab === 'ANALYTICS'} style={tabButtonStyle(activeTab === 'ANALYTICS')}>
          {isStyledWorkbench ? <BarChart2 size={15} strokeWidth={3} /> : <BarChart3 size={15} />} Research Analytics</button>
        {activeTab !== 'ANALYTICS' && <div className="global-actions"><button disabled={isReviewFinalizing} onClick={() => { setAnalyticsInitialSection('Runs'); setActiveTab('ANALYTICS'); }}>{isStyledWorkbench && <Clock3 size={17} aria-hidden="true" />}Recent Runs</button>
          <button aria-label="Settings" disabled={disabledConfiguration} onClick={openSettings}
            style={tabButtonStyle(false)}><Settings size={15} /> Settings</button>
        </div>}
      </nav>
      {isStyledWorkbench && <aside className="t0-sidebar-art" aria-hidden="true">
        <div className="t0-sidebar-shapes"><span /><span /><span /></div>
        <div className="t0-sidebar-motto">REPAIR<br />CREATE<br />EVALUATE<br />COMPARE<br />IMPROVE</div>
        <footer>Repair Research.<br /><span>v1.0.0 (Thesis)</span></footer>
      </aside>}
      <main className="app-main">
        {activeTab === 'WORKSPACE' && !isRunning &&
          (isBaselineTerminal || isMultiAgentTerminal || autonomousStatus === 'INFRASTRUCTURE_ERROR' || replayRunId) && (
          <div className="button-row">
            <button type="button" disabled={isFinalizing} onClick={showHumanReviewEdit ? () => setIsReviewOpen(false) : handleBackToWorkbench}>
              {'\u2190'} {showHumanReviewEdit ? 'Back to Run' : 'Back to Workbench'}
            </button>
          </div>
        )}
        {activeTab === 'ANALYTICS' ? <AnalyticsView initialSection={analyticsInitialSection} onReplay={handleReplay} replayLocked={isRunning || isFinalizing || leaveRunConfirmation !== null} /> : showHumanReviewScreen ? <>{(!showApprovedOverride || statusMessage?.isError) && statusBanner}{humanReview}</> : isBaselineRunning ? <>
          {statusBanner}
          <BaselineRunningView taskId={taskId} repoPath={repoPath} category={taskCategory}
            targetFiles={targetFiles} testFiles={testFiles} settings={runSettings} livePhase={livePhase}
            liveProgress={session ? undefined : baselineLiveProgress}
            oracleResults={currentIterData?.verification?.oracleResults} telemetry={session?.cumulativeTelemetry}
            candidatePatch={currentIterData?.patchDiff} patchSection={patchSection}
            advancedDetails={advancedExecutionDetails} logs={sseLogs} />
        </> : isBaselineTerminal && session && baselineTerminalOutcome ? <>
          {(statusMessage?.execution !== 'result' || session.status !== baselineTerminalOutcome) && statusBanner}
          <BaselineTerminalView outcome={baselineTerminalOutcome} session={session} repoPath={repoPath}
            inspectionObserved={observedInspectionRunId !== null && observedInspectionRunId === session.runId}
            candidateObserved={candidateObserved}
            settings={runSettings} summary={displayedSummary} record={currentIterData} artifactCandidate={artifactCandidate}
            workspaceAvailable={workspaceFiles.length > 0} patchSection={patchSection} humanActions={humanActions} logs={sseLogs}
            advancedDetails={advancedExecutionDetails} />
        </> : isMultiAgentRun && multiAgentRunState ? <>
          {(isRunning || statusMessage?.execution !== 'result' || session?.status !== multiAgentRunState) && statusBanner}
          <MultiAgentRunView state={multiAgentRunState} session={session}
            inspectionObserved={!isRunning && observedInspectionRunId !== null && observedInspectionRunId === session?.runId}
            candidateObserved={candidateObserved}
            taskId={session?.taskId ?? taskId} repoPath={repoPath} category={session?.category ?? taskCategory}
            targetFiles={session?.targetFiles ?? targetFiles} testFiles={session?.testFiles ?? testFiles}
            settings={runSettings} livePhase={livePhase} record={currentIterData}
            summary={!isRunning && displayedSummary?.metadata.runId === session?.runId ? displayedSummary : undefined}
            artifactCandidate={multiAgentArtifactCandidate} workspaceAvailable={workspaceFiles.length > 0}
            patchSection={patchSection} humanActions={humanActions} logs={sseLogs}
            advancedDetails={advancedExecutionDetails} />
        </> : isInfrastructureTerminal && session ? <>
          {statusMessage?.execution !== 'result' && statusBanner}
          <InfrastructureErrorSummary {...infrastructureContext} session={session} />
          <div className="terminal-content infra-evidence">
            <section className="terminal-card"><h2>Verification</h2>{verificationDiagnostics}</section>
            {patchSection}
            {sseLogs.length > 0 && <PipelineEventStream logs={sseLogs} isRunning={false} baselineTerminal />}
            {executionDetails}
            {taskConfiguration}
          </div>
          <aside className="terminal-overview infra-overview" aria-label="Infrastructure error run overview">
            <TelemetryHUD telemetry={displayedSummary ? session.cumulativeTelemetry : currentIterData?.telemetry ?? session.cumulativeTelemetry}
              overallTelemetry={session.cumulativeTelemetry} summary={displayedSummary}
              currentIteration={session.currentIteration} maxIterations={session.maxIterations} />
            <section className="terminal-card"><h2>Human finalization</h2>
              <div className="terminal-human-status" data-finalization={finalizationStatus}>
                <strong>{finalizationStatus === 'APPROVED' ? 'Approved' : finalizationStatus === 'REJECTED' ? 'Rejected' : 'Not finalized'}</strong>
              </div>
              <p>Finalization does not establish repository safety or recovery.</p>
              {humanActions}
            </section>
          </aside>
        </> : <>
          <header className="page-heading">
            {isWorkbenchT0 ? <>
              <div className="t0-hero-copy"><span className="eyebrow">EXPERIMENTAL WORKBENCH</span><h1>Repair Research</h1>
                <p>Evaluate the trade-off between single-agent and multi-agent strategies on REPAIR and CREATE tasks.</p></div>
              <div className="t0-task-diagram" aria-label="Repair and Create tasks, Baseline and Multi-Agent strategies">
                <div className="t0-task-kinds"><div><strong>REPAIR</strong><small>Fix and maintain existing code</small></div>
                  <ArrowRight size={18} aria-hidden="true" /><span>TASK</span><ArrowRight size={18} aria-hidden="true" />
                  <div><strong>CREATE</strong><small>Implement new functionality</small></div></div>
                <div className="t0-strategy-labels"><span><User size={21} aria-hidden="true" /><span>Baseline<small>Single-Agent</small></span></span>
                  <span><Users size={22} aria-hidden="true" /><span>Multi-Agent<small>Self-Refinement</small></span></span></div>
              </div>
              <div className="t0-hero-motto">DIFFERENT TASKS.<br />DIFFERENT STRATEGIES.<br />MEASURABLE<br />TRADE-OFFS.</div>
            </> : <><span className="eyebrow">EXPERIMENTAL REPAIR</span><h1>Workbench</h1>
              <p>Configure a task, compare repair strategies, and inspect the evidence.</p></>}
          </header>
          <div className="button-row view-marker"><strong>{replayRunId ? 'REPLAY — READ ONLY' : 'LIVE SESSION'}</strong>
          </div>
          {isWorkbenchT0 && statusMessage?.execution === 'request-error'
            ? <InfrastructureErrorSummary {...infrastructureContext} session={null}
                requestMessage={statusMessage.text} onDismiss={() => setStatusMessage(null)}>
                {sseLogs.length > 0 && <PipelineEventStream logs={sseLogs} isRunning={false} baselineTerminal />}
              </InfrastructureErrorSummary>
            : statusBanner}

          {isRunning && <PipelineStatusPanel
            livePhase={livePhase}
            autonomousStatus={autonomousStatus}
            finalizationStatus={finalizationStatus}
            isRunning={isRunning}
            replayRunId={replayRunId}
            executionMode={executionMode}
            currentIteration={session?.currentIteration ?? 0}
            maxIterations={session?.maxIterations ?? 0}
            selectedIteration={selectedIteration}
            hasIterations={(session?.iterations.length ?? 0) > 0}
            oracleResults={currentIterData?.verification?.oracleResults} />}

          {taskConfiguration}
          {isWorkbenchT0 && <aside className="t0-overview" aria-label="Workbench overview">
            <section className="t0-info-card t0-task-summary"><h2><FileText size={19} aria-hidden="true" />Task summary</h2>
              <dl><dt>Repository</dt><dd className="t0-summary-repository" title={repoPath}>{repoPath || 'Not specified'}</dd>
                <dt>Task ID</dt><dd>{taskId || 'Not specified'}</dd>
                <dt>Category</dt><dd><span className="t0-summary-pill">{taskCategory}</span></dd>
                <dt>Language</dt><dd>{RUNTIME_PROFILES[settings.applied.runtimeProfile].language}</dd>
                <dt>Target files</dt><dd>{targetFiles.length}</dd><dt>Authoritative tests</dt><dd>{testFiles.length}</dd></dl>
            </section>
            <section className="t0-info-card"><h2><FlaskConical size={19} aria-hidden="true" />Experimental setup</h2>
              <p>Strategy (treatment)</p><div className="t0-strategy-options">
                <span><User size={23} aria-hidden="true" /><span>Baseline<small>Single-Agent</small></span></span>
                <span><Users size={23} aria-hidden="true" /><span>Multi-Agent<small>Self-Refinement</small></span></span>
              </div>
            </section>
            <section className="t0-info-card"><h2><Shield size={19} aria-hidden="true" />Evaluation pipeline (oracles)</h2>
              <div className="t0-oracle-preview">{[
                { label: 'Applicability', icon: FileText, help: 'Can the patch be applied?' },
                { label: 'Build / Syntax', icon: SquareTerminal, help: 'Compile successfully?' },
                { label: 'Semgrep SAST', icon: Shield, help: 'Security issues?' },
                { label: 'Test Harness', icon: Check, help: 'Pass functional tests?' }
              ].map(({ label, icon: Icon, help }, index) => <div key={label}>
                {label === 'Build / Syntax' ? <svg className="t0-build-syntax-icon" width="17" height="17" viewBox="0 0 24 24" aria-hidden="true">
                  <rect x="3" y="3" width="18" height="18" rx="2" fill="currentColor" />
                  <path d="m7 7 2 2-2 2m4 2h4" fill="none" stroke="#fff" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
                </svg> : <Icon size={17} aria-hidden="true" />}<strong>{label}</strong><small>{help}</small>
                {index < 3 && <ArrowRight className="t0-oracle-arrow" size={14} aria-hidden="true" />}</div>)}</div>
            </section>
            <section className="t0-info-card t0-metrics"><h2><BarChart2 size={19} strokeWidth={3} aria-hidden="true" />Metrics <small>(collected per run)</small></h2>
              <ul><li><Timer size={14} /><span>Autonomous outcome<small>(success / failure)</small></span></li>
                <li><Timer size={14} /><span>Token usage</span></li><li><Timer size={14} /><span>Inference duration</span></li>
                <li><Clock3 size={14} /><span>Oracle duration<small>(build, semgrep, tests)</small></span></li>
                <li><Settings size={14} /><span>Semantic iterations</span></li><li><Settings size={14} /><span>Technical attempts</span></li></ul>
            </section>
          </aside>}
          {pairedResultPanel}

          {(session || isRunning) && <>
            <section className="outcome-banner"><div><span className="eyebrow">AUTONOMOUS OUTCOME</span>
              <h2>{autonomousStatus ?? 'Execution in progress'}</h2><p>{executionMode ?? 'Unavailable'} · Recorded history: {session?.iterations.length ?? 0}</p></div>
              <span className="outcome-badge" data-outcome={autonomousStatus}>Human finalization: {finalizationStatus}</span></section>
            {session && <TelemetryHUD telemetry={displayedSummary ? session.cumulativeTelemetry : currentIterData?.telemetry ?? session.cumulativeTelemetry}
              overallTelemetry={session.cumulativeTelemetry} summary={displayedSummary}
              currentIteration={session.currentIteration} maxIterations={session.maxIterations} />}
            <section className="surface"><h2>Verification</h2>
              {verificationDiagnostics}
            </section>
            {patchSection}
            {executionDetails}
            <section className="surface human-finalization"><h2>Human Finalization</h2>
              {humanActions}</section>
          </>}
        </>}
      </main>
    </div>
  );
};

function tabButtonStyle(active: boolean): React.CSSProperties {
  return {
    display: 'inline-flex', alignItems: 'center', gap: 7, padding: '7px 11px',
    border: '1px solid transparent', borderRadius: 8,
    color: active ? 'var(--accent)' : 'var(--muted)', background: active ? 'var(--accent-soft)' : 'transparent', cursor: 'pointer'
  };
}
