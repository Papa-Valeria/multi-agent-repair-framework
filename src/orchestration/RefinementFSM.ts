import { randomUUID } from 'node:crypto';
import {
  CoderAgent,
  CoderModelInvocationError,
  CoderOutputExtractionError
} from '../agents/CoderAgent.js';
import { ReviewerAgent } from '../agents/ReviewerAgent.js';
import {
  GitManager,
  type PatchApplyMode,
  type PatchScope
} from '../git/GitManager.js';
import { parseFileDiffs, validatePatchStructure } from '../git/UnifiedDiff.js';
import { hasUnconfirmedCleanup, rollbackNotAttempted } from '../git/RepositoryQuarantine.js';
import { TelemetryTracker } from '../telemetry/TelemetryTracker.js';
import type {
  CumulativeRemediation,
  ExecutionErrorCategory,
  ExecutionFailure,
  ExecutionPhase,
  IterationRecord,
  OracleName,
  OracleResult,
  ReviewerFeedbackPayload,
  RollbackResult,
  TargetRemediation,
  VerificationVerdict,
  WorkbenchSessionState,
  WorkbenchStreamEvent
} from '../types/domain.js';
import { BuildSyntaxOracle } from '../verification/BuildSyntaxOracle.js';
import {
  decideOracleResults,
  DEFAULT_ORACLE_PROFILE,
  type OracleDecision
} from '../verification/OracleDecision.js';
import { SemgrepEngine } from '../verification/SemgrepEngine.js';
import { TestHarness } from '../verification/TestHarness.js';
import {
  assertBuildSyntaxResultInvariants,
  assertFunctionalTestResultInvariants,
  assertSemgrepResultInvariants,
  assertVerificationVerdictInvariants,
  assertWorkbenchSessionInvariants,
  VerificationInvariantError,
  assertApplicabilityResultInvariants
} from '../verification/VerificationInvariants.js';
import { ContextBuilder, type InitialContextParams } from './ContextBuilder.js';
import {
  describeTerminalState,
  resolveTerminalState,
  type TerminalStateResolution
} from './TerminalStatePolicy.js';
import type { ExperimentLimits } from '../types/analytics.js';
import type {
  CandidateV5,
  CoderInvocationV5,
  OracleDecisionV5,
  OracleObservationV5,
  PatchProvenanceV5,
  PatchNormalizationKindV1,
  ReplicationIdentityV5,
  ReviewerInvocationV5,
  SemanticIterationV5,
  TechnicalAttemptV5,
  TechnicalGateObservationV5
} from '../types/experimentV5.js';
import type { V5RuntimeRecords } from '../types/experimentV5Runtime.js';
import type {
  PatchStructureValidation
} from '../git/UnifiedDiff.js';

export type SSEPublisher = (event: WorkbenchStreamEvent) => void;

interface AppliedPatchEvaluation {
  readonly oracleResults: readonly OracleResult[];
  readonly buildSyntax: OracleResult<'BUILD_SYNTAX'>;
  readonly semgrep: OracleResult<'SEMGREP'>;
  readonly functionalTest: OracleResult<'FUNCTIONAL_TEST'>;
}

interface ApplicablePatchGeneration {
  readonly rawPatch: string;
  readonly rawPatchHash: string;
  readonly structuralViolations: PatchProvenanceV5['structuralViolations'];
  readonly normalizedPatch: string | null;
  readonly normalizedPatchHash: string | null;
  readonly patchDiff: string;
  readonly patchHash: string;
  readonly applicability: OracleResult<'APPLICABILITY'>;
  readonly technicalAttempts: number;
  readonly provenanceIndex: number;
  readonly coderInvocationId: string;
  readonly technicalAttempt: number;
  readonly semanticIterationTarget: number;
}

interface CoderInvocationStart {
  readonly invocationId: string;
  readonly semanticIterationTarget: number;
  readonly attempt: number;
  readonly technicalAttempt: number;
  readonly usageStartIndex: number;
}

interface RuntimeCandidateRecord {
  readonly candidateOrdinal: number;
  readonly semanticIterationTarget: number;
  readonly coderInvocationId: string;
  readonly technicalAttempt: number;
  readonly applicability: CandidateV5['applicability'];
  readonly provenanceIndex: number;
}

class TechnicalGateHashError extends Error {
  constructor(readonly originalError: unknown) {
    super(
      originalError instanceof Error
        ? originalError.message
        : String(originalError)
    );
    this.name = 'TechnicalGateHashError';
  }
}

class TechnicalGateOracleError extends Error {
  constructor(readonly originalError: unknown) {
    super(originalError instanceof Error ? originalError.message : String(originalError));
    this.name = 'TechnicalGateOracleError';
  }
}

class TechnicalGateNormalizationError extends Error {
  constructor(readonly originalError: unknown) {
    super(originalError instanceof Error ? originalError.message : String(originalError));
    this.name = 'TechnicalGateNormalizationError';
  }
}

class CoderPatchGenerationError extends Error {
  constructor(
    message: string,
    readonly category: | 'DIFF_EXTRACTION_FAILURE' | 'MODEL_GENERATION_FAILURE'
  ) {
    super(message);
    this.name = 'CoderPatchGenerationError';
  }
}

function createBlockedFunctionalTestResult(
  blockedBy: OracleName,
  blockedReason: string,
  summary: string
): OracleResult<'FUNCTIONAL_TEST'> {
  return {
    oracle: 'FUNCTIONAL_TEST',
    status: 'BLOCKED',
    required: true,
    durationMs: 0,
    summary,
    blockedBy,
    blockedReason,
    evidence: {
      report: {
        oracleStatus: 'BLOCKED',
        command: null,
        args: [],
        cwd: null,
        timeoutMs: null,
        envAllowList: [],
        oracleFilesExecuted: [],
        implicitDiscoveryUsed: false,
        expectedExitPolicy: null,
        exitCode: null,
        suitePassed: false,
        timedOut: false,
        oracleFailed: false,
        totalTests: 0,
        passedTests: 0,
        failedTests: 0,
        skippedTests: 0,
        xfailedTests: 0,
        xpassedTests: 0,
        errorTests: 0,
        passRate: 0,
        durationMs: 0,
        failureDetails: [],
        stdout: '',
        stderr: '',
        rawStdout: '',
        rawStderr: '',
        stdoutTruncated: false,
        stderrTruncated: false,
        executionDurationMs: 0
      }
    }
  };
}

export class RefinementFSM {
  private initialHead: string | undefined;
  private unconfirmedCleanup = false;
  private rollbackResult: RollbackResult | undefined;
  private patchProvenances: PatchProvenanceV5[] = [];
  private readonly coderInvocations: CoderInvocationV5[] = [];
  private readonly technicalAttempts: TechnicalAttemptV5[] = [];
  private readonly technicalGateObservations: TechnicalGateObservationV5[] = [];
  private readonly gateFailureProvenance = new Map<number, number>();
  private readonly runtimeCandidates: RuntimeCandidateRecord[] = [];
  private readonly semanticIterations: SemanticIterationV5[] = [];
  private readonly reviewerInvocations: ReviewerInvocationV5[] = [];
  private readonly materializationBlockers: string[] = [];
  private readonly coderAttemptByTarget = new Map<number, number>();
  private readonly assignedReplicationIdentity:
    ReplicationIdentityV5 | undefined;


  constructor(
    private readonly taskId: string,
    private readonly gitManager: GitManager,
    private readonly semgrep: SemgrepEngine,
    private readonly testHarness: TestHarness,
    private readonly buildSyntaxOracle: BuildSyntaxOracle,
    private readonly coder: CoderAgent,
    private readonly reviewer: ReviewerAgent,
    private readonly contextBuilder: ContextBuilder,
    private readonly telemetryTracker: TelemetryTracker,
    private readonly limits: ExperimentLimits,
    private readonly ssePublisher?: SSEPublisher,
    replicationIdentity?: ReplicationIdentityV5
  ) {
    this.assignedReplicationIdentity =
      replicationIdentity === undefined
        ? undefined
        : Object.freeze({ ...replicationIdentity });
  }

  public getPatchProvenances(): readonly PatchProvenanceV5[] {
    return Object.freeze([...this.patchProvenances]);
  }

  public getReplicationIdentity():
    ReplicationIdentityV5 | undefined {
    return this.assignedReplicationIdentity;
  }

  public getV5RuntimeRecords(): V5RuntimeRecords {
    return {
      observationVersion: 1,
      technicalGateObservations: Object.freeze([...this.technicalGateObservations]),
      coderInvocations: Object.freeze([...this.coderInvocations]),
      technicalAttempts: Object.freeze(this.technicalAttempts.map((attempt) => {
        const index = this.gateFailureProvenance.get(attempt.technicalAttempt);
        return index === undefined ? attempt : {
          ...attempt,
          patch: this.patchProvenances[index]!
        };
      })),
      candidates: Object.freeze(this.runtimeCandidates.map((candidate) => {
        const patch = this.patchProvenances[candidate.provenanceIndex];
        if (patch === undefined) {
          throw new Error(
            `Patch provenance ${candidate.provenanceIndex} non disponibile.`
          );
        }
        return {
          candidateOrdinal: candidate.candidateOrdinal,
          semanticIterationTarget: candidate.semanticIterationTarget,
          coderInvocationId: candidate.coderInvocationId,
          applicability: candidate.applicability,
          patch
        };
      })),
      semanticIterations: Object.freeze([...this.semanticIterations]),
      reviewerInvocations: Object.freeze([...this.reviewerInvocations]),
      materializationBlockers: Object.freeze([...this.materializationBlockers])
    };
  }

  private beginCoderInvocation(
    semanticIterationTarget: number,
    technicalAttempt: number
  ): CoderInvocationStart {
    const attempt =
      (this.coderAttemptByTarget.get(semanticIterationTarget) ?? 0) + 1;
    this.coderAttemptByTarget.set(semanticIterationTarget, attempt);
    return {
      invocationId: randomUUID(),
      semanticIterationTarget,
      attempt,
      technicalAttempt,
      usageStartIndex: this.telemetryTracker.getInvocationCount('CODER')
    };
  }

  private recordCoderInvocation(
    start: CoderInvocationStart,
    outcome: CoderInvocationV5['outcome'],
    error?: ExecutionFailure
  ): void {
    const usage = this.telemetryTracker.getInvocationUsage(
      'CODER',
      start.usageStartIndex
    );
    const invocation: CoderInvocationV5 = {
      invocationId: start.invocationId,
      semanticIterationTarget: start.semanticIterationTarget,
      attempt: start.attempt,
      invocationObserved:
        this.telemetryTracker.getInvocationCount('CODER') >
        start.usageStartIndex,
      outcome,
      usage,
      ...(error !== undefined ? { error } : {})
    };
    if (
      outcome === 'CANDIDATE_EXTRACTED' &&
      !invocation.invocationObserved
    ) {
      this.addMaterializationBlocker(
        'Coder returned an extracted candidate without an observed model invocation.'
      );
    }
    this.coderInvocations.push(invocation);

    if (outcome === 'MODEL_FAILURE' || outcome === 'EXTRACTION_FAILURE') {
      if (start.technicalAttempt !== this.technicalAttempts.length + 1) {
        this.addMaterializationBlocker(
          'Coder technical attempts are not contiguous in runtime order.'
        );
      }
      this.technicalAttempts.push({
        technicalAttempt: start.technicalAttempt,
        semanticIterationTarget: start.semanticIterationTarget,
        coderInvocationId: start.invocationId,
        outcome,
        candidateOrdinal: null,
        ...(error !== undefined ? { error } : {})
      });
    }
  }

  private recordRejectedCandidate(
    start: CoderInvocationStart,
    candidate: ApplicablePatchGeneration
  ): void {
    const candidateOrdinal = this.runtimeCandidates.length + 1;
    const reason = candidate.applicability.summary;
    const failure = this.toFailure(
      'PATCH_VALIDATION',
      'PATCH_NOT_APPLICABLE',
      reason,
      true,
      start.semanticIterationTarget,
      'APPLICABILITY'
    );
    this.runtimeCandidates.push({
      candidateOrdinal,
      semanticIterationTarget: start.semanticIterationTarget,
      coderInvocationId: start.invocationId,
      technicalAttempt: start.technicalAttempt,
      applicability: {
        status: 'FAIL',
        reason
      },
      provenanceIndex: candidate.provenanceIndex
    });
    this.technicalAttempts.push({
      technicalAttempt: start.technicalAttempt,
      semanticIterationTarget: start.semanticIterationTarget,
      coderInvocationId: start.invocationId,
      outcome: 'CANDIDATE_REJECTED',
      candidateOrdinal,
      error: failure
    });
  }

  private recordApplicableCandidate(
    candidate: ApplicablePatchGeneration
  ): number {
    const candidateOrdinal = this.runtimeCandidates.length + 1;
    this.runtimeCandidates.push({
      candidateOrdinal,
      semanticIterationTarget: candidate.semanticIterationTarget,
      coderInvocationId: candidate.coderInvocationId,
      technicalAttempt: candidate.technicalAttempt,
      applicability: {
        status: 'PASS',
        reason: null
      },
      provenanceIndex: candidate.provenanceIndex
    });
    return candidateOrdinal;
  }

