import { createHash } from 'node:crypto';
import type {
    ExperimentCategory,
    ExperimentModelConfig,
    ExperimentMode,
    ExperimentSemgrepConfig
} from './analytics.js';
import type {
    AgentUsage,
    ExecutionFailure,
    OracleEvidenceMap,
    OracleName,
    OracleRequirement,
    OracleStatus,
    OracleResult,
    FunctionalTestOracleConfig,
    WorkbenchSessionState
} from './domain.js';
import type { BuildOracleConfig } from '../inference/BuildOracleConfig.js';
import type { SemgrepProfile } from '../verification/SemgrepProfile.js';
import type { PatchApplyMode } from '../git/GitManager.js';
import type { PatchStructureViolation } from '../git/UnifiedDiff.js';
import type { BuildEvidenceV1 } from '../verification/BuildEvidence.js';

export type JsonValue =
    | null
    | boolean
    | number
    | string
    | readonly JsonValue[]
    | { readonly [key: string]: JsonValue };

export type SemanticIterationTarget = number;

export interface FixtureIdentityV5 {
    readonly fixtureId: string;
    readonly fixtureVersion: string;
    readonly taskId: string;
    readonly category: ExperimentCategory;
    readonly targetFiles: readonly string[];
    readonly testFiles: readonly string[];
    readonly issueSpec: string;
    readonly contentHash: string;
}

export interface FixtureSnapshotV5 {
    readonly fixtureId: string;
    readonly fixtureVersion: string;
    readonly manifest: JsonValue;
    readonly contentHash: string;
}

export interface RuntimeIdentityV5 {
    readonly runtime: string;
    readonly identityObserved: boolean;
}

export interface OracleRequirementsV5 {
    readonly APPLICABILITY: OracleRequirement;
    readonly BUILD_SYNTAX: OracleRequirement;
    readonly SEMGREP: OracleRequirement;
    readonly FUNCTIONAL_TEST: OracleRequirement;
}

export interface ExperimentProfileV5 {
    readonly oracleProfileId: string;
    readonly promptProfileId: string;
    readonly semgrepProfile: SemgrepProfile;
    readonly oracleRequirements: OracleRequirementsV5;
    readonly buildOracleConfig: BuildOracleConfig;
    readonly functionalTestOracleConfig: FunctionalTestOracleConfig;
    readonly semgrepConfig: ExperimentSemgrepConfig;
    readonly modelConfig: ExperimentModelConfig;
    readonly runtimeIdentity: RuntimeIdentityV5;
    readonly fixture: FixtureIdentityV5;
    readonly limits: {
        readonly maxTechnicalAttempts: number;
        readonly semanticIterationTarget: number;
    };
    readonly configFingerprintPayload: ConfigFingerprintPayloadV1;
    readonly configFingerprint: string;
}

export interface ConfigFingerprintPayloadV1 {
    readonly fixtureId: string;
    readonly fixtureVersion: string;
    readonly fixtureContentHash: string;
    readonly oracleProfileId: string;
    readonly promptProfileId: string;
    readonly semgrepProfileId: string;
    readonly semgrepProfileConfigs: readonly string[];
    readonly oracleRequirements: OracleRequirementsV5;
    readonly buildOracleConfig: JsonValue;
    readonly functionalTestOracleConfig: JsonValue;
    readonly semgrepConfig: JsonValue;
    readonly modelConfig: ExperimentModelConfig;
    readonly runtimeIdentity: RuntimeIdentityV5;
    readonly maxTechnicalAttempts: number;
}

export type CoderInvocationOutcomeV5 =
    | 'CANDIDATE_EXTRACTED'
    | 'MODEL_FAILURE'
    | 'EXTRACTION_FAILURE';

export interface CoderInvocationV5 {
    readonly invocationId: string;
    readonly semanticIterationTarget: SemanticIterationTarget;
    readonly attempt: number;
    readonly invocationObserved: boolean;
    readonly outcome: CoderInvocationOutcomeV5;
    readonly error?: ExecutionFailure;
    readonly usage: AgentUsage;
}