  private recordUnappliedCandidateRejection(
    candidate: ApplicablePatchGeneration,
    error: ExecutionFailure,
    rejection?: TechnicalAttemptV5['rejection']
  ): void {
    const candidateOrdinal = this.recordApplicableCandidate(candidate);
    this.technicalAttempts.push({
      technicalAttempt: candidate.technicalAttempt,
      semanticIterationTarget: candidate.semanticIterationTarget,
      coderInvocationId: candidate.coderInvocationId,
      outcome: 'CANDIDATE_REJECTED',
      candidateOrdinal,
      error,
      ...(rejection === undefined ? {} : { rejection })
    });
  }

  private recordSemanticIteration(
    semanticIterationTarget: number,
    candidateOrdinal: number,
    oracleResults: readonly OracleResult[],
    decision: OracleDecision
  ): void {
    const oracleObservations = oracleResults.map((result) =>
      this.toOracleObservation(result)
    );
    let previousBlockingOracle: OracleName | null = null;
    for (const result of oracleResults) {
      if (
        result.status === 'BLOCKED' &&
        result.blockedBy !== previousBlockingOracle
      ) {
        this.addMaterializationBlocker(
          `BLOCKED ${result.oracle} is attributed to ${result.blockedBy ?? 'no oracle'}, not the first prior BUILD_SYNTAX FAIL or required EXECUTION_ERROR.`
        );
      }
      if (
        previousBlockingOracle === null &&
        result.required &&
        (
          (
            result.oracle === 'BUILD_SYNTAX' &&
            result.status === 'FAIL'
          ) ||
          result.status === 'EXECUTION_ERROR'
        )
      ) {
        previousBlockingOracle = result.oracle;
      }
    }
    const v5Decision: OracleDecisionV5 = {
      valid: !decision.hasInvariantViolation,
      converged: decision.converged,
      shouldRefine: decision.shouldRefine,
      hasExecutionError: decision.hasExecutionError,
      hasRequiredUnavailable: decision.hasRequiredUnavailable,
      hasInvariantViolation: decision.hasInvariantViolation,
      hasBlockedResults: decision.hasBlockedResults,
      missingRequiredOracles: decision.missingRequiredOracles,
      duplicateOracles: decision.duplicateOracles,
      requirementMismatches: decision.requirementMismatches,
      requiredFailureOracles: this.uniqueOracleNames(
        decision.failedResults
      ),
      requiredExecutionErrorOracles: this.uniqueOracleNames(
        decision.executionErrors
      ),
      requiredUnavailableOracles: this.uniqueOracleNames(
        decision.requiredUnavailable
      ),
      blockedOracles: this.uniqueOracleNames(
        decision.blockedResults
      )
    };
    const candidate = this.runtimeCandidates.find(
      (entry) => entry.candidateOrdinal === candidateOrdinal
    );
    if (candidate === undefined) {
      throw new Error(
        `Candidate ${candidateOrdinal} non disponibile per l'iterazione semantica.`
      );
    }

    const verifiedIteration = this.semanticIterations.filter(
      (iteration) => iteration.decision.valid
    ).length;
    this.semanticIterations.push({
      semanticIteration: this.semanticIterations.length + 1,
      semanticIterationTarget,
      candidateOrdinal,
      oracleObservations,
      decision: v5Decision,
      verifiedIteration: decision.hasInvariantViolation
        ? null
        : verifiedIteration + 1
    });

    const executionError = decision.executionErrors[0];
    this.technicalAttempts.push({
      technicalAttempt: candidate.technicalAttempt,
      semanticIterationTarget,
      coderInvocationId: candidate.coderInvocationId,
      outcome: decision.hasExecutionError
        ? 'ORACLE_EXECUTION_ERROR'
        : 'CANDIDATE_APPLIED',
      candidateOrdinal,
      ...(decision.hasExecutionError && executionError !== undefined
        ? {
          error: this.toFailure(
            'EVALUATION',
            'ORACLE_EXECUTION_FAILURE',
            executionError.summary,
            false,
            semanticIterationTarget,
            executionError.oracle
          )
        }
        : {})
    });
  }

  private toOracleObservation(
    result: OracleResult
  ): OracleObservationV5 {
    const unavailable =
      result.status === 'NOT_AVAILABLE' ||
      result.status === 'BLOCKED';
    return {
      oracle: result.oracle,
      required: result.required,
      status: result.status,
      executionObserved: !unavailable,
      metricsObserved:
        result.status === 'PASS' || result.status === 'FAIL',
      durationMs: result.status === 'BLOCKED' ? 0 : result.durationMs,
      evidence: unavailable ? null : result.evidence,
      ...(result.oracle === 'BUILD_SYNTAX' && result.status !== 'BLOCKED'
        ? {
          buildEvidence: result.evidence.buildEvidence ?? {
            version: 1 as const,
            coverage: { status: 'NOT_AVAILABLE' as const }
          }
        }
        : {}),
      blockedBy: result.status === 'BLOCKED'
        ? result.blockedBy ?? null
        : null,
      blockedReason: result.status === 'BLOCKED'
        ? result.blockedReason ?? null
        : null
    };
  }

  private uniqueOracleNames(
    results: readonly OracleResult[]
  ): OracleName[] {
    return results
      .map((result) => result.oracle)
      .filter((oracle, index, entries) => entries.indexOf(oracle) === index);
  }

  private addMaterializationBlocker(reason: string): void {
    if (!this.materializationBlockers.includes(reason)) {
      this.materializationBlockers.push(reason);
    }
  }

  private recordReviewerInvocation(
    invocationId: string,
    semanticIteration: number,
    usageStartIndex: number,
    outcome: ReviewerInvocationV5['outcome'],
    error?: ExecutionFailure
  ): void {
    if (
      this.telemetryTracker.getInvocationCount('REVIEWER') ===
      usageStartIndex
    ) {
      return;
    }
    const iteration = this.semanticIterations.find(
      (record) => record.semanticIteration === semanticIteration
    );
    if (iteration === undefined) {
      this.addMaterializationBlocker(
        'Reviewer invocation has no recorded semantic iteration.'
      );
      return;
    }
    const invocation: ReviewerInvocationV5 = {
      invocationId,
      semanticIteration,
      candidateOrdinal: iteration.candidateOrdinal,
      usage: this.telemetryTracker.getInvocationUsage(
        'REVIEWER',
        usageStartIndex
      ),
      outcome,
      ...(error !== undefined ? { error } : {})
    };
    this.reviewerInvocations.push(invocation);
  }

  public async runBaseline(params: InitialContextParams): Promise<WorkbenchSessionState> {
    const transactionFailure = await this.initializeTransaction(1);

    if (transactionFailure) {
      return this.publishFinalState(this.createFailureState(params, transactionFailure, [], this.limits.maxIterations));
    }

    const patchScope: PatchScope = {
      category: params.category,
      targetFiles: params.targetFiles,
      testFiles: params.testFiles
    };

    this.telemetryTracker.startIteration();

    let initialPayload: string = '';
    let initialPayloadFailure: ExecutionFailure | undefined;

    const tStartPayload = this.telemetryTracker.startCpuMeasurement();

    try {
      initialPayload = await this.contextBuilder.buildInitialPayload(params);
    } catch (error: unknown) {
      initialPayloadFailure = this.toFailure('INITIALIZATION', 'CONTEXT_BUILD_FAILURE', error, false, 1);
    } finally {
      this.telemetryTracker.recordOrchestrationCpu(tStartPayload);
    }

    if (initialPayloadFailure) {
      return this.publishFinalState(this.createFailureState(params, initialPayloadFailure, [], this.limits.maxIterations));
    }

    this.publishPhase(1, 'INSPECTION');
    let patchDiff = '';
    let coderFailure: ExecutionFailure | undefined;
    const baselineCoderInvocation =
      this.beginCoderInvocation(1, 1);
    const tCoderCpu = this.telemetryTracker.startCpuMeasurement();

    try {
      patchDiff = await this.coder.generatePatch(initialPayload, params.targetFiles, params.testFiles, params.category);
      console.log(`[Baseline] GENERATED PATCH:\n${patchDiff}`);
    } catch (error: unknown) {
      const coderCategory = this.classifyTypedCoderFailure(error);
      coderFailure = this.toFailure('INSPECTION', coderCategory ?? 'UNKNOWN_FAILURE', error, false, 1);
      if (coderCategory === 'DIFF_EXTRACTION_FAILURE') {
        this.recordCoderInvocation(
          baselineCoderInvocation,
          'EXTRACTION_FAILURE',
          coderFailure
        );
      } else if (coderCategory === 'MODEL_GENERATION_FAILURE') {
        this.recordCoderInvocation(
          baselineCoderInvocation,
          'MODEL_FAILURE',
          coderFailure
        );
      } else {
        this.addMaterializationBlocker(
          'Baseline Coder failure has no StoredRunV5 invocation category.'
        );
      }
      console.warn('[Baseline] Coder failure:', coderFailure.message);
    } finally {
      this.telemetryTracker.recordOrchestrationCpu(tCoderCpu);
    }

    if (coderFailure) {
      const failureDescriptor = coderFailure.category === 'DIFF_EXTRACTION_FAILURE' ? {
        testName: 'DiffFormatFailure',
        message: `Diff Extraction Failure: ${coderFailure.message}`
      } : coderFailure.category === 'MODEL_GENERATION_FAILURE' ? {
        testName: 'ModelGenerationFailure',
        message: `Model Generation Failure: ${coderFailure.message}`
      } : {
        testName: 'UnknownFailure',
        message: `Unknown Coder Failure: ${coderFailure.message}`
      };

      const verdict = this.createEmptyVerdict(failureDescriptor.testName, failureDescriptor.message);


      const snapshot = this.telemetryTracker.getSnapshot();

      const iterationRecord:
        IterationRecord = {
        iteration: 1,
        patchDiff: '',
        patchHash: '',
        isApplicable: false,
        verification: verdict,
        telemetry: snapshot,
        agentUsage: this.telemetryTracker.getIterationAgentUsage(),
        patchChanges: this.getPatchChanges(''),
        applyMode: 'NOT_APPLICABLE',
        fuzzyFallbackUsed: false,
        failure: coderFailure
      };

      const terminalResolution =
        this.resolveTerminalResolution({
          failure: coderFailure,
          refinementBudgetExhausted: true
        });

      return this.publishFinalState({
        taskId: this.taskId,
        issueSpec: params.issueSpec,
        category: params.category,
        status: terminalResolution.status,
        autonomousStatus: terminalResolution.status,
        finalizationStatus: 'NOT_FINALIZED',
        candidateVerified: false,
        autonomousRunSucceeded: false,
        targetFiles: params.targetFiles,
        testFiles: params.testFiles,
        currentIteration: 1,
        maxIterations: this.limits.maxIterations,
        iterations: [iterationRecord],
        cumulativeTelemetry: snapshot,
        failure: coderFailure,
        ...(this.initialHead
          ? {
            initialHead:
              this.initialHead
          }
          : {}),
        terminationReason:
          describeTerminalState(
            terminalResolution,
            coderFailure
          )
      });
    }
    this.recordCoderInvocation(
      baselineCoderInvocation,
      'CANDIDATE_EXTRACTED'
    );

    let patchHash = '';
    let applicability: OracleResult<'APPLICABILITY'> | undefined;
    let baselineBoundaryFailure: ExecutionFailure | undefined;
    let baselineProvenanceIndex: number | undefined;
    let baselineCandidate: ApplicablePatchGeneration | undefined;
    try {
      baselineCandidate = await this.evaluateTechnicalCandidate(
        patchDiff,
        patchScope,
        baselineCoderInvocation
      );
      if (baselineCandidate.applicability.status === 'FAIL') {
        this.recordRejectedCandidate(
          baselineCoderInvocation,
          baselineCandidate
        );
      } else if (baselineCandidate.applicability.status !== 'PASS' &&
        baselineCandidate.applicability.status !== 'EXECUTION_ERROR') {
        this.addMaterializationBlocker(
          `Baseline applicability status ${baselineCandidate.applicability.status} has no candidate representation in StoredRunV5.`
        );
      }
      patchDiff = baselineCandidate.patchDiff;
      patchHash = baselineCandidate.patchHash;
      applicability = baselineCandidate.applicability;
      baselineProvenanceIndex = baselineCandidate.provenanceIndex;
    } catch (error: unknown) {
      if (!(error instanceof TechnicalGateNormalizationError) &&
          !(error instanceof TechnicalGateOracleError)) {
        this.addMaterializationBlocker(
          'Baseline technical-gate failure is not representable with a complete StoredRunV5 technical attempt.'
        );
      }
      const hashFailure = error instanceof TechnicalGateHashError;
      const oracleFailure = error instanceof TechnicalGateOracleError;
      const invariantFailure = error instanceof VerificationInvariantError;
      baselineBoundaryFailure = this.toFailure(
        'PATCH_VALIDATION',
        hashFailure
          ? 'INFRASTRUCTURE_FAILURE'
          : invariantFailure
            ? 'ORACLE_INVARIANT_FAILURE'
            : oracleFailure
              ? 'ORACLE_EXECUTION_FAILURE'
              : 'UNKNOWN_FAILURE',
        hashFailure || oracleFailure
          ? error.originalError
          : error,
        false,
        1,
        hashFailure ? undefined : 'APPLICABILITY'
      );
    }

    if (baselineBoundaryFailure || applicability === undefined) {
      const failure = baselineBoundaryFailure ?? this.toFailure(
        'PATCH_VALIDATION',
        'ORACLE_EXECUTION_FAILURE',
        'Invariante interna violata: il risultato APPLICABILITY è assente.',
        false,
        1,
        'APPLICABILITY');
      const verdict = this.createEmptyVerdict(
        failure.category === 'INFRASTRUCTURE_FAILURE' ? 'PatchHashFailure' : 'ApplicabilityExecutionFailure',
        failure.category === 'INFRASTRUCTURE_FAILURE' ? `Patch Hash Failure: ${failure.message}` : `Applicability Execution Failure: ${failure.message}`
      );

      const snapshot = this.telemetryTracker.getSnapshot();
      const iterationRecord: IterationRecord = {
        iteration: 1,
        patchDiff,
        patchHash,
        isApplicable: false,
        verification: verdict,
        telemetry: snapshot,
        agentUsage: this.telemetryTracker.getIterationAgentUsage(),
        patchChanges: this.getPatchChanges(patchDiff),
        applyMode: 'NOT_APPLICABLE',
        fuzzyFallbackUsed: false,
        failure
      };
      return this.publishFinalState(
        this.createFailureState(params, failure, [iterationRecord], this.limits.maxIterations, patchDiff)
      );
    }

    try {
      assertApplicabilityResultInvariants(
        applicability
      );
    } catch (error: unknown) {
      const failure =
        this.toFailure(
          'PATCH_VALIDATION',
          'ORACLE_INVARIANT_FAILURE',
          error,
          false,
          1,
          'APPLICABILITY'
        );

      const verdict: VerificationVerdict = {
        ...this.createEmptyVerdict(
          'ApplicabilityInvariantFailure',
          `Applicability Invariant Failure: ${failure.message}`
        ),
        oracleResults: [
          applicability
        ]
      };

      const snapshot =
        this.telemetryTracker.getSnapshot();

      const iterationRecord:
        IterationRecord = {
        iteration: 1,
        patchDiff,
        patchHash,
        isApplicable: false,
        verification: verdict,
        telemetry: snapshot,
        agentUsage:
          this.telemetryTracker
            .getIterationAgentUsage(),
        patchChanges:
          this.getPatchChanges(
            patchDiff
          ),
        applyMode: 'NOT_APPLICABLE',
        fuzzyFallbackUsed: false,
        failure,
        technicalAttempts: 1
      };

      return this.publishFinalState(
        this.createFailureState(
          params,
          failure,
          [
            iterationRecord
          ],
          this.limits.maxIterations,
          patchDiff
        )
      );
    }

    const applicabilityRequirementFailure =
      this.validateApplicabilityRequirement(
        applicability,
        1
      );


    let verdict: VerificationVerdict = {
      ...this.createEmptyVerdict(),
      oracleResults: [applicability]
    };

    let baselineFailure: ExecutionFailure | undefined = applicabilityRequirementFailure ?? undefined;
    let applyMode: IterationRecord['applyMode'] = 'NOT_APPLICABLE';
    let baselineCandidateOrdinal: number | undefined;
    let patchApplicationAttempted = false;
    let baselineRequiredUnavailable = false;
    let fullVerificationCompleted = false;

    if (!baselineFailure) {
      if (applicability.status === 'EXECUTION_ERROR') {
        baselineFailure = this.toFailure('PATCH_VALIDATION', 'ORACLE_EXECUTION_FAILURE', applicability.summary, false, 1, 'APPLICABILITY');
      } else if (applicability.status === 'NOT_AVAILABLE') {
        baselineRequiredUnavailable = true;
      }
      else if (applicability.status === 'FAIL') {
        baselineFailure = this.toFailure('PATCH_VALIDATION', 'PATCH_NOT_APPLICABLE', applicability.summary, false, 1, 'APPLICABILITY');
      } else if (applicability.status === 'PASS') {
        const certifiedMode = applicability.evidence.applyMode;

        if (certifiedMode === 'NOT_APPLICABLE') {
          baselineFailure = this.toFailure('PATCH_VALIDATION', 'INFRASTRUCTURE_FAILURE', 'Applicability ha restituito PASS con applyMode NOT_APPLICABLE.', false, 1, 'APPLICABILITY');
        } else {
          const tApply = this.telemetryTracker.startCpuMeasurement();

          try {
            patchApplicationAttempted = true;
            if (baselineCandidate === undefined) {
              throw new Error('Candidate tecnica Baseline non disponibile per apply.');
            }
            applyMode = await this.applySelectedPatch(
              baselineCandidate,
              patchScope,
              certifiedMode
            );
            baselineCandidateOrdinal =
              this.recordApplicableCandidate(baselineCandidate);
          } catch (error: unknown) {
            baselineFailure = this.toFailure('PATCH_APPLICATION', 'PATCH_APPLICATION_FAILURE', error, false, 1, 'APPLICABILITY');
            if (baselineCandidate !== undefined) {
              this.recordUnappliedCandidateRejection(baselineCandidate, baselineFailure);
            }
            verdict = {
              ...this.createEmptyVerdict('PatchApplyFailure', `Patch Application Failure: ${this.errorMessage(error)}`),
              oracleResults: [applicability]
            };
            applyMode = 'NOT_APPLICABLE';
            console.warn('[Baseline] Patch application failure:', baselineFailure);
          } finally {
            this.telemetryTracker.recordOrchestrationCpu(tApply);
          }

          if (!baselineFailure) {
            this.publishPhase(1, 'EVALUATION');
            try {
              const evaluation = await this.evaluateAppliedPatch(params, patchDiff);
              const evaluated = this.createVerificationVerdict(applicability, evaluation);
              verdict = evaluated.verdict;
              fullVerificationCompleted = true;

              if (evaluated.decision.hasInvariantViolation) {
                baselineFailure = this.toFailure('EVALUATION', 'ORACLE_INVARIANT_FAILURE', this.describeOracleInvariantViolation(evaluated.decision), false, 1);
              } else if (evaluated.decision.hasExecutionError) {
                const executionError = evaluated.decision.executionErrors[0];

                baselineFailure = this.toFailure('EVALUATION', 'ORACLE_EXECUTION_FAILURE', executionError?.summary ?? 'Un oracle non ha completato correttamente l’esecuzione.', false, 1, executionError?.oracle);
              }
            } catch (error: unknown) {
              this.addMaterializationBlocker(
                'Baseline applied candidate did not produce a complete OracleDecision.'
              );
              baselineFailure = this.toFailure('EVALUATION', error instanceof VerificationInvariantError ? 'ORACLE_INVARIANT_FAILURE' : 'ORACLE_EXECUTION_FAILURE', error, false, 1);
            }
          }
        }
      }
    }
    if (patchApplicationAttempted) {
      const rollbackFailure = await this.safeRollback(1);

      if (rollbackFailure) {
        baselineFailure = rollbackFailure;
      }
    }

    const decision = fullVerificationCompleted ? decideOracleResults(verdict.oracleResults, DEFAULT_ORACLE_PROFILE) : null;
    if (
      decision !== null &&
      baselineCandidateOrdinal !== undefined &&
      baselineCandidate !== undefined
    ) {
      this.recordSemanticIteration(
        1,
        baselineCandidateOrdinal,
        verdict.oracleResults,
        decision
      );
    }

    const terminalResolution =
      this.resolveTerminalResolution({
        ...(baselineFailure !== undefined
          ? { failure: baselineFailure }
          : {}),
        ...(decision !== null
          ? { decision }
          : {}),
        requiredOracleUnavailable:
          baselineRequiredUnavailable,
        refinementBudgetExhausted: true
      });


    const snapshot = this.telemetryTracker.getSnapshot();

    const iterationRecord:
      IterationRecord = {
      iteration: 1,
      patchDiff,
      patchHash,
      isApplicable:
        applicability.status === 'PASS' &&
        applicability.evidence.applyMode !== 'NOT_APPLICABLE',
      verification: verdict,
      telemetry: snapshot,
      agentUsage: this.telemetryTracker.getIterationAgentUsage(),
      patchChanges: this.getPatchChanges(patchDiff),
      applyMode,
      fuzzyFallbackUsed:
        applyMode === 'FUZZY',
      technicalAttempts: 1,
      ...(baselineFailure
        ? {
          failure: baselineFailure
        }
        : {})
    };

    const terminationReason = describeTerminalState(
      terminalResolution,
      baselineFailure
    );

    const candidateVerified = verdict.verified === true;
    const autonomousRunSucceeded = candidateVerified && terminalResolution.status === 'CONVERGED';
    if (autonomousRunSucceeded) {
      if (baselineProvenanceIndex === undefined) {
        throw new Error('Provenance della patch verificata Baseline non disponibile.');
      }
      this.updatePatchProvenance(
        baselineProvenanceIndex,
        { finalAutonomousVerifiedPatchHash: patchHash }
      );
    }

    const finalState: WorkbenchSessionState = {
      taskId: this.taskId,
      issueSpec: params.issueSpec,
      category: params.category,
      status: terminalResolution.status,
      autonomousStatus: terminalResolution.status,
      finalizationStatus: 'NOT_FINALIZED',
      candidateVerified,
      autonomousRunSucceeded,
      targetFiles: params.targetFiles,
      testFiles: params.testFiles,
      currentIteration: 1,
      maxIterations: this.limits.maxIterations,
      iterations: [iterationRecord],
      finalPatch: patchDiff,
      cumulativeTelemetry:
        snapshot,
      ...(baselineFailure
        ? {
          failure: baselineFailure
        }
        : {}),
      ...(this.initialHead
        ? {
          initialHead: this.initialHead
        }
        : {}),
      ...(this.rollbackResult
        ? {
          rollbackResult: this.rollbackResult
        }
        : {}),
      terminationReason
    };

    return this.publishFinalState(finalState);
  }