export interface TechnicalAttemptV5 {
    readonly technicalAttempt: number;
    readonly semanticIterationTarget: SemanticIterationTarget;
    readonly coderInvocationId: string;
    readonly outcome:
        | 'MODEL_FAILURE'
        | 'EXTRACTION_FAILURE'
        | 'CANDIDATE_REJECTED'
        | 'CANDIDATE_APPLIED'
        | 'ORACLE_EXECUTION_ERROR';
    readonly candidateOrdinal: number | null;
    readonly error?: ExecutionFailure;
    readonly patch?: PatchProvenanceV5;
    readonly rejection?: {
        readonly stage: 'PRE_APPLY_POLICY';
        readonly previousCandidateOrdinal: number;
    };
}

export interface TechnicalGateObservationV5 {
    readonly evaluationId: string;
    readonly technicalAttempt: number;
    readonly sequence: 1 | 2;
    readonly representation: 'RAW' | 'NORMALIZED';
    readonly patchHash: string;
    readonly structuralViolations: readonly PatchStructureViolation[];
    readonly result: OracleResult<'APPLICABILITY'> | null;
    readonly error?: ExecutionFailure;
}

export type PatchNormalizationKindV1 =
    | 'NONE'
    | 'HUNK_COUNT_RECOUNT'
    | 'SOURCE_GROUNDED_REPAIR';

export interface PatchProvenanceV5 {
    readonly rawPatch: string;
    readonly rawPatchHash: string;
    readonly normalizedPatch: string | null;
    readonly normalizedPatchHash: string | null;
    readonly normalization: PatchNormalizationKindV1;
    readonly structuralViolations: readonly PatchStructureViolation[];
    readonly appliedPatch: string | null;
    readonly appliedPatchHash: string | null;
    readonly applyMode: PatchApplyMode;
    readonly finalAutonomousVerifiedPatchHash: string | null;
    readonly humanOverride: {
        readonly patch: string;
        readonly patchHash: string;
    } | null;
}

export interface CandidateV5 {
    readonly candidateOrdinal: number;
    readonly semanticIterationTarget: SemanticIterationTarget;
    readonly coderInvocationId: string;
    readonly applicability: {
        readonly status: 'PASS' | 'FAIL';
        readonly reason: string | null;
    };
    readonly patch: PatchProvenanceV5;
}

export interface OracleObservationV5 {
    readonly buildEvidence?: BuildEvidenceV1;
    readonly oracle: OracleName;
    readonly required: boolean;
    readonly status: OracleStatus;
    readonly executionObserved: boolean;
    readonly metricsObserved: boolean;
    readonly durationMs: number;
    readonly evidence: OracleEvidenceMap[OracleName] | null;
    readonly buildCoverage?: {
        readonly status: 'OBSERVED' | 'NOT_AVAILABLE';
        readonly proof: 'PROJECT_WIDE' | 'FILE_MANIFEST' | null;
        readonly coveredFiles: readonly string[];
        readonly requiredFiles: readonly string[];
        readonly manifestHash: string | null;
    };
    readonly blockedBy: OracleName | null;
    readonly blockedReason: string | null;
}

export interface OracleDecisionV5 {
    readonly valid: boolean;
    readonly converged: boolean;
    readonly shouldRefine: boolean;
    readonly hasExecutionError: boolean;
    readonly hasRequiredUnavailable: boolean;
    readonly hasInvariantViolation: boolean;
    readonly hasBlockedResults: boolean;
    readonly missingRequiredOracles: readonly OracleName[];
    readonly duplicateOracles: readonly OracleName[];
    readonly requirementMismatches: readonly OracleName[];
    readonly requiredFailureOracles: readonly OracleName[];
    readonly requiredExecutionErrorOracles: readonly OracleName[];
    readonly requiredUnavailableOracles: readonly OracleName[];
    readonly blockedOracles: readonly OracleName[];
}

export interface SemanticIterationV5 {
    readonly semanticIteration: number;
    readonly semanticIterationTarget: SemanticIterationTarget;
    readonly candidateOrdinal: number;
    readonly oracleObservations: readonly OracleObservationV5[];
    readonly decision: OracleDecisionV5;
    readonly verifiedIteration: number | null;
}

export interface ReviewerInvocationV5 {
    readonly invocationId: string;
    readonly semanticIteration: number;
    readonly candidateOrdinal: number;
    readonly usage: AgentUsage;
    readonly outcome: 'REVIEW_COMPLETED' | 'REVIEW_FAILURE';
    readonly error?: ExecutionFailure;
}