  public async runLoop(params: InitialContextParams): Promise<WorkbenchSessionState> {
    const transactionFailure = await this.initializeTransaction(0);
    if (transactionFailure) {
      return this.publishFinalState(this.createFailureState(params, transactionFailure, [], this.limits.maxIterations));
    }
    const patchScope: PatchScope = {
      category: params.category,
      targetFiles: params.targetFiles,
      testFiles: params.testFiles
    };

    const iterations: IterationRecord[] = [];
    const cumulativeRemediations = new Map<string, CumulativeRemediation>();
    const seenApplicablePatchHashes = new Set<string>();
    let finalProvenanceIndex: number | undefined;
    let technicalAttemptsUsed = 0;
    let lastSemanticDecision: OracleDecision | undefined;
    let terminalFailure: ExecutionFailure | undefined;
    let lastCoderGenerationFailure: ExecutionFailure | undefined;
    let currentPayload: string = '';
    let initialPayloadFailure: ExecutionFailure | undefined;
    let terminalResolution: TerminalStateResolution | undefined;
    let lastOracleEvaluatedPatch: string | undefined;
    const tInitialPayload = this.telemetryTracker.startCpuMeasurement();

    try {
      currentPayload = await this.contextBuilder.buildInitialPayload(params);
    } catch (error: unknown) {
      initialPayloadFailure = this.toFailure('INITIALIZATION', 'CONTEXT_BUILD_FAILURE', error, false, 0);
    } finally {
      this.telemetryTracker.recordOrchestrationCpu(tInitialPayload);
    }

    if (initialPayloadFailure) {
      terminalFailure = initialPayloadFailure;

      return this.publishFinalState(
        this.createFailureState(
          params,
          terminalFailure,
          [],
          this.limits.maxIterations
        )
      );
    }

    for (let iteration = 1; iteration <= this.limits.maxIterations; iteration++) {
      if (technicalAttemptsUsed >= this.limits.maxTechnicalAttempts) {
        terminalFailure = lastCoderGenerationFailure;
        terminalResolution = this.resolveTerminalResolution({
          ...(terminalFailure !== undefined
            ? { failure: terminalFailure }
            : {}),
          ...(lastSemanticDecision !== undefined
            ? { decision: lastSemanticDecision }
            : {}),
          refinementBudgetExhausted: true
        });
        break;
      }

      this.telemetryTracker.startIteration();
      this.publishPhase(iteration, 'INSPECTION');

      let iterationFailure: ExecutionFailure | undefined;
      let generatedPatch: ApplicablePatchGeneration;

      try {
        generatedPatch = await this.generateApplicablePatch(
          currentPayload,
          params,
          patchScope,
          iteration,
          this.limits.maxTechnicalAttempts - technicalAttemptsUsed,
          () => {
            technicalAttemptsUsed++;
            return this.beginCoderInvocation(
              this.semanticIterations.length + 1,
              technicalAttemptsUsed
            );
          }
        );
      } catch (error: unknown) {
        if (!(error instanceof CoderPatchGenerationError)) {
          if (!(error instanceof TechnicalGateNormalizationError) &&
              !(error instanceof TechnicalGateOracleError)) {
            this.addMaterializationBlocker(
              'Technical candidate evaluation failed before a complete StoredRunV5 attempt could be recorded.'
            );
          }
          const isOracleInvariantFailure = error instanceof VerificationInvariantError;
          const isGateHashFailure = error instanceof TechnicalGateHashError;
          const isGateOracleFailure = error instanceof TechnicalGateOracleError;
          const isGateNormalizationFailure = error instanceof TechnicalGateNormalizationError;
          const isTechnicalGateFailure =
            isGateHashFailure || isGateOracleFailure || isGateNormalizationFailure;
          const failureCause =
            isGateHashFailure || isGateOracleFailure || isGateNormalizationFailure
              ? error.originalError
              : error;
          terminalFailure = this.toFailure(
            isOracleInvariantFailure || isTechnicalGateFailure
              ? 'PATCH_VALIDATION'
              : 'INSPECTION',
            isOracleInvariantFailure
              ? 'ORACLE_INVARIANT_FAILURE'
              : isGateHashFailure
                ? 'INFRASTRUCTURE_FAILURE'
                : isGateOracleFailure
                  ? 'ORACLE_EXECUTION_FAILURE'
                  : 'UNKNOWN_FAILURE',
            failureCause,
            false,
            iteration,
            isOracleInvariantFailure || isGateOracleFailure
              ? 'APPLICABILITY'
              : undefined
          );

          terminalResolution = this.resolveTerminalResolution({
            failure: terminalFailure,
            refinementBudgetExhausted: true
          });

          break;
        }
        const generationError = error.message;
        iterationFailure = this.toFailure('INSPECTION', error.category, error, iteration < this.limits.maxIterations, iteration);
        lastCoderGenerationFailure = iterationFailure;
        console.warn(`[Iteration ${iteration}] Patch generation failure:`, generationError);

        const failureDescriptor = error.category === 'DIFF_EXTRACTION_FAILURE' ? {
          testName: 'DiffFormatFailure',
          message: `Diff Extraction Failure: ${generationError}`
        } : error.category === 'MODEL_GENERATION_FAILURE' ? {
          testName: 'ModelGenerationFailure',
          message: `Model Generation Failure: ${generationError}`
        } : {
          testName: 'UnknownFailure',
          message: `Unknown Coder Failure: ${generationError}`
        };
        const failureVerdict = this.createEmptyVerdict(
          failureDescriptor.testName,
          failureDescriptor.message
        );

        if (iteration < this.limits.maxIterations) {
          this.publishPhase(iteration, 'REFINEMENT');

          const feedback: ReviewerFeedbackPayload = {
            rootCauseSummary: params.category === 'CREATE'
              ? 'Patch generation failed. Produce one valid complete Unified Diff for the requested CREATE operation. Existing target files may be modified and required source files may be created. Protected test files must remain unchanged.'
              : 'Patch generation failed. Produce one valid complete Unified Diff against the authoritative original target files. Protected test files must remain unchanged.',
            violationsPrunedCount: 0,
            targetRemediations: [
              {
                file: params.targetFiles[0] ?? 'unknown',
                lineRange: {
                  start: 1,
                  end: 1
                },
                rootCause: generationError,
                mandatoryCorrection: params.category === 'CREATE'
                  ? 'Regenerate one syntactically valid complete Unified Diff. Use standard headers for existing files and /dev/null headers for new files. Preserve protected test files.'
                  : 'Regenerate one syntactically valid complete Unified Diff against the authoritative original source. Use exact original context and removed lines.'
              }
            ],
            securityPriorityStrict: true,
            flappingDetected: false
          };

          const cumulativeSnapshot = this.mergeCumulativeRemediations(cumulativeRemediations, feedback, iteration);

          iterations.push({
            iteration,
            patchDiff: '',
            patchHash: '',
            isApplicable: false,
            verification: failureVerdict,
            reviewerFeedback: feedback,
            reviewerMode: 'ORCHESTRATOR',
            telemetry: this.telemetryTracker.getSnapshot(),
            agentUsage: this.telemetryTracker.getIterationAgentUsage(),
            patchChanges: this.getPatchChanges(''),
            applyMode: 'NOT_APPLICABLE',
            fuzzyFallbackUsed: false,
            failure: iterationFailure,
            cumulativeRemediations: cumulativeSnapshot
          });

          const tRefinementContext = this.telemetryTracker.startCpuMeasurement();
          let refinementContextFailure: ExecutionFailure | undefined;

          try {
            currentPayload = this.contextBuilder.buildRefinementPayload({
              iteration: iteration + 1,
              ...(lastOracleEvaluatedPatch !== undefined ? { previousCandidatePatch: lastOracleEvaluatedPatch } : {}),
              currentFeedback: feedback,
              cumulativeRemediations: cumulativeSnapshot,
              currentFailure: iterationFailure?.message ?? feedback.rootCauseSummary
            });
          } catch (error: unknown) {
            refinementContextFailure = this.toFailure(
              'REFINEMENT',
              'REFINEMENT_CONTEXT_FAILURE',
              error,
              false,
              iteration
            );
          } finally {
            this.telemetryTracker.recordOrchestrationCpu(tRefinementContext);
          }
          if (refinementContextFailure) {
            terminalFailure = refinementContextFailure;

            this.refreshLatestIterationTelemetry(iterations);
            terminalResolution = this.resolveTerminalResolution({
              failure: terminalFailure,
              refinementBudgetExhausted:
                true
            });

            break;
          }

          continue;
        }

        iterations.push({
          iteration,
          patchDiff: '',
          patchHash: '',
          isApplicable: false,
          verification: failureVerdict,
          telemetry: this.telemetryTracker.getSnapshot(),
          agentUsage: this.telemetryTracker.getIterationAgentUsage(),
          patchChanges: this.getPatchChanges(''),
          applyMode: 'NOT_APPLICABLE',
          fuzzyFallbackUsed: false,
          failure: iterationFailure,
          cumulativeRemediations: this.getCumulativeRemediations(cumulativeRemediations)
        });
        terminalFailure = iterationFailure;
        terminalResolution = this.resolveTerminalResolution({
          failure: terminalFailure,
          refinementBudgetExhausted: true
        });
        break;
      }

      const {
        patchDiff,
        patchHash,
        applicability,
        technicalAttempts
      } = generatedPatch;
      lastCoderGenerationFailure = undefined;
      finalProvenanceIndex = generatedPatch.provenanceIndex;

      console.log(`[Iteration ${iteration}] Applicability completed after ${technicalAttempts} technical attempt(s).`);
      const applicabilityVerdict: VerificationVerdict = {
        ...this.createEmptyVerdict('ApplicabilityFailure', applicability.summary),
        oracleResults: [applicability]
      };
      const applicabilityRequirementFailure = this.validateApplicabilityRequirement(applicability, iteration);
      if (applicabilityRequirementFailure) {
        iterations.push({
          iteration,
          patchDiff,
          patchHash,
          isApplicable: false,
          verification: applicabilityVerdict,
          telemetry:
            this.telemetryTracker.getSnapshot(),
          agentUsage:
            this.telemetryTracker
              .getIterationAgentUsage(),
          patchChanges:
            this.getPatchChanges(patchDiff),
          applyMode: 'NOT_APPLICABLE',
          fuzzyFallbackUsed: false,
          failure: applicabilityRequirementFailure,
          cumulativeRemediations:
            this.getCumulativeRemediations(
              cumulativeRemediations
            ),
          technicalAttempts
        });

        terminalFailure = applicabilityRequirementFailure;

        terminalResolution = this.resolveTerminalResolution({
          failure: terminalFailure,
          refinementBudgetExhausted: true
        });

        break;
      }
      if (applicability.status === 'EXECUTION_ERROR') {
        iterationFailure = this.toFailure('PATCH_VALIDATION', 'ORACLE_EXECUTION_FAILURE', applicability.summary, false, iteration, 'APPLICABILITY');
        iterations.push({
          iteration,
          patchDiff,
          patchHash,
          isApplicable: false,
          verification: applicabilityVerdict,
          telemetry: this.telemetryTracker.getSnapshot(),
          agentUsage: this.telemetryTracker.getIterationAgentUsage(),
          patchChanges: this.getPatchChanges(patchDiff),
          applyMode: 'NOT_APPLICABLE',
          fuzzyFallbackUsed: false,
          failure: iterationFailure,
          cumulativeRemediations: this.getCumulativeRemediations(cumulativeRemediations),
          technicalAttempts
        });
        terminalFailure = iterationFailure;

        terminalResolution = this.resolveTerminalResolution({
          failure: terminalFailure,
          refinementBudgetExhausted: true
        });

        break;
      }
      if (applicability.status === 'NOT_AVAILABLE') {
        this.addMaterializationBlocker(
          'Applicability returned NOT_AVAILABLE without a representable V5 technical attempt outcome.'
        );
        iterations.push({
          iteration,
          patchDiff,
          patchHash,
          isApplicable: false,
          verification: applicabilityVerdict,
          telemetry: this.telemetryTracker.getSnapshot(),
          agentUsage: this.telemetryTracker.getIterationAgentUsage(),
          patchChanges: this.getPatchChanges(patchDiff),
          applyMode: 'NOT_APPLICABLE',
          fuzzyFallbackUsed: false,
          cumulativeRemediations: this.getCumulativeRemediations(cumulativeRemediations),
          technicalAttempts
        });
        terminalResolution = this.resolveTerminalResolution({
          requiredOracleUnavailable: true,
          refinementBudgetExhausted: true
        });
        break;
      }
      if (
        applicability.status === 'FAIL'
      ) {
        iterationFailure =
          this.toFailure(
            'PATCH_VALIDATION',
            'PATCH_NOT_APPLICABLE',
            applicability.summary,
            false,
            iteration,
            'APPLICABILITY'
          );

        console.warn(
          `[Iteration ${iteration}] ` +
          `Patch non applicabile dopo ` +
          `${technicalAttempts} tentativi tecnici.`
        );

        iterations.push({
          iteration,
          patchDiff,
          patchHash,
          isApplicable: false,
          verification:
            applicabilityVerdict,
          telemetry:
            this.telemetryTracker
              .getSnapshot(),
          agentUsage:
            this.telemetryTracker
              .getIterationAgentUsage(),
          patchChanges:
            this.getPatchChanges(
              patchDiff
            ),
          applyMode:
            'NOT_APPLICABLE',
          fuzzyFallbackUsed:
            false,
          failure:
            iterationFailure,
          cumulativeRemediations:
            this.getCumulativeRemediations(
              cumulativeRemediations
            ),
          technicalAttempts
        });

        terminalFailure =
          iterationFailure;

        terminalResolution =
          this.resolveTerminalResolution({
            failure:
              terminalFailure,
            refinementBudgetExhausted:
              technicalAttemptsUsed >=
              this.limits.maxTechnicalAttempts
          });

        break;
      }

      const certifiedApplyMode = applicability.evidence.applyMode;

      if (certifiedApplyMode === 'NOT_APPLICABLE') {
        iterationFailure = this.toFailure('PATCH_VALIDATION', 'INFRASTRUCTURE_FAILURE', 'Applicability ha restituito PASS con applyMode NOT_APPLICABLE.', false, iteration, 'APPLICABILITY');
        iterations.push({
          iteration,
          patchDiff,
          patchHash,
          isApplicable: false,
          verification: applicabilityVerdict,
          telemetry: this.telemetryTracker.getSnapshot(),
          agentUsage: this.telemetryTracker.getIterationAgentUsage(),
          patchChanges: this.getPatchChanges(patchDiff),
          applyMode: 'NOT_APPLICABLE',
          fuzzyFallbackUsed: false,
          failure: iterationFailure,
          cumulativeRemediations: this.getCumulativeRemediations(cumulativeRemediations),
          technicalAttempts
        });
        terminalFailure = iterationFailure;

        terminalResolution = this.resolveTerminalResolution({
          failure: terminalFailure,
          refinementBudgetExhausted: true
        });

        break;
      }

      const flappingDetected = seenApplicablePatchHashes.has(patchHash);
      seenApplicablePatchHashes.add(patchHash);
      if (flappingDetected && cumulativeRemediations.size > 0) {
        const repeatedPatchMessage = 'La patch applicabile generata è identica a una patch candidata già valutata e non dimostra di avere incorporato il feedback cumulativo.';
        iterationFailure = this.toFailure('REFINEMENT', 'REFINEMENT_STAGNATION', repeatedPatchMessage, iteration < this.limits.maxIterations, iteration);
        const previousCandidate = this.runtimeCandidates.find((candidate) =>
          this.patchProvenances[candidate.provenanceIndex]?.appliedPatchHash === patchHash
        );
        if (previousCandidate === undefined) {
          throw new Error('Flapping osservato senza il candidato precedente applicato.');
        }
        this.updatePatchProvenance(generatedPatch.provenanceIndex, {
          applyMode: certifiedApplyMode
        });
        this.recordUnappliedCandidateRejection(generatedPatch, iterationFailure, {
          stage: 'PRE_APPLY_POLICY',
          previousCandidateOrdinal: previousCandidate.candidateOrdinal
        });
        const failureVerdict:
          VerificationVerdict = {
          ...this.createEmptyVerdict(
            'RepeatedPatch',
            repeatedPatchMessage
          ),
          oracleResults: [
            applicability
          ]
        };
        const existingRemediations = this.getCumulativeRemediations(cumulativeRemediations);
        const feedback: ReviewerFeedbackPayload = {
          rootCauseSummary: repeatedPatchMessage,
          violationsPrunedCount: 0,
          targetRemediations: existingRemediations.map((entry) => entry.remediation),
          securityPriorityStrict: true,
          flappingDetected: true
        };
        const cumulativeSnapshot = this.mergeCumulativeRemediations(cumulativeRemediations, feedback, iteration);
        iterations.push({
          iteration,
          patchDiff,
          patchHash,
          isApplicable: true,
          verification: failureVerdict,
          reviewerFeedback: feedback,
          reviewerMode: 'ORCHESTRATOR',
          telemetry: this.telemetryTracker.getSnapshot(),
          agentUsage: this.telemetryTracker.getIterationAgentUsage(),
          patchChanges: this.getPatchChanges(patchDiff),
          applyMode: certifiedApplyMode,
          fuzzyFallbackUsed: certifiedApplyMode === 'FUZZY',
          failure: iterationFailure,
          cumulativeRemediations: cumulativeSnapshot,
          technicalAttempts
        });
        if (iteration >= this.limits.maxIterations) {
          terminalFailure = iterationFailure;

          terminalResolution = this.resolveTerminalResolution({
            failure: terminalFailure,
            refinementBudgetExhausted: true
          });

          break;
        }
        const tRefinementContext = this.telemetryTracker.startCpuMeasurement();
        let refinementContextFailure: ExecutionFailure | undefined;
        try {
          currentPayload = this.contextBuilder.buildRefinementPayload({
            iteration: iteration + 1,
            ...(lastOracleEvaluatedPatch !== undefined ? { previousCandidatePatch: lastOracleEvaluatedPatch } : {}),
            currentFeedback: feedback,
            cumulativeRemediations: cumulativeSnapshot,
            currentFailure: repeatedPatchMessage
          });
        } catch (refinementError: unknown) {
          refinementContextFailure = this.toFailure(
            'REFINEMENT',
            'REFINEMENT_CONTEXT_FAILURE',
            refinementError,
            false,
            iteration
          );
        } finally {
          this.telemetryTracker.recordOrchestrationCpu(tRefinementContext);
        }
        if (refinementContextFailure) {
          terminalFailure = refinementContextFailure;

          this.refreshLatestIterationTelemetry(iterations);

          terminalResolution = this.resolveTerminalResolution({
            failure: terminalFailure,
            refinementBudgetExhausted: true
          });

          break;
        }

        continue;
      }
      let applyMode: IterationRecord['applyMode'] = 'NOT_APPLICABLE';
      const tApply = this.telemetryTracker.startCpuMeasurement();
      try {
        applyMode = await this.applySelectedPatch(
          generatedPatch,
          patchScope,
          certifiedApplyMode
        );
      } catch (error: unknown) {
        iterationFailure = this.toFailure('PATCH_APPLICATION', 'PATCH_APPLICATION_FAILURE', error, false, iteration, 'APPLICABILITY');
        this.recordUnappliedCandidateRejection(generatedPatch, iterationFailure);
      } finally {
        this.telemetryTracker.recordOrchestrationCpu(tApply);
      }

      if (iterationFailure) {
        const failureVerdict: VerificationVerdict = {
          ...this.createEmptyVerdict('PatchApplyFailure', `Patch Application Failure: ${iterationFailure.message}`),
          oracleResults: [applicability]
        };
        iterations.push({
          iteration,
          patchDiff,
          patchHash,
          isApplicable: false,
          verification: failureVerdict,
          telemetry: this.telemetryTracker.getSnapshot(),
          agentUsage: this.telemetryTracker.getIterationAgentUsage(),
          patchChanges: this.getPatchChanges(patchDiff),
          applyMode: 'NOT_APPLICABLE',
          fuzzyFallbackUsed: false,
          failure: iterationFailure,
          cumulativeRemediations: this.getCumulativeRemediations(cumulativeRemediations),
          technicalAttempts
        });
        terminalFailure = iterationFailure;

        const rollbackFailure =
          await this.safeRollback(iteration);

        if (rollbackFailure) {
          terminalFailure = rollbackFailure;
        }

        terminalResolution = this.resolveTerminalResolution({
          failure: terminalFailure,
          refinementBudgetExhausted: true
        });

        break;
      }

      const candidateOrdinal =
        this.recordApplicableCandidate(generatedPatch);

      this.publishPhase(iteration, 'EVALUATION');
      let verdict: VerificationVerdict;
      let decision: OracleDecision;
      try {
        const evaluation = await this.evaluateAppliedPatch(params, patchDiff);
        const evaluated = this.createVerificationVerdict(applicability, evaluation);
        verdict = evaluated.verdict;
        decision = evaluated.decision;
        lastSemanticDecision = decision;
        this.recordSemanticIteration(
          generatedPatch.semanticIterationTarget,
          candidateOrdinal,
          verdict.oracleResults,
          decision
        );
      } catch (error: unknown) {
        this.addMaterializationBlocker(
          'Applied candidate evaluation failed before a complete StoredRunV5 OracleDecision was recorded.'
        );
        iterationFailure = this.toFailure('EVALUATION', error instanceof VerificationInvariantError ? 'ORACLE_INVARIANT_FAILURE' : 'ORACLE_EXECUTION_FAILURE', error, false, iteration);
        const failureVerdict: VerificationVerdict = {
          ...this.createEmptyVerdict('OracleExecutionFailure', `Oracle Execution Failure: ${this.errorMessage(error)}`),
          oracleResults: [applicability]
        };

        iterations.push({
          iteration,
          patchDiff,
          patchHash,
          isApplicable: true,
          verification: failureVerdict,
          telemetry: this.telemetryTracker.getSnapshot(),
          agentUsage: this.telemetryTracker.getIterationAgentUsage(),
          patchChanges: this.getPatchChanges(patchDiff),
          applyMode,
          fuzzyFallbackUsed: applyMode === 'FUZZY',
          failure: iterationFailure,
          cumulativeRemediations: this.getCumulativeRemediations(cumulativeRemediations),
          technicalAttempts
        });
        terminalFailure = iterationFailure;

        const rollbackFailure =
          await this.safeRollback(iteration);

        if (rollbackFailure) {
          terminalFailure = rollbackFailure;
        }

        terminalResolution = this.resolveTerminalResolution({
          failure: terminalFailure,
          refinementBudgetExhausted: true
        });

        break;
      }

      if (decision.hasInvariantViolation) {
        iterationFailure = this.toFailure(
          'EVALUATION',
          'ORACLE_INVARIANT_FAILURE',
          this.describeOracleInvariantViolation(
            decision
          ),
          false,
          iteration
        );

        iterations.push({
          iteration,
          patchDiff,
          patchHash,
          isApplicable: true,
          verification: verdict,
          telemetry:
            this.telemetryTracker.getSnapshot(),
          agentUsage:
            this.telemetryTracker
              .getIterationAgentUsage(),
          patchChanges:
            this.getPatchChanges(patchDiff),
          applyMode,
          fuzzyFallbackUsed:
            applyMode === 'FUZZY',
          failure: iterationFailure,
          cumulativeRemediations:
            this.getCumulativeRemediations(
              cumulativeRemediations
            ),
          technicalAttempts
        });

        terminalFailure = iterationFailure;

        const rollbackFailure =
          await this.safeRollback(iteration);

        if (rollbackFailure) {
          terminalFailure = rollbackFailure;
        }

        terminalResolution = this.resolveTerminalResolution({
          failure: terminalFailure,
          decision,
          refinementBudgetExhausted: true
        });
        break;
      }

      if (!decision.hasExecutionError && !decision.hasRequiredUnavailable) {
        lastOracleEvaluatedPatch = patchDiff;
      }

      if (decision.hasExecutionError) {
        const executionError = decision.executionErrors[0];
        iterationFailure = this.toFailure('EVALUATION', 'ORACLE_EXECUTION_FAILURE', executionError?.summary ?? 'Un oracle non ha completato correttamente l’esecuzione.', false, iteration, executionError?.oracle);
        iterations.push({
          iteration,
          patchDiff,
          patchHash,
          isApplicable: true,
          verification: verdict,
          telemetry: this.telemetryTracker.getSnapshot(),
          agentUsage: this.telemetryTracker.getIterationAgentUsage(),
          patchChanges: this.getPatchChanges(patchDiff),
          applyMode,
          fuzzyFallbackUsed: applyMode === 'FUZZY',
          failure: iterationFailure,
          cumulativeRemediations: this.getCumulativeRemediations(cumulativeRemediations),
          technicalAttempts
        });
        terminalFailure = iterationFailure;
        const rollbackFailure = await this.safeRollback(iteration);
        if (rollbackFailure) {
          terminalFailure = rollbackFailure;
        }

        terminalResolution = this.resolveTerminalResolution({
          failure: terminalFailure,
          decision,
          refinementBudgetExhausted: true
        });
        break;
      }

      if (decision.hasRequiredUnavailable) {
        iterations.push({
          iteration,
          patchDiff,
          patchHash,
          isApplicable: true,
          verification: verdict,
          telemetry: this.telemetryTracker.getSnapshot(),
          agentUsage: this.telemetryTracker.getIterationAgentUsage(),
          patchChanges: this.getPatchChanges(patchDiff),
          applyMode,
          fuzzyFallbackUsed: applyMode === 'FUZZY',
          cumulativeRemediations: this.getCumulativeRemediations(cumulativeRemediations),
          technicalAttempts
        });
        const rollbackFailure = await this.safeRollback(iteration);
        if (rollbackFailure) {
          terminalFailure = rollbackFailure;
        }
        terminalResolution = this.resolveTerminalResolution({
          ...(terminalFailure !== undefined
            ? { failure: terminalFailure }
            : {}),
          decision,
          refinementBudgetExhausted: true
        });
        break;
      }
      const currentSnapshot = this.telemetryTracker.getSnapshot();

      this.ssePublisher?.({
        type: 'TELEMETRY_UPDATE',
        payload: {
          promptTokens: currentSnapshot.promptTokens,
          completionTokens: currentSnapshot.completionTokens,
          tokenUsageAvailable: currentSnapshot.tokenUsageAvailable,
          durationMs: currentSnapshot.totalDurationMs
        }
      });

      if (decision.converged) {
        iterations.push({
          iteration,
          patchDiff,
          patchHash,
          isApplicable: true,
          verification: verdict,
          telemetry: this.telemetryTracker.getSnapshot(),
          agentUsage: this.telemetryTracker.getIterationAgentUsage(),
          patchChanges: this.getPatchChanges(patchDiff),
          applyMode,
          fuzzyFallbackUsed: applyMode === 'FUZZY',
          cumulativeRemediations: this.getCumulativeRemediations(cumulativeRemediations),
          technicalAttempts
        });

        const rollbackFailure = await this.safeRollback(iteration);
        if (rollbackFailure) {
          terminalFailure = rollbackFailure;
        }

        terminalResolution = this.resolveTerminalResolution({
          ...(terminalFailure !== undefined
            ? { failure: terminalFailure }
            : {}),
          decision,
          refinementBudgetExhausted: false
        });

        break;
      }

      if (decision.shouldRefine && iteration < this.limits.maxIterations) {
        this.publishPhase(iteration, 'REFINEMENT');
        const tReviewerCpu = this.telemetryTracker.startCpuMeasurement();
        const reviewerInvocationId = randomUUID();
        const reviewerUsageStart =
          this.telemetryTracker.getInvocationCount('REVIEWER');
        let reviewResult: Awaited<ReturnType<ReviewerAgent['review']>> | undefined;
        let reviewerFailure: ExecutionFailure | undefined;

        try {
          const buildSyntaxResult = verdict.oracleResults.find((result): result is OracleResult<'BUILD_SYNTAX'> => result.oracle === 'BUILD_SYNTAX');

          if (!buildSyntaxResult) {
            throw new Error(
              'Il verdetto non contiene il risultato BUILD_SYNTAX richiesto.'
            );
          }

          reviewResult = await this.reviewer.review({
            buildSyntax: buildSyntaxResult,
            sastFindings: verdict.sastFindings,
            testReport: verdict.testReport,
            flappingDetected,
            targetFiles: params.targetFiles,
            testFiles: params.testFiles,
            category: params.category
          });

          if (reviewResult === undefined) {
            throw new Error('Invariante interna violata: risultato Reviewer assente dopo una review completata');
          }

          if (reviewResult.reviewerMode !== 'LLM' && reviewResult.reviewerMode !== 'DETERMINISTIC_FALLBACK') {
            throw new Error(
              'Il Reviewer ha restituito una modalità di provenienza non valida.'
            );
          }

          if (reviewResult.reviewerMode === 'DETERMINISTIC_FALLBACK' && (
            reviewResult.fallbackReason === undefined ||
            reviewResult.fallbackReason.trim().length === 0
          )) {
            throw new Error(
              'Il Reviewer fallback non ha fornito fallbackReason.'
            );
          }
          if (
            reviewResult.reviewerMode === 'LLM' &&
            reviewResult.fallbackReason !== undefined
          ) {
            throw new Error(
              'Il Reviewer LLM non può dichiarare fallbackReason.'
            );
          }
        } catch (error: unknown) {
          reviewerFailure =
            this.toFailure(
              'REVIEW',
              'REVIEWER_FAILURE',
              error,
              false,
              iteration
            );
        } finally {
          this.telemetryTracker.recordOrchestrationCpu(tReviewerCpu);
        }

        if (reviewerFailure !== undefined || reviewResult === undefined) {
          const effectiveReviewerFailure = reviewerFailure ??
            this.toFailure(
              'REVIEW',
              'REVIEWER_FAILURE',
              'Invariante interna violata: risultato Reviewer assente dopo una review completata',
              false,
              iteration
            );
          this.recordReviewerInvocation(
            reviewerInvocationId,
            this.semanticIterations.length,
            reviewerUsageStart,
            'REVIEW_FAILURE',
            effectiveReviewerFailure
          );

          iterationFailure = effectiveReviewerFailure;
          terminalFailure = effectiveReviewerFailure;

          iterations.push({
            iteration,
            patchDiff,
            patchHash,
            isApplicable: true,
            verification: verdict,
            telemetry: this.telemetryTracker.getSnapshot(),
            agentUsage: this.telemetryTracker.getIterationAgentUsage(),
            patchChanges: this.getPatchChanges(patchDiff),
            applyMode,
            fuzzyFallbackUsed: applyMode === 'FUZZY',
            failure: effectiveReviewerFailure,
            cumulativeRemediations: this.getCumulativeRemediations(cumulativeRemediations),
            technicalAttempts
          });

          const rollbackFailure = await this.safeRollback(iteration);

          if (rollbackFailure) {
            terminalFailure = rollbackFailure;
          }

          this.refreshLatestIterationTelemetry(iterations);

          terminalResolution = this.resolveTerminalResolution({
            failure: terminalFailure,
            decision,
            refinementBudgetExhausted: true
          });

          break;
        }

        if (reviewResult.reviewerMode === 'DETERMINISTIC_FALLBACK') {
          this.recordReviewerInvocation(
            reviewerInvocationId,
            this.semanticIterations.length,
            reviewerUsageStart,
            'REVIEW_FAILURE',
            this.toFailure(
              'REVIEW',
              'REVIEWER_FAILURE',
              reviewResult.fallbackReason ?? 'Reviewer fallback without reason.',
              false,
              iteration
            )
          );
        } else {
          this.recordReviewerInvocation(
            reviewerInvocationId,
            this.semanticIterations.length,
            reviewerUsageStart,
            'REVIEW_COMPLETED'
          );
        }

        const {
          feedback,
          reviewerMode,
          fallbackReason
        } =
          reviewResult;

        const cumulativeSnapshot = this.mergeCumulativeRemediations(cumulativeRemediations, feedback, iteration);
        iterations.push({
          iteration,
          patchDiff,
          patchHash,
          isApplicable: true,
          verification: verdict,
          reviewerFeedback: feedback,
          reviewerMode,
          ...(fallbackReason !== undefined
            ? {
              fallbackReason
            }
            : {}),
          telemetry: this.telemetryTracker.getSnapshot(),
          agentUsage: this.telemetryTracker.getIterationAgentUsage(),
          patchChanges: this.getPatchChanges(patchDiff),
          applyMode,
          fuzzyFallbackUsed: applyMode === 'FUZZY',
          cumulativeRemediations: cumulativeSnapshot,
          technicalAttempts
        });

        const rollbackFailure = await this.safeRollback(iteration);
        if (rollbackFailure) {
          terminalFailure = rollbackFailure;
          this.refreshLatestIterationTelemetry(iterations);
          terminalResolution = this.resolveTerminalResolution({
            failure: terminalFailure,
            decision,
            refinementBudgetExhausted: true
          });
          break;
        }

        const tRefinementContext = this.telemetryTracker.startCpuMeasurement();
        let refinementContextFailure: ExecutionFailure | undefined;
        try {
          currentPayload = this.contextBuilder.buildRefinementPayload({
            iteration: iteration + 1,
            previousCandidatePatch: patchDiff,
            currentFeedback: feedback,
            cumulativeRemediations: cumulativeSnapshot,
            currentFailure: feedback.rootCauseSummary,
          });
        } catch (error: unknown) {
          refinementContextFailure = this.toFailure('REFINEMENT', 'REFINEMENT_CONTEXT_FAILURE', error, false, iteration);
        } finally {
          this.telemetryTracker.recordOrchestrationCpu(tRefinementContext);
        }
        if (refinementContextFailure) {
          terminalFailure = refinementContextFailure;
          this.refreshLatestIterationTelemetry(iterations);
          terminalResolution = this.resolveTerminalResolution({
            failure: terminalFailure,
            decision,
            refinementBudgetExhausted: true
          });

          break;
        }

        continue;
      }
      iterations.push({
        iteration,
        patchDiff,
        patchHash,
        isApplicable: true,
        verification: verdict,
        telemetry: this.telemetryTracker.getSnapshot(),
        agentUsage: this.telemetryTracker.getIterationAgentUsage(),
        patchChanges: this.getPatchChanges(patchDiff),
        applyMode,
        fuzzyFallbackUsed: applyMode === 'FUZZY',
        cumulativeRemediations: this.getCumulativeRemediations(cumulativeRemediations),
        technicalAttempts
      });

      const rollbackFailure = await this.safeRollback(iteration);
      if (rollbackFailure) {
        terminalFailure = rollbackFailure;
      }
      terminalResolution = this.resolveTerminalResolution({
        ...(terminalFailure !== undefined
          ? { failure: terminalFailure }
          : {}),
        decision,
        refinementBudgetExhausted:
          iteration >= this.limits.maxIterations
      });
      break;
    }
    const resolvedTerminalState = terminalResolution ?? this.resolveTerminalResolution({});
    const candidateVerified = iterations.at(-1)?.verification.verified === true;
    const autonomousRunSucceeded = candidateVerified && resolvedTerminalState.status === 'CONVERGED';
    if (autonomousRunSucceeded) {
      if (finalProvenanceIndex === undefined) {
        throw new Error('Provenance della patch verificata multi-agent non disponibile.');
      }
      const verifiedPatchHash = this.patchProvenances[finalProvenanceIndex]?.appliedPatchHash;
      if (verifiedPatchHash === null || verifiedPatchHash === undefined) {
        throw new Error('Hash della patch applicata verificata multi-agent non disponibile.');
      }
      this.updatePatchProvenance(
        finalProvenanceIndex,
        { finalAutonomousVerifiedPatchHash: verifiedPatchHash }
      );
    }

    const state: WorkbenchSessionState = {
      taskId: this.taskId,
      issueSpec: params.issueSpec,
      category: params.category,
      status: resolvedTerminalState.status,
      autonomousStatus: resolvedTerminalState.status,
      finalizationStatus: 'NOT_FINALIZED',
      candidateVerified,
      autonomousRunSucceeded,
      targetFiles: params.targetFiles,
      testFiles: params.testFiles,
      currentIteration: iterations.length,
      maxIterations: this.limits.maxIterations,
      iterations,
      finalPatch: iterations[iterations.length - 1]?.patchDiff,
      cumulativeTelemetry: this.telemetryTracker.getSnapshot(),
      ...(terminalFailure ? { failure: terminalFailure } : {}),
      ...(this.initialHead ? { initialHead: this.initialHead } : {}),
      ...(this.rollbackResult ? { rollbackResult: this.rollbackResult } : {}),
      terminationReason: describeTerminalState(resolvedTerminalState, terminalFailure)
    };

    return this.publishFinalState(state);
  }

  private refreshLatestIterationTelemetry(iterations: IterationRecord[]): void {
    const lastIndex = iterations.length - 1;

    if (lastIndex < 0) {
      return;
    }

    const current = iterations[lastIndex];

    if (!current) {
      return;
    }

    iterations[lastIndex] = {
      ...current,
      telemetry: this.telemetryTracker.getSnapshot(),
      agentUsage: this.telemetryTracker.getIterationAgentUsage()
    };
  }

  private createRemediationKey(remediation: TargetRemediation): string {
    const normalizedFile = remediation.file.replaceAll('\\', '/').trim().toLowerCase();
    const normalizedRule = remediation.relatedRuleId?.trim().toLowerCase() ?? '';
    const normalizedCorrection = remediation.mandatoryCorrection.trim().toLowerCase().replace(/\s+/g, ' ');

    return [
      normalizedFile,
      normalizedRule,
      normalizedCorrection
    ].join('|');
  }

  private mergeCumulativeRemediations(cumulativeRemediations: Map<string, CumulativeRemediation>, feedback: ReviewerFeedbackPayload, iteration: number): readonly CumulativeRemediation[] {
    for (const remediation of feedback.targetRemediations) {
      const key = this.createRemediationKey(remediation);
      const existing = cumulativeRemediations.get(key);
      if (existing) {
        cumulativeRemediations.set(key, {
          ...existing,
          remediation,
          lastObservedIteration: iteration,
          observationCount: existing.observationCount + 1
        });

        continue;
      }

      cumulativeRemediations.set(key, {
        key,
        remediation,
        firstObservedIteration: iteration,
        lastObservedIteration: iteration,
        observationCount: 1
      });
    }

    return this.getCumulativeRemediations(cumulativeRemediations);
  }