export interface ReplicationIdentityV5 {
    readonly experimentId: string;
    readonly replicateId: string;
    readonly blockId: string;
    readonly treatmentOrder: number;
}

export interface HumanFinalizationV5 {
    readonly owner: 'HUMAN';
    readonly baseCommitHash: string;
    readonly patch: string;
    readonly patchHash: string;
    readonly verification: readonly OracleResult[];
    readonly commitHash: string;
}

export interface StoredRunV5 {
    readonly schemaVersion: 5;
    readonly observationVersion?: 1;
    readonly technicalGateObservations?: readonly TechnicalGateObservationV5[];
    readonly humanFinalization?: HumanFinalizationV5;
    readonly metadata: {
        readonly runId: string;
        readonly taskId: string;
        readonly category: ExperimentCategory;
        readonly mode: ExperimentMode;
        readonly timestamp: string;
        readonly status:
            | 'CONVERGED'
            | 'UNRESOLVED'
            | 'FAILED'
            | 'INFRASTRUCTURE_ERROR';
        readonly inferenceTimeoutMs: number;
    };
    readonly experimentProfile: ExperimentProfileV5;
    readonly fixtureSnapshot: FixtureSnapshotV5;
    readonly replication: ReplicationIdentityV5;
    readonly coderInvocations: readonly CoderInvocationV5[];
    readonly technicalAttempts: readonly TechnicalAttemptV5[];
    readonly candidates: readonly CandidateV5[];
    readonly semanticIterations: readonly SemanticIterationV5[];
    readonly reviewerInvocations: readonly ReviewerInvocationV5[];
    readonly session: WorkbenchSessionState;
}

export const PATCH_HASH_V1 = (
    patch: string
): string => createHash('sha256')
    .update(patch.replace(/\r\n/g, '\n').trim(), 'utf8')
    .digest('hex');

const canonicalize = (
    value: unknown,
    propertyPath: string
): string => {
    if (value === null) {
        return 'null';
    }
    if (typeof value === 'string' || typeof value === 'boolean') {
        return JSON.stringify(value);
    }
    if (typeof value === 'number') {
        if (!Number.isFinite(value)) {
            throw new TypeError(`${propertyPath} must be finite.`);
        }
        return JSON.stringify(value);
    }
    if (Array.isArray(value)) {
        return `[${value.map((item, index) =>
            canonicalize(item, `${propertyPath}[${index}]`)
        ).join(',')}]`;
    }
    if (typeof value !== 'object') {
        throw new TypeError(`${propertyPath} is not JSON-compatible.`);
    }
    const record = value as Record<string, unknown>;
    const keys = Object.keys(record).sort();
    return `{${keys.map((key) => {
        const item = record[key];
        if (item === undefined) {
            throw new TypeError(`${propertyPath}.${key} must not be undefined.`);
        }
        return `${JSON.stringify(key)}:${canonicalize(item, `${propertyPath}.${key}`)}`;
    }).join(',')}}`;
};

export const canonicalJsonV1 = (
    value: unknown
): string => canonicalize(value, 'payload');

export const CONFIG_FINGERPRINT_V1 = (
    payload: ConfigFingerprintPayloadV1
): string => createHash('sha256')
    .update(canonicalJsonV1({
        fixtureId: payload.fixtureId,
        fixtureVersion: payload.fixtureVersion,
        fixtureContentHash: payload.fixtureContentHash,
        oracleProfileId: payload.oracleProfileId,
        promptProfileId: payload.promptProfileId,
        semgrepProfileId: payload.semgrepProfileId,
        semgrepProfileConfigs: payload.semgrepProfileConfigs,
        oracleRequirements: payload.oracleRequirements,
        buildOracleConfig: payload.buildOracleConfig,
        functionalTestOracleConfig: payload.functionalTestOracleConfig,
        semgrepConfig: payload.semgrepConfig,
        modelConfig: payload.modelConfig,
        runtimeIdentity: payload.runtimeIdentity,
        maxTechnicalAttempts: payload.maxTechnicalAttempts
    }), 'utf8')
    .digest('hex');

export const normalizeFingerprintPathV1 = (
    value: string
): string => value.replace(/\\/g, '/');