  private getCumulativeRemediations(cumulativeRemediations: ReadonlyMap<string, CumulativeRemediation>): readonly CumulativeRemediation[] {
    return [...cumulativeRemediations.values()].sort((left, right) => {
      if (left.firstObservedIteration !== right.firstObservedIteration) {
        return (left.firstObservedIteration - right.firstObservedIteration);
      }

      return left.key.localeCompare(right.key);
    });
  }

  private async evaluateAppliedPatch(
    params: InitialContextParams,
    patchDiff: string
  ): Promise<AppliedPatchEvaluation> {
    const tBuildCpu = this.telemetryTracker.startCpuMeasurement();

    let buildSyntax: OracleResult<'BUILD_SYNTAX'>;

    try {
      buildSyntax = await this.buildSyntaxOracle.evaluate({
        requiredFiles: [...new Set([
          ...params.targetFiles,
          ...parseFileDiffs(patchDiff).map((file) => file.file)
        ])],
        ...(params.buildOracleConfig !== undefined
          ? {
            config: params.buildOracleConfig
          }
          : {}),
        required: true
      });
    } finally {
      this.telemetryTracker.recordOrchestrationCpu(tBuildCpu);
    }

    this.unconfirmedCleanup ||= hasUnconfirmedCleanup(buildSyntax);
    assertBuildSyntaxResultInvariants(buildSyntax);
    this.telemetryTracker.recordOracleDuration(buildSyntax.durationMs);

    this.publishOracleProgress(
      'BUILD_SYNTAX',
      buildSyntax.status === 'PASS' ||
      buildSyntax.status === 'FAIL',
      buildSyntax.status === 'FAIL' ? 1 : 0
    );

    if (
      buildSyntax.status === 'FAIL' ||
      buildSyntax.status === 'EXECUTION_ERROR'
    ) {
      const blockedSemgrep:
        OracleResult<'SEMGREP'> = {
        oracle: 'SEMGREP',
        status: 'BLOCKED',
        required: true,
        durationMs: 0,
        summary: buildSyntax.status === 'FAIL'
          ? 'Semgrep non eseguito perché BUILD_SYNTAX ha rilevato un candidato sintatticamente invalido.'
          : 'Semgrep non eseguito perché BUILD_SYNTAX ha restituito un errore di esecuzione.',
        blockedBy: 'BUILD_SYNTAX',
        blockedReason:
          buildSyntax.summary,
        evidence: {
          findings: [],
          scannedFiles: []
        }
      };

      const blockedFunctionalTest =
        createBlockedFunctionalTestResult(
          'BUILD_SYNTAX',
          buildSyntax.summary,
          buildSyntax.status === 'FAIL'
            ? 'Test funzionali non eseguiti perché BUILD_SYNTAX ha rilevato un candidato sintatticamente invalido.'
            : 'Test funzionali non eseguiti perché BUILD_SYNTAX ha restituito un errore di esecuzione.'
        );

      return {
        oracleResults: [
          buildSyntax,
          blockedSemgrep,
          blockedFunctionalTest
        ],
        buildSyntax,
        semgrep: blockedSemgrep,
        functionalTest:
          blockedFunctionalTest
      };
    }

    const tSemgrepCpu = this.telemetryTracker.startCpuMeasurement();

    let semgrep: OracleResult<'SEMGREP'>;

    try {
      semgrep = await this.semgrep.evaluate({
        targetFiles: params.targetFiles,
        patchDiff,
        category: params.category,
        required: true
      });
    } finally {
      this.telemetryTracker.recordOrchestrationCpu(tSemgrepCpu);
    }
    this.unconfirmedCleanup ||= hasUnconfirmedCleanup(semgrep);
    assertSemgrepResultInvariants(semgrep);
    this.telemetryTracker.recordOracleDuration(semgrep.durationMs);

    this.publishOracleProgress(
      'SEMGREP',
      semgrep.status === 'PASS' ||
      semgrep.status === 'FAIL',
      semgrep.evidence.findings.length
    );

    if (semgrep.status === 'EXECUTION_ERROR') {
      const blockedFunctionalTest =
        createBlockedFunctionalTestResult(
          'SEMGREP',
          semgrep.summary,
          'Test funzionali non eseguiti perché SEMGREP ha restituito un errore di esecuzione.'
        );

      return {
        oracleResults: [
          buildSyntax,
          semgrep,
          blockedFunctionalTest
        ],
        buildSyntax,
        semgrep,
        functionalTest: blockedFunctionalTest
      };
    }

    const tFunctionalCpu = this.telemetryTracker.startCpuMeasurement();

    let functionalTest: OracleResult<'FUNCTIONAL_TEST'>;

    try {
      functionalTest = await this.testHarness.evaluate({
        ...(params.functionalTestOracleConfig !== undefined
          ? {
            config: params.functionalTestOracleConfig
          }
          : {}),
        required: true
      });
    } finally {
      this.telemetryTracker.recordOrchestrationCpu(tFunctionalCpu);
    }
    this.unconfirmedCleanup ||= hasUnconfirmedCleanup(functionalTest);
    assertFunctionalTestResultInvariants(functionalTest);
    this.telemetryTracker.recordOracleDuration(functionalTest.durationMs);

    this.publishOracleProgress(
      'TEST_HARNESS',
      functionalTest.status === 'PASS' ||
      functionalTest.status === 'FAIL',
      functionalTest.evidence.report.failedTests
    );

    const oracleResults: readonly OracleResult[] = [
      buildSyntax,
      semgrep,
      functionalTest
    ];

    return {
      oracleResults,
      buildSyntax,
      semgrep,
      functionalTest
    };
  }

  private async evaluateApplicabilityWithProvenance(
    patchDiff: string,
    patchScope: PatchScope,
    onStructureValidated?: (validation: PatchStructureValidation) => void
  ): Promise<{
    readonly result: OracleResult<'APPLICABILITY'>;
    readonly structuralViolations:
      PatchProvenanceV5['structuralViolations'];
  }> {
    const gitManagerWithStructure = this.gitManager as GitManager & {
      evaluateApplicabilityWithStructure?: (
        unifiedDiff: string,
        scope: PatchScope,
        required: boolean,
        onValidated?: (validation: PatchStructureValidation) => void
      ) => Promise<{
        readonly result: OracleResult<'APPLICABILITY'>;
        readonly structuralViolations:
          PatchProvenanceV5['structuralViolations'];
      }>;
    };
    if (gitManagerWithStructure.evaluateApplicabilityWithStructure) {
      return gitManagerWithStructure.evaluateApplicabilityWithStructure(
        patchDiff,
        patchScope,
        true,
        onStructureValidated
      );
    }

    const validation = validatePatchStructure(patchDiff);
    onStructureValidated?.(validation);
    const result = await this.gitManager.evaluateApplicability(
      patchDiff,
      patchScope,
      true
    );
    return {
      result,
      structuralViolations: validation.violations
    };
  }

  private createPatchProvenance(
    rawPatch: string,
    rawPatchHash: string,
    structuralViolations: PatchProvenanceV5['structuralViolations'],
    normalizedPatch: string | null,
    normalizedPatchHash: string | null,
    applyMode: PatchApplyMode,
    normalization: PatchProvenanceV5['normalization'] =
      normalizedPatch === null ? 'NONE' : 'SOURCE_GROUNDED_REPAIR'
  ): PatchProvenanceV5 {
    return Object.freeze({
      rawPatch,
      rawPatchHash,
      normalizedPatch,
      normalizedPatchHash,
      normalization,
      structuralViolations: Object.freeze([...structuralViolations]),
      appliedPatch: null,
      appliedPatchHash: null,
      applyMode,
      finalAutonomousVerifiedPatchHash: null,
      humanOverride: null
    });
  }

  private recordPatchProvenance(
    provenance: PatchProvenanceV5
  ): number {
    this.patchProvenances.push(provenance);
    return this.patchProvenances.length - 1;
  }

  private updatePatchProvenance(
    index: number,
    update: Partial<PatchProvenanceV5>
  ): void {
    const existing = this.patchProvenances[index];
    if (existing === undefined) {
      throw new Error(
        `Patch provenance record ${index} non trovato.`
      );
    }
    this.patchProvenances[index] = Object.freeze({
      ...existing,
      ...update,
      structuralViolations: Object.freeze([
        ...(update.structuralViolations ?? existing.structuralViolations)
      ])
    });
  }

  private getNormalizationKind(
    violations: PatchProvenanceV5['structuralViolations']
  ): PatchNormalizationKindV1 {
    return violations.length > 0 &&
      violations.every(
        (violation) => violation.code === 'HUNK_COUNT_MISMATCH'
      )
      ? 'HUNK_COUNT_RECOUNT'
      : 'SOURCE_GROUNDED_REPAIR';
  }

  private async evaluateTechnicalGate(
    patch: string,
    scope: PatchScope,
    invocation: CoderInvocationStart,
    provenanceIndex: number,
    sequence: 1 | 2,
    onValidated?: (validation: PatchStructureValidation) => void
  ): Promise<Awaited<ReturnType<RefinementFSM['evaluateApplicabilityWithProvenance']>>> {
    let structuralViolations: PatchProvenanceV5['structuralViolations'] = [];
    const observation = {
      evaluationId: randomUUID(),
      technicalAttempt: invocation.technicalAttempt,
      sequence,
      representation: sequence === 1 ? 'RAW' as const : 'NORMALIZED' as const,
      patchHash: this.gitManager.computePatchHash(patch)
    };
    const recordFailure = (failure: ExecutionFailure): void => {
      this.technicalAttempts.push({
        technicalAttempt: invocation.technicalAttempt,
        semanticIterationTarget: invocation.semanticIterationTarget,
        coderInvocationId: invocation.invocationId,
        outcome: 'ORACLE_EXECUTION_ERROR',
        candidateOrdinal: null,
        error: failure
      });
      this.gateFailureProvenance.set(invocation.technicalAttempt, provenanceIndex);
    };
    let evaluated: Awaited<ReturnType<RefinementFSM['evaluateApplicabilityWithProvenance']>>;
    try {
      evaluated = await this.evaluateApplicabilityWithProvenance(
        patch, scope, (validation) => {
          structuralViolations = validation.violations;
          this.updatePatchProvenance(provenanceIndex, { structuralViolations });
          onValidated?.(validation);
        }
      );
    } catch (error: unknown) {
      const failure = this.toFailure(
        'PATCH_VALIDATION', 'ORACLE_EXECUTION_FAILURE', error, false,
        invocation.semanticIterationTarget, 'APPLICABILITY'
      );
      this.technicalGateObservations.push({
        ...observation, structuralViolations, result: null, error: failure
      });
      recordFailure(failure);
      throw error;
    }
    this.technicalGateObservations.push({
      ...observation,
      structuralViolations: evaluated.structuralViolations,
      result: evaluated.result
    });
    if (evaluated.result.status === 'EXECUTION_ERROR') {
      recordFailure(this.toFailure(
        'PATCH_VALIDATION', 'ORACLE_EXECUTION_FAILURE', evaluated.result.summary,
        false, invocation.semanticIterationTarget, 'APPLICABILITY'
      ));
    }
    return evaluated;
  }

  private async evaluateTechnicalCandidate(
    rawPatch: string,
    patchScope: PatchScope,
    invocation: CoderInvocationStart
  ): Promise<ApplicablePatchGeneration> {
    let rawPatchHash: string;
    try {
      rawPatchHash = this.gitManager.computePatchHash(rawPatch);
    } catch (error: unknown) {
      throw new TechnicalGateHashError(error);
    }

    let structuralViolations:
      PatchProvenanceV5['structuralViolations'] = [];
    const provenanceIndex = this.recordPatchProvenance(
      this.createPatchProvenance(
        rawPatch, rawPatchHash, [], null, null, 'NOT_APPLICABLE'
      )
    );
    let applicability: OracleResult<'APPLICABILITY'>;
    const tFirstApplicability = this.telemetryTracker.startCpuMeasurement();
    try {
      const evaluated = await this.evaluateTechnicalGate(
        rawPatch,
        patchScope,
        invocation,
        provenanceIndex,
        1,
        (validation) => {
          structuralViolations = validation.violations;
        }
      );
      applicability = evaluated.result;
      structuralViolations = evaluated.structuralViolations;
    } catch (error: unknown) {
      throw new TechnicalGateOracleError(error);
    } finally {
      this.telemetryTracker.recordOrchestrationCpu(tFirstApplicability);
    }
    assertApplicabilityResultInvariants(applicability);
    this.telemetryTracker.recordOracleDuration(applicability.durationMs);

    let normalizedPatch: string | null = null;
    let normalizedPatchHash: string | null = null;
    let selectedPatch = rawPatch;
    let selectedPatchHash = rawPatchHash;
    this.updatePatchProvenance(provenanceIndex, {
      structuralViolations,
      applyMode: applicability.status === 'PASS'
          ? applicability.evidence.applyMode
          : 'NOT_APPLICABLE'
    });

    if (applicability.status === 'FAIL') {
      const tNormalization = this.telemetryTracker.startCpuMeasurement();
      try {
        normalizedPatch = await this.gitManager.normalizeRejectedPatch(
          rawPatch,
          patchScope
        );
      } catch (error: unknown) {
        this.recordRejectedCandidate(invocation, {
          rawPatch,
          rawPatchHash,
          structuralViolations,
          normalizedPatch: null,
          normalizedPatchHash: null,
          patchDiff: rawPatch,
          patchHash: rawPatchHash,
          applicability,
          technicalAttempts: 1,
          provenanceIndex,
          coderInvocationId: invocation.invocationId,
          technicalAttempt: invocation.technicalAttempt,
          semanticIterationTarget: invocation.semanticIterationTarget
        });
        throw new TechnicalGateNormalizationError(error);
      } finally {
        this.telemetryTracker.recordOrchestrationCpu(tNormalization);
      }
      if (normalizedPatch !== null) {
        try {
          normalizedPatchHash = this.gitManager.computePatchHash(normalizedPatch);
        } catch (error: unknown) {
          throw new TechnicalGateHashError(error);
        }
        selectedPatch = normalizedPatch;
        selectedPatchHash = normalizedPatchHash;
        this.updatePatchProvenance(
          provenanceIndex,
          {
            normalizedPatch,
            normalizedPatchHash,
            normalization: this.getNormalizationKind(structuralViolations)
          }
        );

        const tNormalizedApplicability = this.telemetryTracker.startCpuMeasurement();
        let normalizedEvaluation:
          Awaited<ReturnType<RefinementFSM['evaluateApplicabilityWithProvenance']>>;
        try {
          normalizedEvaluation = await this.evaluateTechnicalGate(
            normalizedPatch,
            patchScope,
            invocation,
            provenanceIndex,
            2
          );
        } catch (error: unknown) {
          throw new TechnicalGateOracleError(error);
        } finally {
          this.telemetryTracker.recordOrchestrationCpu(tNormalizedApplicability);
        }
        applicability = normalizedEvaluation.result;
        assertApplicabilityResultInvariants(applicability);
        this.telemetryTracker.recordOracleDuration(applicability.durationMs);
        structuralViolations = normalizedEvaluation.structuralViolations;
        this.updatePatchProvenance(
          provenanceIndex,
          {
            structuralViolations,
            applyMode: applicability.status === 'PASS'
              ? applicability.evidence.applyMode
              : 'NOT_APPLICABLE'
          }
        );
      }
    }

    return {
      rawPatch,
      rawPatchHash,
      structuralViolations,
      normalizedPatch,
      normalizedPatchHash,
      patchDiff: selectedPatch,
      patchHash: selectedPatchHash,
      applicability,
      technicalAttempts: 1,
      provenanceIndex,
      coderInvocationId: invocation.invocationId,
      technicalAttempt: invocation.technicalAttempt,
      semanticIterationTarget: invocation.semanticIterationTarget
    };
  }

  private async applySelectedPatch(
    candidate: ApplicablePatchGeneration,
    patchScope: PatchScope,
    expectedMode: Exclude<PatchApplyMode, 'NOT_APPLICABLE'>
  ): Promise<PatchApplyMode> {
    try {
      const applyMode = await this.gitManager.applyPatch(
        candidate.patchDiff,
        patchScope,
        expectedMode
      );
      this.updatePatchProvenance(
        candidate.provenanceIndex,
        {
          appliedPatch: candidate.patchDiff,
          appliedPatchHash: this.gitManager.computePatchHash(candidate.patchDiff),
          applyMode
        }
      );
      return applyMode;
    } catch (error: unknown) {
      this.updatePatchProvenance(
        candidate.provenanceIndex,
        { applyMode: 'NOT_APPLICABLE' }
      );
      throw error;
    }
  }

  private async generateApplicablePatch(
    semanticPayload: string,
    params: InitialContextParams,
    patchScope: PatchScope,
    semanticIteration: number,
    remainingTechnicalAttempts: number,
    onTechnicalAttempt: () => CoderInvocationStart
  ): Promise<ApplicablePatchGeneration> {
    let generationPayload = semanticPayload;
    let lastCandidate: ApplicablePatchGeneration | undefined;
    for (let technicalAttempt = 1; technicalAttempt <= remainingTechnicalAttempts; technicalAttempt++) {
      const tCodeCpu = this.telemetryTracker.startCpuMeasurement();
      const invocation = onTechnicalAttempt();
      let rawPatch: string;
      try {
        rawPatch = await this.coder.generatePatch(generationPayload, params.targetFiles, params.testFiles, params.category);
      } catch (error: unknown) {
        const category = this.classifyTypedCoderFailure(error);
        if (category === null) {
          this.addMaterializationBlocker(
            'Coder invocation failed without a StoredRunV5 model/extraction failure category.'
          );
          throw error;
        }
        const failure = this.toFailure(
          'INSPECTION',
          category,
          error,
          false,
          semanticIteration
        );
        this.recordCoderInvocation(
          invocation,
          category === 'DIFF_EXTRACTION_FAILURE'
            ? 'EXTRACTION_FAILURE'
            : 'MODEL_FAILURE',
          failure
        );
        throw new CoderPatchGenerationError(this.errorMessage(error), category);
      } finally {
        this.telemetryTracker.recordOrchestrationCpu(tCodeCpu);
      }
      this.recordCoderInvocation(
        invocation,
        'CANDIDATE_EXTRACTED'
      );
      console.log(`[Iteration ${semanticIteration}, technical attempt ${technicalAttempt}] GENERATED PATCH:\n${rawPatch}`);
      try {
        lastCandidate = await this.evaluateTechnicalCandidate(
          rawPatch,
          patchScope,
          invocation
        );
      } catch (error: unknown) {
        if (!(error instanceof TechnicalGateNormalizationError) &&
            !(error instanceof TechnicalGateOracleError)) {
          this.addMaterializationBlocker(
            'Applicability evaluation did not produce the CandidateV5 outcome required for this Coder invocation.'
          );
        }
        throw error;
      }
      lastCandidate = {
        ...lastCandidate,
        technicalAttempts: technicalAttempt
      };
      console.info(`[Iteration ${semanticIteration}, technical attempt ${technicalAttempt}] Candidate applicability: ${lastCandidate.applicability.status}.`);
      if (lastCandidate.applicability.status !== 'FAIL') {
        return lastCandidate;
      }
      this.recordRejectedCandidate(invocation, lastCandidate);
      if (technicalAttempt < remainingTechnicalAttempts) {
        generationPayload = this.contextBuilder.buildTechnicalRetryPayload(semanticPayload, lastCandidate.patchDiff, lastCandidate.applicability.summary, technicalAttempt + 1);
        console.warn(`[Iteration ${semanticIteration}] Applicability FAIL. Retry tecnico ${technicalAttempt + 1}/ ${remainingTechnicalAttempts}.`);
      }
    }
    if (!lastCandidate) {
      throw new Error('La generazione della patch non ha prodotto un risultato di Applicability.');
    }
    return lastCandidate;
  }


  private createVerificationVerdict(applicability: OracleResult<'APPLICABILITY'>, evaluation: AppliedPatchEvaluation): {
    readonly verdict: VerificationVerdict;
    readonly decision: OracleDecision;
  } {
    const oracleResults: readonly OracleResult[] = [
      applicability,
      ...evaluation.oracleResults
    ];

    const decision = decideOracleResults(
      oracleResults,
      DEFAULT_ORACLE_PROFILE
    );

    const verdict: VerificationVerdict = {
      verified: decision.converged,
      oracleResults,
      sastFindings: evaluation.semgrep.evidence.findings,
      semgrepDurationMs: evaluation.semgrep.durationMs,
      testReport: evaluation.functionalTest.evidence.report
    };

    assertVerificationVerdictInvariants(
      verdict,
      DEFAULT_ORACLE_PROFILE,
      true
    );

    return {
      verdict,
      decision
    };
  }

  private publishPhase(iteration: number, state: 'INSPECTION' | 'EVALUATION' | 'REFINEMENT'): void {
    this.ssePublisher?.({
      type: 'PHASE_TRANSITION',
      payload: {
        iteration,
        state
      }
    });
  }

  private publishOracleProgress(tool: | 'BUILD_SYNTAX' | 'SEMGREP' | 'TEST_HARNESS', completed: boolean, findingsCount: number): void {
    this.ssePublisher?.({
      type: 'ORACLE_PROGRESS',
      payload: {
        tool,
        completed,
        findingsCount
      }
    });
  }

  private validateApplicabilityRequirement(
    applicability: OracleResult<'APPLICABILITY'>,
    iteration: number
  ): ExecutionFailure | null {
    const expectedRequired =
      DEFAULT_ORACLE_PROFILE.requirements.APPLICABILITY ===
      'REQUIRED';

    if (applicability.required === expectedRequired) {
      return null;
    }

    return this.toFailure(
      'PATCH_VALIDATION',
      'ORACLE_INVARIANT_FAILURE',
      `Il risultato APPLICABILITY dichiara required=${applicability.required}, ` +
      `ma il profilo ${DEFAULT_ORACLE_PROFILE.id} richiede ` +
      `required=${expectedRequired}.`,
      false,
      iteration,
      'APPLICABILITY'
    );
  }

  private describeOracleInvariantViolation(decision: OracleDecision): string {
    const details: string[] = [];

    if (decision.missingRequiredOracles.length > 0) {
      details.push(
        `oracle obbligatori mancanti: ${decision.missingRequiredOracles.join(', ')
        }`
      );
    }

    if (decision.duplicateOracles.length > 0) {
      details.push(
        `risultati oracle duplicati: ${decision.duplicateOracles.join(', ')
        }`
      );
    }

    if (decision.requirementMismatches.length > 0) {
      details.push(
        `required incoerente con il profilo ${DEFAULT_ORACLE_PROFILE.id
        }: ${decision.requirementMismatches.join(', ')}`
      );
    }

    return details.length > 0
      ? `Violazione delle invarianti oracle: ${details.join('; ')}.`
      : 'Violazione non specificata delle invarianti oracle.';
  }

  private resolveTerminalResolution(params: {
    readonly failure?: ExecutionFailure;
    readonly decision?: OracleDecision;
    readonly refinementBudgetExhausted?: boolean;
    readonly requiredOracleUnavailable?: boolean;
  }): TerminalStateResolution {
    return resolveTerminalState({
      ...(params.failure !== undefined
        ? { failure: params.failure }
        : {}),
      ...(params.decision !== undefined
        ? { decision: params.decision }
        : {}),
      ...(params.refinementBudgetExhausted !== undefined
        ? {
          refinementBudgetExhausted:
            params.refinementBudgetExhausted
        }
        : {}),
      ...(params.requiredOracleUnavailable !== undefined
        ? {
          requiredOracleUnavailable:
            params.requiredOracleUnavailable
        }
        : {})
    });
  }

  private classifyTypedCoderFailure(error: unknown):
    | 'DIFF_EXTRACTION_FAILURE'
    | 'MODEL_GENERATION_FAILURE'
    | null {
    if (
      error instanceof CoderOutputExtractionError
    ) {
      return 'DIFF_EXTRACTION_FAILURE';
    }

    if (
      error instanceof CoderModelInvocationError
    ) {
      return 'MODEL_GENERATION_FAILURE';
    }

    return null;
  }

  private errorMessage(error: unknown): string {
    return error instanceof Error ? error.message : String(error);
  }

  private toFailure(
    phase: ExecutionPhase,
    category: ExecutionErrorCategory,
    error: unknown,
    recoverable: boolean,
    iteration?: number,
    oracle?: OracleName
  ): ExecutionFailure {
    const base: ExecutionFailure = {
      phase,
      category,
      message: this.errorMessage(error),
      originalErrorName: error instanceof Error ? error.name : 'UnknownError',
      recoverable,
    };
    return {
      ...base,
      ...(iteration !== undefined ? { iteration } : {}),
      ...(oracle ? { oracle } : {})
    };
  }

  private async initializeTransaction(iteration: number): Promise<ExecutionFailure | null> {
    this.initialHead = undefined;
    this.unconfirmedCleanup = false;
    this.rollbackResult = undefined;
    this.patchProvenances = [];
    try {
      const initialHead = await this.gitManager.getHead();
      this.initialHead = initialHead;
      await this.gitManager.assertWorkingTreeClean();
      return null;
    } catch (error: unknown) {
      const failure = this.toFailure('INITIALIZATION', 'INFRASTRUCTURE_FAILURE', error, false, iteration);
      console.error('[RefinementFSM] Impossibile inizializzare la transazione Git:', failure);
      return failure;
    }
  }

  private async safeRollback(iteration?: number): Promise<ExecutionFailure | null> {
    if (this.unconfirmedCleanup) {
      this.rollbackResult = undefined;
      return this.toFailure('ROLLBACK', 'INFRASTRUCTURE_FAILURE', rollbackNotAttempted, false, iteration);
    }
    const tRollback = this.telemetryTracker.startCpuMeasurement();
    try {
      if (!this.initialHead) {
        const failure = this.toFailure('ROLLBACK', 'ROLLBACK_FAILURE', 'Rollback impossibile: initial HEAD non registrato.', false, iteration);
        console.error('[RefinementFSM] Errore durante il rollback:', failure);
        return failure;
      }
      const rollbackResult = await this.gitManager.rollback(this.initialHead);
      this.rollbackResult = rollbackResult;
      if (rollbackResult.status === 'FAILED') {
        const failure = this.toFailure('ROLLBACK', 'ROLLBACK_FAILURE', rollbackResult.message ?? 'Il rollback Git non ha ripristinato completamente il repository.', false, iteration);
        console.error('[RefinementFSM] Rollback incompleto:', { failure, rollbackResult });
        return failure;
      }
      return null;
    } catch (error: unknown) {
      const failure = this.toFailure('ROLLBACK', 'ROLLBACK_FAILURE', error, false, iteration);
      console.error('[RefinementFSM] Errore imprevisto durante il rollback:', failure);
      return failure;
    } finally {
      this.telemetryTracker.recordOrchestrationCpu(tRollback);
    }
  }

  private createFailureState(
    params: InitialContextParams,
    failure: ExecutionFailure,
    iterations: readonly IterationRecord[],
    maxIterations?: number,
    finalPatch?: string
  ): WorkbenchSessionState {
    const terminalResolution =
      this.resolveTerminalResolution({
        failure,
        refinementBudgetExhausted: true
      });

    const candidateVerified = iterations.at(-1)?.verification.verified === true;
    const autonomousRunSucceeded = candidateVerified && terminalResolution.status === 'CONVERGED';

    return {
      taskId: this.taskId,
      issueSpec: params.issueSpec,
      category: params.category,
      status: terminalResolution.status,
      autonomousStatus: terminalResolution.status,
      candidateVerified,
      autonomousRunSucceeded,
      finalizationStatus: 'NOT_FINALIZED',
      targetFiles: params.targetFiles,
      testFiles: params.testFiles,
      currentIteration: iterations.length,
      maxIterations:
        maxIterations ??
        this.limits.maxIterations,
      iterations,
      ...(finalPatch
        ? { finalPatch }
        : {}),
      cumulativeTelemetry:
        this.telemetryTracker.getSnapshot(),
      ...(this.initialHead
        ? { initialHead: this.initialHead }
        : {}),
      ...(this.rollbackResult
        ? { rollbackResult: this.rollbackResult }
        : {}),
      failure,
      terminationReason:
        describeTerminalState(terminalResolution, failure)
    };
  }

  private publishFinalState(state: WorkbenchSessionState): WorkbenchSessionState {
    assertWorkbenchSessionInvariants(state, DEFAULT_ORACLE_PROFILE);
    this.ssePublisher?.({
      type: 'ITERATION_COMPLETE',
      payload: state
    });

    return state;
  }

  private createEmptyVerdict(
    testName = 'DryRunFailure',
    message =
      'Patch Application Failure: patch application failed.'
  ): VerificationVerdict {
    return {
      verified: false,
      oracleResults: [],
      sastFindings: [],
      testReport: {
        oracleStatus: 'NOT_AVAILABLE',
        command: null,
        args: [],
        cwd: null,
        timeoutMs: null,
        envAllowList: [],
        oracleFilesExecuted: [],
        implicitDiscoveryUsed: false,
        expectedExitPolicy: null,
        exitCode: null,
        suitePassed: false,
        timedOut: false,
        oracleFailed: false,
        totalTests: 0,
        passedTests: 0,
        failedTests: 0,
        skippedTests: 0,
        xfailedTests: 0,
        xpassedTests: 0,
        errorTests: 0,
        passRate: 0,
        durationMs: 0,
        failureDetails: [
          {
            testName,
            assertionMessage: message,
            stackTrace:
              'La patch non ha superato il gate di applicabilità.'
          }
        ],
        stdout: '',
        stderr: '',
        rawStdout: '',
        rawStderr: '',
        stdoutTruncated: false,
        stderrTruncated: false,
        executionDurationMs: 0
      }
    };
  }

  private getPatchChanges(patchDiff: string): {
    addedLines: number;
    deletedLines: number;
  } {
    let addedLines = 0;
    let deletedLines = 0;

    for (
      const line of patchDiff.split(/\r?\n/)
    ) {
      if (
        line.startsWith('+++') || line.startsWith('---')
      ) {
        continue;
      }

      if (line.startsWith('+')) {
        addedLines++;
      }

      if (line.startsWith('-')) {
        deletedLines++;
      }
    }

    return {
      addedLines,
      deletedLines
    };
  }
}
