import { z } from 'zod';
import { createFixtureIdentity } from '../experiments/FixtureIdentity.js';
import {
    DEFAULT_PROMPT_PROFILE
} from '../inference/PromptProfile.js';
import type {
    ExperimentMetadata,
    ExperimentModelConfig,
    ExperimentProfile,
    StoredRunV2,
    StoredRunV3,
    StoredRunV4
} from '../types/analytics.js';
import type {
    AgentUsage,
    ComputationalTelemetry,
    OracleName,
    WorkbenchSessionState
} from '../types/domain.js';
import {
    CONFIG_FINGERPRINT_V1,
    canonicalJsonV1,
    PATCH_HASH_V1,
    normalizeFingerprintPathV1
} from '../types/experimentV5.js';
import type {
    OracleObservationV5,
    SemanticIterationV5,
    StoredRunV5
} from '../types/experimentV5.js';
import { parseFileDiffs } from '../git/UnifiedDiff.js';
import {
    buildOracleConfigSchema,
    functionalTestOracleConfigSchema
} from '../inference/BuildOracleConfig.js';
import {
    DEFAULT_ORACLE_PROFILE,
    decideOracleResults
} from '../verification/OracleDecision.js';
import {
    DEFAULT_SEMGREP_PROFILE
} from '../verification/SemgrepProfile.js';
import {
    assertWorkbenchSessionInvariants,
    assertApplicabilityResultInvariants,
    assertBuildSyntaxResultInvariants,
    assertFunctionalTestResultInvariants,
    assertSemgrepResultInvariants,
    VerificationInvariantError
} from '../verification/VerificationInvariants.js';
import {
    buildEvidenceSchema,
    buildManifestHash,
    observeBuildEvidence
} from '../verification/BuildEvidence.js';

type PersistableExperimentRun =
    StoredRunV2 |
    StoredRunV3 |
    StoredRunV4;

export class ArtifactPersistenceInvariantError
    extends Error {

    constructor(
        message: string,
        readonly invariant:
            string
    ) {
        super(message);

        this.name =
            'ArtifactPersistenceInvariantError';
    }
}

export const assertStoredRunV2PersistenceInvariants = (
    run: StoredRunV2
): void => {
    assertSchemaVersionV2(
        run
    );

    assertStoredRunPersistenceInvariants(
        run
    );

    assertNoNonFiniteNumbers(
        run,
        'artifact'
    );
};

export const assertStoredRunV3PersistenceInvariants = (
    run: StoredRunV3
): void => {
    assertSchemaVersionV3(
        run
    );

    assertStoredRunPersistenceInvariants(
        run
    );

    assertFixtureIssueSpecProvenance(
        run
    );

    assertNoNonFiniteNumbers(
        run,
        'artifact'
    );
};

export const assertStoredRunV4PersistenceInvariants = (
    run: StoredRunV4
): void => {
    assertSchemaVersionV4(run);

    assertStoredRunPersistenceInvariants(run);

    assertFixtureIssueSpecProvenance(run);

    assertTestSources(run);

    assertNoNonFiniteNumbers(
        run,
        'artifact'
    );
};

export const assertStoredRunV5Invariants = (
    run: StoredRunV5
): void => {
    assertV5(
        run.schemaVersion === 5,
        'SCHEMA_VERSION',
        'Il validator V5 accetta soltanto artifact schemaVersion 5.'
    );
    assertV5(
        run.metadata.runId.trim().length > 0 &&
        V5_TERMINAL_STATUSES.includes(run.metadata.status) &&
        (run.metadata.mode === 'BASELINE' ||
            run.metadata.mode === 'MULTI_AGENT') &&
        (run.metadata.category === 'REPAIR' ||
            run.metadata.category === 'CREATE') &&
        run.metadata.taskId === run.experimentProfile.fixture.taskId &&
        run.metadata.taskId === run.session.taskId &&
        run.metadata.category === run.experimentProfile.fixture.category &&
        run.metadata.category === run.session.category &&
        run.metadata.status === run.session.status,
        'RUN_IDENTITY',
        'metadata, fixture e session devono avere identità coerenti.'
    );
    assertV5(
        run.metadata.timestamp.trim().length > 0 &&
        Number.isFinite(Date.parse(run.metadata.timestamp)),
        'TIMESTAMP',
        'metadata.timestamp deve essere una data valida.'
    );
    assertV5(
        run.session.runId === run.metadata.runId,
        'SESSION_RUN_ID_REQUIRED',
        'session.runId deve coincidere con metadata.runId.'
    );

    const profile = run.experimentProfile;
    const fixture = profile.fixture;
    const snapshot = run.fixtureSnapshot;
    assertV5(
        fixture.fixtureId === snapshot.fixtureId &&
        fixture.fixtureVersion === snapshot.fixtureVersion &&
        fixture.contentHash === snapshot.contentHash,
        'FIXTURE_SNAPSHOT_MISMATCH',
        'fixtureSnapshot deve corrispondere all’identità fixture dichiarata.'
    );
    assertV5(
        isSha256(fixture.contentHash) &&
        isSha256(snapshot.contentHash),
        'FIXTURE_CONTENT_HASH',
        'fixture contentHash deve essere uno SHA-256 esadecimale lowercase.'
    );
    assertV5(
        fixture.targetFiles.every((file) => isNormalizedRelativePath(file)) &&
        fixture.testFiles.every((file) => isNormalizedRelativePath(file)) &&
        fixture.fixtureVersion.trim().length > 0 &&
        fixture.fixtureId.trim().length > 0 &&
        fixture.taskId.trim().length > 0 &&
        new Set(fixture.targetFiles).size === fixture.targetFiles.length &&
        new Set(fixture.testFiles).size === fixture.testFiles.length,
        'FIXTURE_PATHS',
        'I path fixture devono essere relativi, normalizzati e senza duplicati.'
    );
    assertV5(
        profile.limits.maxTechnicalAttempts >= 1 &&
        Number.isInteger(profile.limits.maxTechnicalAttempts) &&
        profile.limits.semanticIterationTarget >= 1 &&
        Number.isInteger(profile.limits.semanticIterationTarget),
        'EXPERIMENT_LIMITS',
        'I limiti V5 devono essere interi positivi.'
    );
    assertV5(
        profile.configFingerprint ===
            computeV5ConfigFingerprint(profile.configFingerprintPayload),
        'CONFIG_FINGERPRINT',
        'configFingerprint non corrisponde al payload CONFIG_FINGERPRINT_V1.'
    );
    const parsedBuildConfig =
        buildOracleConfigSchema.safeParse(profile.buildOracleConfig);
    const parsedFunctionalTestConfig =
        functionalTestOracleConfigSchema.safeParse(
            profile.functionalTestOracleConfig
        );
    assertV5(
        parsedBuildConfig.success &&
        canonicalJsonForInvariant(parsedBuildConfig.data) ===
            canonicalJsonForInvariant(profile.buildOracleConfig) &&
        parsedFunctionalTestConfig.success &&
        canonicalJsonForInvariant(parsedFunctionalTestConfig.data) ===
            canonicalJsonForInvariant(profile.functionalTestOracleConfig),
        'ORACLE_CONFIGURATION',
        'Le configurazioni Build e Functional Test devono essere valide e canoniche.'
    );
    assertV5(
        profile.configFingerprintPayload.fixtureId === fixture.fixtureId &&
        profile.configFingerprintPayload.fixtureVersion === fixture.fixtureVersion &&
        profile.configFingerprintPayload.fixtureContentHash === fixture.contentHash &&
        profile.configFingerprintPayload.oracleProfileId === profile.oracleProfileId &&
        profile.configFingerprintPayload.promptProfileId === profile.promptProfileId &&
        profile.configFingerprintPayload.semgrepProfileId === profile.semgrepProfile.id &&
        canonicalJsonForInvariant(
            profile.configFingerprintPayload.semgrepProfileConfigs
        ) === canonicalJsonForInvariant(profile.semgrepProfile.configs) &&
        profile.configFingerprintPayload.maxTechnicalAttempts ===
            profile.limits.maxTechnicalAttempts &&
        canonicalJsonForInvariant(
            profile.configFingerprintPayload.oracleRequirements
        ) === canonicalJsonForInvariant(profile.oracleRequirements) &&
        canonicalJsonForInvariant(
            profile.configFingerprintPayload.buildOracleConfig
        ) === canonicalJsonForInvariant(profile.buildOracleConfig) &&
        canonicalJsonForInvariant(
            profile.configFingerprintPayload.functionalTestOracleConfig
        ) === canonicalJsonForInvariant(profile.functionalTestOracleConfig) &&
        canonicalJsonForInvariant(
            profile.configFingerprintPayload.semgrepConfig
        ) === canonicalJsonForInvariant(profile.semgrepConfig) &&
        canonicalJsonForInvariant(
            profile.configFingerprintPayload.modelConfig
        ) === canonicalJsonForInvariant(profile.modelConfig) &&
        canonicalJsonForInvariant(
            profile.configFingerprintPayload.runtimeIdentity
        ) === canonicalJsonForInvariant(profile.runtimeIdentity),
        'CONFIG_FINGERPRINT_PAYLOAD',
        'Il payload fingerprint deve riflettere il profilo e i limiti persistiti.'
    );
    assertV5(
        run.metadata.inferenceTimeoutMs === profile.modelConfig.inferenceTimeoutMs &&
        profile.runtimeIdentity.runtime.trim().length > 0 &&
        profile.oracleProfileId.trim().length > 0 &&
        profile.promptProfileId.trim().length > 0 &&
        profile.semgrepProfile.id.trim().length > 0 &&
        profile.semgrepProfile.configs.length > 0 &&
        profile.semgrepProfile.configs.every((config) => config.trim().length > 0) &&
        profile.semgrepConfig.command.trim().length > 0 &&
        Number.isInteger(profile.semgrepConfig.timeoutMs) &&
        profile.semgrepConfig.timeoutMs > 0 &&
        canonicalJsonV1(snapshot.manifest).length > 0 &&
        V5_ORACLE_ORDER.every((oracle) =>
            profile.oracleRequirements[oracle] === 'REQUIRED' ||
            profile.oracleRequirements[oracle] === 'OPTIONAL'
        ) &&
        isNormalizedRelativePath(profile.buildOracleConfig.cwd ?? '.', true) &&
        isNormalizedRelativePath(profile.functionalTestOracleConfig.cwd, true) &&
        profile.functionalTestOracleConfig.oracleFiles.every(
            (file) => isNormalizedRelativePath(file)
        ),
        'PROFILE_CONFIGURATION',
        'Timeout e path di configurazione devono essere normalizzati e coerenti.'
    );
    assertV5(
        run.replication.experimentId.trim().length > 0 &&
        run.replication.replicateId.trim().length > 0 &&
        run.replication.blockId.trim().length > 0 &&
        Number.isInteger(run.replication.treatmentOrder) &&
        run.replication.treatmentOrder > 0,
        'REPLICATION_IDENTITY',
        'experimentId, replicateId, blockId e treatmentOrder sono obbligatori.'
    );

    assertV5(
        (run.observationVersion === undefined &&
            run.humanFinalization === undefined &&
            run.technicalGateObservations === undefined &&
            run.technicalAttempts.every((attempt) =>
                attempt.patch === undefined && attempt.rejection === undefined) &&
            run.semanticIterations.every((iteration) =>
                iteration.oracleObservations.every((observation) =>
                    observation.buildEvidence === undefined &&
                    (observation.evidence === null ||
                        !('buildEvidence' in observation.evidence))
                )
            )) ||
        (run.observationVersion === 1 && Array.isArray(run.technicalGateObservations)),
        'OBSERVATION_VERSION',
        'Le osservazioni amended richiedono observationVersion 1 e una lista esplicita di gate observations.'
    );
    assertV5CounterAndProvenance(run);
    if (run.observationVersion === 1) {
        const manifest = z.object({
            issueSpec: z.string(),
            targetSources: z.record(z.string(), z.string()),
            testSources: z.record(z.string(), z.string())
        }).strict().safeParse(snapshot.manifest);
        assertV5(
            manifest.success &&
            manifest.data.issueSpec === fixture.issueSpec &&
            manifest.data.issueSpec === run.session.issueSpec &&
            canonicalJsonForInvariant(Object.keys(manifest.data.targetSources).sort()) ===
                canonicalJsonForInvariant([...fixture.targetFiles].sort()) &&
            canonicalJsonForInvariant(Object.keys(manifest.data.testSources).sort()) ===
                canonicalJsonForInvariant([...fixture.testFiles].sort()) &&
            createFixtureIdentity({
                category: fixture.category,
                ...manifest.data
            }) === fixture.contentHash,
            'FIXTURE_SNAPSHOT_CONTENT',
            'Lo snapshot amended deve conservare i sorgenti iniziali e corrispondere alla fixture dichiarata.'
        );
        assertV5TechnicalGateObservations(run);
    }
    assertV5SemanticIterations(run);
    assertV5ReviewerInvocations(run);
    assertV5SessionSummary(run);
    assertV5HumanFinalization(run);
    assertNoNonFiniteNumbers(run, 'artifact');
    assertNoStrategyIdentifier(run, 'artifact');
};

export const isStoredRunV5 = (
    value: unknown
): value is StoredRunV5 => {
    if (!isObjectRecord(value) || value.schemaVersion !== 5) {
        return false;
    }

    try {
        assertStoredRunV5Invariants(value as unknown as StoredRunV5);
        return true;
    } catch {
        return false;
    }
};

export const parseStoredRunV5 = (
    value: unknown
): StoredRunV5 => {
    if (!isObjectRecord(value) || value.schemaVersion !== 5) {
        throw new ArtifactPersistenceInvariantError(
            'Artifact non appartenente allo schema V5.',
            'SCHEMA_V5'
        );
    }

    try {
        assertStoredRunV5Invariants(value as unknown as StoredRunV5);
        return value as unknown as StoredRunV5;
    } catch (error) {
        if (error instanceof ArtifactPersistenceInvariantError) {
            throw error;
        }
        if (error instanceof TypeError) {
            throw new ArtifactPersistenceInvariantError(
                `Artifact V5 strutturalmente non valido: ${error.message}`,
                'SCHEMA_V5'
            );
        }
        throw error;
    }
};

const V5_ORACLE_ORDER: readonly OracleName[] = [
    'APPLICABILITY',
    'BUILD_SYNTAX',
    'SEMGREP',
    'FUNCTIONAL_TEST'
];
const V5_TERMINAL_STATUSES = [
    'CONVERGED',
    'UNRESOLVED',
    'FAILED',
    'INFRASTRUCTURE_ERROR'
] as const;

const assertV5CounterAndProvenance = (
    run: StoredRunV5
): void => {
    const invocationById = new Map(
        run.coderInvocations.map((invocation) => [
            invocation.invocationId,
            invocation
        ])
    );
    assertV5(
        invocationById.size === run.coderInvocations.length &&
        run.coderInvocations.every((invocation) =>
            invocation.invocationId.trim().length > 0
        ),
        'CODER_INVOCATION_ID',
        'Ogni coder invocation deve avere un identificatore univoco.'
    );

    const lastAttemptByTarget = new Map<number, number>();
    let lastSemanticTarget = 0;
    for (const invocation of run.coderInvocations) {
        assertV5(
            invocation.semanticIterationTarget >= lastSemanticTarget,
            'CODER_TARGET_ORDER',
            'Coder invocations devono avanzare in ordine di target semantico.'
        );
        lastSemanticTarget = invocation.semanticIterationTarget;
        const previousAttempt =
            lastAttemptByTarget.get(invocation.semanticIterationTarget) ?? 0;
        assertV5(
            Number.isInteger(invocation.semanticIterationTarget) &&
            invocation.semanticIterationTarget >= 1 &&
            invocation.semanticIterationTarget <=
                run.experimentProfile.limits.semanticIterationTarget &&
            (run.metadata.mode !== 'BASELINE' ||
                invocation.semanticIterationTarget === 1) &&
            invocation.attempt === previousAttempt + 1,
            'CODER_ATTEMPT_SEQUENCE',
            'Gli attempt del coder devono ripartire da 1 e crescere per target semantico.'
        );
        lastAttemptByTarget.set(
            invocation.semanticIterationTarget,
            invocation.attempt
        );
        assertV5(
            isValidAgentUsage(invocation.usage),
            'CODER_USAGE',
            'Ogni invocation deve conservare usage valido.'
        );
        if (invocation.outcome === 'CANDIDATE_EXTRACTED') {
            assertV5(
                invocation.error === undefined &&
                invocation.invocationObserved,
                'CODER_INVOCATION_OUTCOME',
                'Un candidato estratto richiede invocation osservata e nessun errore.'
            );
        } else {
            assertV5(
                invocation.error !== undefined &&
                (invocation.outcome !== 'EXTRACTION_FAILURE' ||
                    invocation.invocationObserved),
                'CODER_INVOCATION_ERROR',
                'MODEL_FAILURE ed EXTRACTION_FAILURE devono avere errore coerente.'
            );
            if (invocation.outcome === 'MODEL_FAILURE') {
                assertV5(
                    invocation.error?.category === 'MODEL_GENERATION_FAILURE' ||
                    invocation.error?.category === 'INFRASTRUCTURE_FAILURE',
                    'MODEL_FAILURE_CATEGORY',
                    'MODEL_FAILURE deve avere una categoria model/infrastructure.'
                );
            } else {
                assertV5(
                    invocation.error?.category === 'DIFF_EXTRACTION_FAILURE',
                    'EXTRACTION_FAILURE_CATEGORY',
                    'EXTRACTION_FAILURE deve usare DIFF_EXTRACTION_FAILURE.'
                );
            }
        }
    }

    assertV5(
        run.technicalAttempts.length <=
            run.experimentProfile.limits.maxTechnicalAttempts,
        'TECHNICAL_ATTEMPT_BUDGET',
        'Gli attempt tecnici superano il budget comune dichiarato.'
    );
    const attemptByInvocation = new Map<string, number>();
    const candidateOrdinalSet = new Set<number>();
    for (const [index, attempt] of run.technicalAttempts.entries()) {
        assertV5(
            attempt.technicalAttempt === index + 1 &&
            Number.isInteger(attempt.technicalAttempt) &&
            attempt.technicalAttempt > 0,
            'TECHNICAL_ATTEMPT_SEQUENCE',
            'Gli attempt tecnici devono essere contigui da 1.'
        );
        const invocation = invocationById.get(attempt.coderInvocationId);
        assertV5(
            invocation !== undefined &&
            invocation.semanticIterationTarget === attempt.semanticIterationTarget &&
            !attemptByInvocation.has(attempt.coderInvocationId),
            'TECHNICAL_ATTEMPT_INVOCATION',
            'Ogni attempt tecnico deve riferire un’unica invocation coerente.'
        );
        attemptByInvocation.set(attempt.coderInvocationId, attempt.technicalAttempt);
        if (attempt.outcome === 'MODEL_FAILURE' ||
            attempt.outcome === 'EXTRACTION_FAILURE') {
            assertV5(
                attempt.candidateOrdinal === null &&
                attempt.outcome === invocation?.outcome &&
                attempt.error !== undefined &&
                canonicalJsonForInvariant(attempt.error) ===
                    canonicalJsonForInvariant(invocation?.error),
                'FAILED_ATTEMPT_CANDIDATE',
                'Gli errori model/extraction non devono creare candidati.'
            );
        } else if (attempt.candidateOrdinal === null &&
            run.observationVersion === 1 &&
            attempt.outcome === 'ORACLE_EXECUTION_ERROR') {
            assertV5(
                invocation?.outcome === 'CANDIDATE_EXTRACTED' &&
                attempt.patch !== undefined,
                'GATE_ATTEMPT_PROVENANCE',
                'Un gate attempt senza candidate richiede invocation estratta e provenance reale.'
            );
        } else {
            assertV5(
                attempt.candidateOrdinal !== null &&
                Number.isInteger(attempt.candidateOrdinal) &&
                attempt.candidateOrdinal > 0,
                'ATTEMPT_CANDIDATE_REQUIRED',
                'Un attempt con candidato deve riferire un ordinal positivo.'
            );
            candidateOrdinalSet.add(attempt.candidateOrdinal);
            assertV5(
                invocation?.outcome === 'CANDIDATE_EXTRACTED' &&
                (
                    attempt.outcome !== 'CANDIDATE_APPLIED' ||
                    attempt.error === undefined
                ),
                'ATTEMPT_CANDIDATE_INVOCATION',
                'Un candidate attempt deve provenire da una risposta estraibile.'
            );
        }
        assertV5(
            attempt.patch === undefined ||
                (run.observationVersion === 1 &&
                    attempt.candidateOrdinal === null &&
                    attempt.outcome === 'ORACLE_EXECUTION_ERROR'),
            'ATTEMPT_PATCH_OWNER',
            'La provenance su attempt è riservata al gate senza candidate.'
        );
        if (attempt.rejection !== undefined) {
            assertV5(
                run.observationVersion === 1 &&
                run.metadata.mode === 'MULTI_AGENT' &&
                z.object({
                    stage: z.literal('PRE_APPLY_POLICY'),
                    previousCandidateOrdinal: z.number().int().positive()
                }).strict().safeParse(attempt.rejection).success &&
                attempt.outcome === 'CANDIDATE_REJECTED' &&
                attempt.candidateOrdinal !== null &&
                attempt.error?.phase === 'REFINEMENT' &&
                attempt.error.category === 'REFINEMENT_STAGNATION' &&
                typeof attempt.error.recoverable === 'boolean' &&
                attempt.error.message.trim().length > 0,
                'PRE_APPLY_REJECTION',
                'La rejection di policy richiede un candidato reale e la failure di stagnation osservata.'
            );
        }
        if (attempt.outcome === 'CANDIDATE_REJECTED') {
            assertV5(
                attempt.error !== undefined &&
                (
                    attempt.error.category === 'PATCH_NOT_APPLICABLE' ||
                    attempt.error.category === 'PATCH_SCOPE_FAILURE' ||
                    attempt.error.category === 'PATCH_APPLICATION_FAILURE' ||
                    (attempt.error.category === 'REFINEMENT_STAGNATION' &&
                        attempt.rejection !== undefined)
                ),
                'CANDIDATE_REJECTION_ERROR',
                'CANDIDATE_REJECTED deve conservare l’errore di applicabilità.'
            );
        } else if (attempt.outcome === 'ORACLE_EXECUTION_ERROR') {
            assertV5(
                attempt.error !== undefined &&
                (
                    attempt.error.category === 'ORACLE_EXECUTION_FAILURE' ||
                    attempt.error.category === 'ORACLE_INVARIANT_FAILURE'
                ),
                'ORACLE_ATTEMPT_ERROR',
                'ORACLE_EXECUTION_ERROR deve conservare l’errore oracle.'
            );
        } else if (attempt.outcome === 'CANDIDATE_APPLIED') {
            assertV5(
                attempt.error === undefined,
                'APPLIED_ATTEMPT_ERROR',
                'CANDIDATE_APPLIED non deve contenere un errore.'
            );
        }
    }
    assertV5(
        attemptByInvocation.size === run.coderInvocations.length,
        'INVOCATION_ATTEMPT_CARDINALITY',
        'Ogni coder invocation deve avere un technical attempt.'
    );

    assertV5(
        run.candidates.length === candidateOrdinalSet.size &&
        run.candidates.every((candidate, index) =>
            candidate.candidateOrdinal === index + 1 &&
            candidateOrdinalSet.has(candidate.candidateOrdinal)
        ),
        'CANDIDATE_ORDINAL_SEQUENCE',
        'I candidate ordinal devono essere univoci e contigui da 1.'
    );
    const candidatesByOrdinal = new Map(
        run.candidates.map((candidate) => [
            candidate.candidateOrdinal,
            candidate
        ])
    );
    for (const attempt of run.technicalAttempts) {
        if (attempt.candidateOrdinal === null) {
            continue;
        }
        const candidate = candidatesByOrdinal.get(attempt.candidateOrdinal);
        assertV5(
            candidate !== undefined &&
            candidate.coderInvocationId === attempt.coderInvocationId &&
            candidate.semanticIterationTarget === attempt.semanticIterationTarget &&
            (
                attempt.outcome === 'CANDIDATE_REJECTED' &&
                attempt.error?.category !== 'PATCH_APPLICATION_FAILURE' &&
                attempt.rejection === undefined
                    ? candidate.applicability.status === 'FAIL'
                    : candidate.applicability.status === 'PASS'
            ),
            'CANDIDATE_ATTEMPT_LINK',
            'Il candidate e il technical attempt devono avere esiti coerenti.'
        );
    }

    for (const candidate of run.candidates) {
        const patch = candidate.patch;
        assertV5(
            patch.rawPatch.trim().length > 0 &&
            PATCH_HASH_V1(patch.rawPatch) === patch.rawPatchHash,
            'RAW_PATCH_HASH',
            'rawPatchHash non corrisponde alla patch grezza.'
        );
        if (patch.normalization === 'NONE') {
            assertV5(
                patch.normalizedPatch === null &&
                patch.normalizedPatchHash === null,
                'NORMALIZED_PATCH_NONE',
                'NONE non deve produrre una patch normalizzata.'
            );
            assertV5(
                patch.appliedPatch === null ||
                    patch.appliedPatch === patch.rawPatch,
                'PATCH_PROVENANCE_CHAIN',
                'Senza normalizzazione, la patch applicata deve coincidere con quella grezza.'
            );
        } else {
            assertV5(
                patch.normalization === 'HUNK_COUNT_RECOUNT' ||
                    patch.normalization === 'SOURCE_GROUNDED_REPAIR',
                'PATCH_NORMALIZATION_KIND',
                'normalization deve essere un valore PATCH_NORMALIZATION_V1.'
            );
            assertV5(
                patch.normalizedPatch !== null &&
                patch.normalizedPatchHash !== null &&
                PATCH_HASH_V1(patch.normalizedPatch) === patch.normalizedPatchHash,
                'NORMALIZED_PATCH_HASH',
                'La patch normalizzata deve avere un hash corrispondente.'
            );
            assertV5(
                patch.appliedPatch === null ||
                    patch.appliedPatch === patch.normalizedPatch,
                'PATCH_PROVENANCE_CHAIN',
                'La patch applicata deve coincidere con quella normalizzata.'
            );
        }
        if (patch.normalization !== 'NONE') {
            assertV5(
                !patch.structuralViolations.some((violation) =>
                    violation.code === 'NO_OP_CHANGE_GROUP' ||
                    violation.code === 'NO_CHANGES'
                ),
                'FORBIDDEN_PATCH_NORMALIZATION',
                'Una patch no-op non può essere normalizzata.'
            );
        }
        if (candidate.applicability.status === 'FAIL') {
            assertV5(
                candidate.applicability.reason !== null &&
                candidate.applicability.reason.trim().length > 0 &&
                candidate.patch.applyMode === 'NOT_APPLICABLE' &&
                candidate.patch.appliedPatch === null &&
                candidate.patch.appliedPatchHash === null &&
                candidate.patch.finalAutonomousVerifiedPatchHash === null,
                'REJECTED_CANDIDATE_PATCH',
                'Un candidato non applicabile non può dichiarare una patch applicata.'
            );
        } else if (run.technicalAttempts.some((attempt) =>
            attempt.candidateOrdinal === candidate.candidateOrdinal &&
            attempt.rejection !== undefined
        )) {
            const attempt = run.technicalAttempts.find(
                (entry) => entry.candidateOrdinal === candidate.candidateOrdinal
            )!;
            const previous = candidatesByOrdinal.get(attempt.rejection!.previousCandidateOrdinal);
            const selectedHash = patch.normalizedPatchHash ?? patch.rawPatchHash;
            const previousSemantic = run.semanticIterations.find(
                (iteration) => iteration.candidateOrdinal === previous?.candidateOrdinal
            );
            const policyEvent = run.session.iterations.find((iteration) =>
                iteration.failure?.category === 'REFINEMENT_STAGNATION' &&
                canonicalJsonForInvariant(iteration.failure) === canonicalJsonForInvariant(attempt.error) &&
                iteration.patchHash === selectedHash
            );
            const isTerminalRejection = run.session.failure !== undefined &&
                canonicalJsonForInvariant(run.session.failure) === canonicalJsonForInvariant(attempt.error);
            assertV5(
                candidate.applicability.status === 'PASS' &&
                candidate.applicability.reason === null &&
                (patch.applyMode === 'GIT' || patch.applyMode === 'FUZZY') &&
                patch.appliedPatch === null && patch.appliedPatchHash === null &&
                patch.finalAutonomousVerifiedPatchHash === null &&
                patch.structuralViolations.length === 0 &&
                patch.humanOverride === null &&
                previous !== undefined &&
                previous.candidateOrdinal < candidate.candidateOrdinal &&
                previous.patch.appliedPatchHash === selectedHash &&
                previousSemantic?.decision.shouldRefine === true &&
                !run.semanticIterations.some(
                    (iteration) => iteration.candidateOrdinal === candidate.candidateOrdinal
                ) &&
                policyEvent?.isApplicable === true &&
                policyEvent.applyMode === patch.applyMode &&
                policyEvent.verification.verified === false &&
                policyEvent.reviewerMode === 'ORCHESTRATOR' &&
                policyEvent.reviewerFeedback?.flappingDetected === true &&
                policyEvent.reviewerFeedback.targetRemediations.length > 0 &&
                ((attempt.error?.recoverable === true && !isTerminalRejection) ||
                    (run.metadata.status === 'UNRESOLVED' &&
                        isTerminalRejection &&
                        run.session.terminationReason?.includes(attempt.error!.message) === true)),
                'PRE_APPLY_POLICY_EVIDENCE',
                'Pre-apply policy richiede patch ripetuta, feedback e rejection osservati, senza apply o verifica semantica.'
            );
        } else if (run.technicalAttempts.some((attempt) =>
            attempt.candidateOrdinal === candidate.candidateOrdinal &&
            attempt.outcome === 'CANDIDATE_REJECTED' &&
            attempt.error?.category === 'PATCH_APPLICATION_FAILURE'
        )) {
            const attempt = run.technicalAttempts.find(
                (entry) => entry.candidateOrdinal === candidate.candidateOrdinal
            );
            const selectedFiles = parseFileDiffs(patch.normalizedPatch ?? patch.rawPatch)
                .map((file) => normalizeFingerprintPathV1(file.file));
            const allowedFiles = new Set([
                ...run.experimentProfile.fixture.targetFiles,
                ...run.experimentProfile.fixture.testFiles
            ]);
            assertV5(
                candidate.applicability.status === 'PASS' &&
                candidate.applicability.reason === null &&
                patch.applyMode === 'NOT_APPLICABLE' &&
                patch.appliedPatch === null &&
                patch.appliedPatchHash === null &&
                patch.finalAutonomousVerifiedPatchHash === null &&
                patch.structuralViolations.length === 0 &&
                selectedFiles.length > 0 &&
                selectedFiles.every((file) => allowedFiles.has(file)) &&
                attempt?.error?.phase === 'PATCH_APPLICATION' &&
                canonicalJsonForInvariant(attempt.error) ===
                    canonicalJsonForInvariant(run.session.failure) &&
                run.metadata.status === 'INFRASTRUCTURE_ERROR',
                'APPLICATION_FAILURE_CANDIDATE',
                'Un apply fallito conserva applicability PASS, nessuna patch applicata e la failure terminale osservata.'
            );
        } else {
            assertV5(
                candidate.applicability.status === 'PASS' &&
                candidate.applicability.reason === null &&
                (patch.applyMode === 'GIT' || patch.applyMode === 'FUZZY') &&
                patch.appliedPatch !== null &&
                patch.appliedPatchHash !== null &&
                patch.structuralViolations.length === 0 &&
                PATCH_HASH_V1(patch.appliedPatch) === patch.appliedPatchHash,
                'APPLIED_CANDIDATE_PATCH',
                'Un candidato applicato richiede patch/hash e nessuna violazione strutturale.'
            );
            const appliedFiles = parseFileDiffs(patch.appliedPatch)
                .map((file) => normalizeFingerprintPathV1(file.file));
            const allowedFiles = new Set([
                ...run.experimentProfile.fixture.targetFiles,
                ...run.experimentProfile.fixture.testFiles
            ]);
            assertV5(
                appliedFiles.length > 0 &&
                appliedFiles.every((file) => allowedFiles.has(file)),
                'PATCH_SCOPE',
                'La patch applicata deve modificare file nel perimetro fixture.'
            );
        }
    }
};

const gateErrorSchema = z.object({
    phase: z.literal('PATCH_VALIDATION'),
    category: z.literal('ORACLE_EXECUTION_FAILURE'),
    message: z.string().min(1),
    originalErrorName: z.string().optional(),
    iteration: z.number().int().positive(),
    oracle: z.literal('APPLICABILITY'),
    recoverable: z.literal(false)
}).strict();
const structureViolationsSchema = z.array(z.object({
    code: z.enum([
        'NO_FILE_DIFF', 'NO_HUNKS', 'NO_CHANGES', 'NEW_FILE_CONTAINS_NON_ADDITIONS',
        'EMPTY_CHANGE_GROUP', 'NO_OP_CHANGE_GROUP', 'HUNK_COUNT_MISMATCH'
    ]),
    message: z.string(),
    file: z.string().optional(),
    hunkIndex: z.number().int().nonnegative().optional()
}).strict());
const gateObservationSchema = z.object({
    evaluationId: z.string().min(1),
    technicalAttempt: z.number().int().positive(),
    sequence: z.union([z.literal(1), z.literal(2)]),
    representation: z.enum(['RAW', 'NORMALIZED']),
    patchHash: z.string().regex(/^[a-f0-9]{64}$/),
    structuralViolations: structureViolationsSchema,
    result: z.object({
        oracle: z.literal('APPLICABILITY'),
        status: z.enum(['PASS', 'FAIL', 'EXECUTION_ERROR']),
        required: z.literal(true),
        durationMs: z.number().finite().nonnegative(),
        summary: z.string().min(1),
        evidence: z.object({
            applyMode: z.enum(['GIT', 'FUZZY', 'NOT_APPLICABLE']),
            patchHash: z.string().regex(/^[a-f0-9]{64}$/).optional(),
            reason: z.string().optional()
        }).strict()
    }).strict().nullable(),
    error: gateErrorSchema.optional()
}).strict();

const assertV5TechnicalGateObservations = (run: StoredRunV5): void => {
    const observations = run.technicalGateObservations;
    assertV5(Array.isArray(observations), 'GATE_OBSERVATIONS', 'Gate observations devono essere una lista.');
    const ids = new Set<string>();
    let previousAttempt = 0;
    for (const observation of observations) {
        assertV5(
            gateObservationSchema.safeParse(observation).success,
            'GATE_OBSERVATION_SHAPE',
            'Gate observation non valida: sequence, result ed error evidence devono essere espliciti.'
        );
        const attempt = run.technicalAttempts.find(
            (entry) => entry.technicalAttempt === observation.technicalAttempt
        );
        assertV5(
            attempt !== undefined && !ids.has(observation.evaluationId) &&
            observation.technicalAttempt >= previousAttempt,
            'GATE_OBSERVATION_LINK',
            'Gate observation deve riferire un attempt reale, in ordine, con ID univoco.'
        );
        ids.add(observation.evaluationId);
        previousAttempt = observation.technicalAttempt;
    }
    for (const attempt of run.technicalAttempts) {
        const gates = observations.filter(
            (entry) => entry.technicalAttempt === attempt.technicalAttempt
        );
        const invocation = run.coderInvocations.find(
            (entry) => entry.invocationId === attempt.coderInvocationId
        );
        if (invocation?.outcome !== 'CANDIDATE_EXTRACTED') {
            assertV5(gates.length === 0, 'GATE_WITHOUT_EXTRACTION', 'Model/extraction failure non produce gate observations.');
            continue;
        }
        const candidate = run.candidates.find(
            (entry) => entry.candidateOrdinal === attempt.candidateOrdinal
        );
        const patch = candidate?.patch ?? attempt.patch;
        assertV5(
            patch !== undefined && gates.length >= 1 && gates.length <= 2 &&
            gates.every((gate, index) => gate.sequence === index + 1 &&
                gate.representation === (index === 0 ? 'RAW' : 'NORMALIZED')),
            'GATE_SEQUENCE',
            'Ogni attempt estratto deve conservare first RAW ed eventuale second NORMALIZED senza duplicati.'
        );
        assertV5(
            PATCH_HASH_V1(patch.rawPatch) === patch.rawPatchHash &&
            patch.rawPatch.trim().length > 0 &&
            (patch.normalization === 'NONE'
                ? patch.normalizedPatch === null && patch.normalizedPatchHash === null
                : (patch.normalization === 'HUNK_COUNT_RECOUNT' ||
                    patch.normalization === 'SOURCE_GROUNDED_REPAIR') &&
                    patch.normalizedPatch !== null && patch.normalizedPatchHash !== null &&
                    PATCH_HASH_V1(patch.normalizedPatch) === patch.normalizedPatchHash) &&
            (gates.length === 2) === (patch.normalizedPatch !== null) &&
            (gates.length !== 2 || gates[0]?.result?.status === 'FAIL'),
            'GATE_PROVENANCE',
            'La seconda evaluation richiede normalization reale dopo un primo FAIL.'
        );
        if (candidate === undefined) {
            assertV5(
                attempt.outcome === 'ORACLE_EXECUTION_ERROR' &&
                gateErrorSchema.safeParse(attempt.error).success &&
                patch.appliedPatch === null && patch.appliedPatchHash === null &&
                patch.finalAutonomousVerifiedPatchHash === null &&
                patch.humanOverride === null && patch.applyMode === 'NOT_APPLICABLE' &&
                structureViolationsSchema.safeParse(patch.structuralViolations).success,
                'GATE_FAILURE_PROVENANCE',
                'Gate failure senza candidate non può dichiarare APPLIED o verifica finale.'
            );
        }
        for (const gate of gates) {
            assertV5(
                gate.patchHash === (gate.sequence === 1 ? patch.rawPatchHash : patch.normalizedPatchHash),
                'GATE_PATCH_HASH',
                'Gate observation deve riferire la rappresentazione RAW/NORMALIZED effettivamente valutata.'
            );
            if (gate.result === null) {
                assertV5(
                    gate.error !== undefined && gate.error.iteration === attempt.semanticIterationTarget,
                    'GATE_EXCEPTION_EVIDENCE',
                    'Un result assente richiede la failure originale.'
                );
            } else {
                assertApplicabilityResultInvariants(gate.result);
                assertV5(
                    gate.error === undefined &&
                    (gate.result.evidence.patchHash === undefined ||
                        gate.result.evidence.patchHash === gate.patchHash) &&
                    (gate.result.status !== 'EXECUTION_ERROR' ||
                        (typeof gate.result.evidence.reason === 'string' &&
                            gate.result.evidence.reason.trim().length > 0)),
                    'GATE_RESULT_EVIDENCE',
                    'Un result osservato richiede evidence coerente, distinta da una exception.'
                );
            }
        }
        const last = gates.at(-1)!;
        assertV5(
            candidate !== undefined
                ? last.result !== null &&
                    last.result.status === candidate.applicability.status &&
                    last.result.status !== 'EXECUTION_ERROR' &&
                    canonicalJsonForInvariant(last.structuralViolations) ===
                        canonicalJsonForInvariant(patch.structuralViolations) &&
                    (last.result.status !== 'PASS' ||
                        (patch.appliedPatch === null && attempt.rejection === undefined) ||
                        last.result.evidence.applyMode === patch.applyMode) &&
                    (candidate.applicability.status !== 'FAIL' ||
                        candidate.applicability.reason === last.result.summary)
                : last.result === null
                    ? canonicalJsonForInvariant(last.error) ===
                        canonicalJsonForInvariant(attempt.error)
                    : last.result.status === 'EXECUTION_ERROR' &&
                        attempt.error?.message === last.result.summary,
            'GATE_CANDIDATE_RESULT',
            'Una candidate deve riferire il PASS/FAIL conclusivo osservato, mai un errore o result assente.'
        );
    }
};

const assertV5SemanticIterations = (
    run: StoredRunV5
): void => {
    assertV5(
        run.semanticIterations.length <=
            run.experimentProfile.limits.semanticIterationTarget &&
        (run.metadata.mode !== 'BASELINE' ||
            run.semanticIterations.length <= 1),
        'SEMANTIC_ITERATION_LIMIT',
        'Il numero di iterazioni semantiche supera il target o il limite Baseline.'
    );
    let verifiedCount = 0;
    const semanticCandidateOrdinals = new Set<number>();
    const candidatesByOrdinal = new Map(
        run.candidates.map((candidate) => [
            candidate.candidateOrdinal,
            candidate
        ])
    );
    for (const [index, iteration] of run.semanticIterations.entries()) {
        assertV5(
            iteration.semanticIteration === index + 1 &&
            iteration.semanticIterationTarget === index + 1 &&
            !semanticCandidateOrdinals.has(iteration.candidateOrdinal),
            'SEMANTIC_ITERATION_SEQUENCE',
            'Le semantic iteration devono essere contigue e riferire candidati distinti.'
        );
        semanticCandidateOrdinals.add(iteration.candidateOrdinal);
        const candidate = candidatesByOrdinal.get(iteration.candidateOrdinal);
        assertV5(
            candidate !== undefined &&
            candidate.applicability.status === 'PASS' &&
            candidate.patch.appliedPatch !== null &&
            candidate.semanticIterationTarget === iteration.semanticIterationTarget,
            'SEMANTIC_CANDIDATE_LINK',
            'Una semantic iteration richiede un candidato applicabile del target corretto.'
        );
        assertV5OracleObservations(run, iteration);
        const computed = computeV5Decision(
            run,
            iteration.oracleObservations
        );
        const technicalAttempt = run.technicalAttempts.find(
            (attempt) => attempt.candidateOrdinal === iteration.candidateOrdinal
        );
        assertV5(
            technicalAttempt !== undefined &&
            (
                iteration.decision.hasExecutionError
                    ? technicalAttempt.outcome === 'ORACLE_EXECUTION_ERROR'
                    : technicalAttempt.outcome === 'CANDIDATE_APPLIED'
            ),
            'ORACLE_ATTEMPT_OUTCOME',
            'L’esito dell’attempt tecnico deve distinguere l’errore oracle.'
        );
        assertV5(
            canonicalJsonForInvariant(iteration.decision) ===
                canonicalJsonForInvariant(computed),
            'ORACLE_DECISION_MISMATCH',
            'OracleDecision deve corrispondere alle osservazioni persistite.'
        );
        const expectedVerifiedIteration = iteration.decision.valid
            ? ++verifiedCount
            : null;
        assertV5(
            iteration.verifiedIteration === expectedVerifiedIteration,
            'VERIFIED_ITERATION_SEQUENCE',
            'verifiedIteration esiste soltanto per decisioni strutturalmente valide.'
        );
    }

    const appliedCandidates = run.candidates.filter(
        (candidate) => candidate.patch.appliedPatch !== null
    );
    assertV5(
        appliedCandidates.every((candidate) =>
            semanticCandidateOrdinals.has(candidate.candidateOrdinal)
        ),
        'SEMANTIC_ITERATION_REQUIRED',
        'Ogni candidato applicato deve entrare negli oracle come semantic iteration.'
    );
};

const assertV5OracleObservations = (
    run: StoredRunV5,
    iteration: SemanticIterationV5
): void => {
    let previousBlockingOracle: OracleName | null = null;
    const orderIndex = new Map(
        V5_ORACLE_ORDER.map((oracle, index) => [oracle, index])
    );
    let lastOrder = -1;
    for (const observation of iteration.oracleObservations) {
        assertV5(
            observation.buildEvidence === undefined ||
                (run.observationVersion === 1 && observation.oracle === 'BUILD_SYNTAX'),
            'BUILD_EVIDENCE_ORACLE',
            'Build evidence è riservata al Build Oracle amended.'
        );
        assertV5(
            orderIndex.has(observation.oracle) &&
            (orderIndex.get(observation.oracle) ?? -1) >= lastOrder,
            'ORACLE_ORDER',
            'Le osservazioni devono essere nell’ordine canonico.'
        );
        lastOrder = orderIndex.get(observation.oracle) ?? lastOrder;
        if (previousBlockingOracle !== null) {
            assertV5(
                observation.status === 'BLOCKED',
                'ORACLE_DOWNSTREAM_BLOCK',
                'Un BUILD_SYNTAX FAIL o un EXECUTION_ERROR required blocca gli oracle downstream.'
            );
        }
        assertV5(
            typeof observation.required === 'boolean' &&
            typeof observation.executionObserved === 'boolean' &&
            typeof observation.metricsObserved === 'boolean' &&
            (observation.evidence === null ||
                isObjectRecord(observation.evidence)) &&
            (!observation.metricsObserved || observation.executionObserved) &&
            (!observation.executionObserved || observation.evidence !== null) &&
            Number.isFinite(observation.durationMs) &&
            observation.durationMs >= 0,
            'ORACLE_OBSERVATION_SHAPE',
            'required, observation flags e durationMs devono essere validi.'
        );
        assertV5(
            observation.status === 'PASS' ||
            observation.status === 'FAIL' ||
            observation.status === 'BLOCKED' ||
            observation.status === 'NOT_AVAILABLE' ||
            observation.status === 'EXECUTION_ERROR',
            'ORACLE_STATUS',
            'status deve appartenere al vocabolario OracleStatus V5.'
        );
        if (observation.status === 'BLOCKED') {
            assertV5(
                !observation.executionObserved &&
                !observation.metricsObserved &&
                observation.durationMs === 0 &&
                observation.evidence === null &&
                observation.blockedBy !== null &&
                observation.blockedReason !== null &&
                observation.blockedBy === previousBlockingOracle,
                'BLOCKED_ORACLE',
                'BLOCKED richiede evidenza assente e il primo Oracle required che ha bloccato la catena.'
            );
        } else {
            assertV5(
                observation.blockedBy === null &&
                observation.blockedReason === null,
                'UNEXPECTED_ORACLE_BLOCK',
                'Un oracle non BLOCKED non deve dichiarare blockedBy.'
            );
            if (observation.status === 'NOT_AVAILABLE') {
                assertV5(
                    !observation.metricsObserved &&
                    (run.observationVersion !== 1 ||
                        (!observation.executionObserved && observation.evidence === null)),
                    'NOT_AVAILABLE_METRICS',
                    'NOT_AVAILABLE deve avere metricsObserved=false.'
                );
            } else if (observation.status === 'PASS' ||
                observation.status === 'FAIL') {
                assertV5(
                    observation.executionObserved &&
                    observation.metricsObserved &&
                    observation.evidence !== null,
                    'OBSERVED_ORACLE_METRICS',
                    'PASS e FAIL richiedono esecuzione e metriche osservate.'
                );
            } else if (observation.status === 'EXECUTION_ERROR') {
                assertV5(
                    observation.executionObserved &&
                    observation.evidence !== null,
                    'ORACLE_EXECUTION_ERROR',
                    'EXECUTION_ERROR richiede esecuzione osservata e relativa evidenza.'
                );
            }
        }

        if (observation.oracle === 'APPLICABILITY') {
            assertV5(
                observation.status === 'PASS' &&
                observation.executionObserved &&
                observation.metricsObserved,
                'SEMANTIC_APPLICABILITY',
                'Una semantic iteration può iniziare solo dopo applicability PASS.'
            );
        }
        if (observation.oracle === 'BUILD_SYNTAX') {
            assertV5BuildCoverage(run, iteration, observation);
        }
        if (run.observationVersion === 1 &&
            observation.status !== 'BLOCKED' &&
            observation.status !== 'NOT_AVAILABLE') {
            assertV5OracleEvidence(observation);
        }

        if (
            previousBlockingOracle === null &&
            observation.required &&
            run.experimentProfile.oracleRequirements[observation.oracle] === 'REQUIRED' &&
            (
                (
                    observation.oracle === 'BUILD_SYNTAX' &&
                    observation.status === 'FAIL'
                ) ||
                observation.status === 'EXECUTION_ERROR'
            )
        ) {
            previousBlockingOracle = observation.oracle;
        }
    }
};

const assertV5OracleEvidence = (observation: OracleObservationV5): void => {
    const evidence = observation.evidence;
    const common = {
        status: observation.status,
        required: observation.required,
        durationMs: observation.durationMs,
        summary: 'Stored V5 observation validation'
    };
    try {
        if (observation.oracle === 'APPLICABILITY') {
            assertV5(evidence !== null && 'applyMode' in evidence,
                'APPLICABILITY_EVIDENCE', 'Applicability richiede la propria evidence.');
            assertApplicabilityResultInvariants({
                ...common, oracle: 'APPLICABILITY', evidence
            });
        } else if (observation.oracle === 'SEMGREP') {
            assertV5(evidence !== null && 'findings' in evidence,
                'SEMGREP_EVIDENCE', 'Semgrep richiede la propria evidence.');
            assertSemgrepResultInvariants({
                ...common, oracle: 'SEMGREP', evidence
            });
        } else if (observation.oracle === 'FUNCTIONAL_TEST') {
            assertV5(evidence !== null && 'report' in evidence,
                'FUNCTIONAL_TEST_EVIDENCE', 'Functional Test richiede la propria evidence.');
            assertFunctionalTestResultInvariants({
                ...common, oracle: 'FUNCTIONAL_TEST', evidence
            });
        }
    } catch (error) {
        if (!(error instanceof VerificationInvariantError)) throw error;
        throw new ArtifactPersistenceInvariantError(error.message, 'ORACLE_EVIDENCE');
    }
};

const assertV5BuildCoverage = (
    run: StoredRunV5,
    iteration: SemanticIterationV5,
    observation: OracleObservationV5
): void => {
    if (run.observationVersion === 1) {
        assertV5(
            observation.buildCoverage === undefined,
            'BUILD_COVERAGE_AMBIGUITY',
            'La coverage amended non può coesistere con la rappresentazione pre-amendment.'
        );
        if (observation.status === 'BLOCKED') {
            assertV5(observation.buildEvidence === undefined, 'BUILD_BLOCKED_EVIDENCE',
                'Build BLOCKED non può dichiarare nuove osservazioni.');
            return;
        }
        const parsed = buildEvidenceSchema.safeParse(observation.buildEvidence);
        assertV5(parsed.success, 'BUILD_EVIDENCE', 'Build evidence V1 deve dichiarare coverage osservata o non disponibile.');
        const coverage = parsed.data.coverage;
        const evidence = observation.evidence;
        if (observation.status === 'NOT_AVAILABLE') {
            assertV5(
                coverage.status === 'NOT_AVAILABLE' && !observation.executionObserved,
                'BUILD_NOT_AVAILABLE_EVIDENCE', 'Build non disponibile non dichiara coverage o esecuzione.'
            );
            return;
        }
        assertV5(
            evidence !== null && 'exitCode' in evidence &&
            typeof evidence.command === 'string' && Array.isArray(evidence.args) &&
            typeof evidence.stdout === 'string' && typeof evidence.stderr === 'string' &&
            typeof evidence.stdoutTruncated === 'boolean' &&
            typeof evidence.stderrTruncated === 'boolean' &&
            typeof evidence.timedOut === 'boolean' &&
            (observation.status !== 'PASS' ||
                (evidence.exitCode === 0 && !evidence.timedOut && !evidence.executionError)) &&
            (observation.status !== 'FAIL' ||
                (Number.isInteger(evidence.exitCode) && evidence.exitCode !== 0 &&
                    !evidence.timedOut && !evidence.executionError)) &&
            (observation.status !== 'EXECUTION_ERROR' ||
                evidence.timedOut || evidence.exitCode === null ||
                (typeof evidence.executionError === 'string' && evidence.executionError.length > 0)),
            'BUILD_COMMAND_EVIDENCE',
            'Build status deve corrispondere al comando osservato, indipendentemente dalla coverage.'
        );
        if (evidence.buildEvidence !== undefined) {
            assertV5(
                canonicalJsonForInvariant(evidence.buildEvidence) === canonicalJsonForInvariant(parsed.data),
                'BUILD_EVIDENCE_MAPPING', 'Build evidence deve essere trasportata senza alterazioni.'
            );
        }
        if (coverage.status === 'OBSERVED') {
            const candidate = run.candidates.find(
                (entry) => entry.candidateOrdinal === iteration.candidateOrdinal
            );
            const required = [
                ...run.experimentProfile.fixture.targetFiles,
                ...parseFileDiffs(candidate?.patch.appliedPatch ?? '')
                    .map((file) => normalizeFingerprintPathV1(file.file))
            ];
            let observed: unknown;
            try {
                observed = observeBuildEvidence(evidence.stdout, evidence.stdoutTruncated, coverage.requiredFiles);
            } catch (error) {
                throw new ArtifactPersistenceInvariantError(
                    `Build manifest evidence non valida: ${error instanceof Error ? error.message : String(error)}`,
                    'BUILD_MANIFEST'
                );
            }
            assertV5(
                new Set(required).size === coverage.requiredFiles.length &&
                required.every((file) => coverage.requiredFiles.includes(file)) &&
                evidence.command === run.experimentProfile.buildOracleConfig.command &&
                canonicalJsonForInvariant(evidence.args) ===
                    canonicalJsonForInvariant(run.experimentProfile.buildOracleConfig.args) &&
                buildManifestHash(coverage.manifest) === coverage.manifestHash &&
                canonicalJsonForInvariant(observed) === canonicalJsonForInvariant(parsed.data),
                'BUILD_MANIFEST',
                'Coverage osservata richiede il report strutturato originale, hash e file richiesti coerenti.'
            );
        }
        return;
    }
    const coverage = observation.buildCoverage;
    if (observation.status === 'PASS') {
        const candidate = run.candidates.find(
            (item) => item.candidateOrdinal === iteration.candidateOrdinal
        );
        const changedFiles = candidate?.patch.appliedPatch === null ||
            candidate?.patch.appliedPatch === undefined
            ? []
            : parseFileDiffs(candidate.patch.appliedPatch)
                .map((file) => normalizeFingerprintPathV1(file.file));
        assertV5(
            coverage !== undefined &&
            coverage.status === 'OBSERVED' &&
            coverage.proof !== null &&
            coverage.coveredFiles.length > 0 &&
            coverage.requiredFiles.length > 0 &&
            new Set(coverage.coveredFiles).size === coverage.coveredFiles.length &&
            new Set(coverage.requiredFiles).size === coverage.requiredFiles.length &&
            coverage.requiredFiles.every((file) =>
                isNormalizedRelativePath(file) &&
                coverage.coveredFiles.includes(file)
            ) &&
            coverage.coveredFiles.every(
                (file) => isNormalizedRelativePath(file)
            ) &&
            changedFiles.every((file) =>
                coverage.requiredFiles.includes(file) &&
                coverage.coveredFiles.includes(file)
            ) &&
            (
                coverage.proof !== 'FILE_MANIFEST' ||
                isSha256(coverage.manifestHash)
            ) &&
            (
                coverage.proof !== 'PROJECT_WIDE' ||
                coverage.manifestHash === null
            ) &&
            isBuildExitCode(observation.evidence, 0),
            'BUILD_COVERAGE',
            'Build PASS richiede exit success e coverage osservata su tutti i file cambiati.'
        );
    } else if (observation.status === 'NOT_AVAILABLE') {
        assertV5(
            coverage !== undefined &&
            coverage.status === 'NOT_AVAILABLE' &&
            !observation.metricsObserved,
            'BUILD_COVERAGE_UNAVAILABLE',
            'Coverage non dimostrata deve essere esplicitamente NOT_AVAILABLE.'
        );
    } else if (observation.status === 'FAIL') {
        assertV5(
            !isBuildExitCode(observation.evidence, 0),
            'BUILD_FAIL_EXIT_CODE',
            'Build FAIL non può dichiarare exit success.'
        );
    }
};

const computeV5Decision = (
    run: StoredRunV5,
    observations: readonly OracleObservationV5[]
): SemanticIterationV5['decision'] => {
    const byOracle = new Map<OracleName, OracleObservationV5[]>();
    for (const observation of observations) {
        const entries = byOracle.get(observation.oracle) ?? [];
        entries.push(observation);
        byOracle.set(observation.oracle, entries);
    }
    const requiredOracles = V5_ORACLE_ORDER.filter(
        (oracle) => run.experimentProfile.oracleRequirements[oracle] === 'REQUIRED'
    );
    const missingRequiredOracles = requiredOracles.filter(
        (oracle) => (byOracle.get(oracle)?.length ?? 0) === 0
    );
    const duplicateOracles = V5_ORACLE_ORDER.filter(
        (oracle) => (byOracle.get(oracle)?.length ?? 0) > 1
    );
    const requirementMismatches = observations
        .filter((observation) =>
            observation.required !==
            (run.experimentProfile.oracleRequirements[observation.oracle] === 'REQUIRED')
        )
        .map((observation) => observation.oracle)
        .filter((oracle, index, list) => list.indexOf(oracle) === index);
    const requiredObservations = requiredOracles.flatMap(
        (oracle) => byOracle.get(oracle) ?? []
    );
    const requiredFailureOracles = uniqueOracles(requiredObservations, 'FAIL');
    const requiredExecutionErrorOracles = uniqueOracles(
        requiredObservations,
        'EXECUTION_ERROR'
    );
    const requiredUnavailableOracles = uniqueOracles(
        requiredObservations,
        'NOT_AVAILABLE'
    );
    const blockedOracles = uniqueOracles(requiredObservations, 'BLOCKED');
    const hasInvariantViolation =
        missingRequiredOracles.length > 0 ||
        duplicateOracles.length > 0 ||
        requirementMismatches.length > 0;
    const hasExecutionError = requiredExecutionErrorOracles.length > 0;
    const hasRequiredUnavailable = requiredUnavailableOracles.length > 0;
    const hasBlockedResults = blockedOracles.length > 0;
    const valid = !hasInvariantViolation;
    const allRequiredPassed =
        requiredOracles.length > 0 &&
        requiredOracles.every((oracle) => {
            const entries = byOracle.get(oracle) ?? [];
            return entries.length === 1 &&
                entries[0]?.status === 'PASS' &&
                entries[0]?.required === true;
        });
    const converged =
        valid &&
        !hasExecutionError &&
        !hasRequiredUnavailable &&
        requiredFailureOracles.length === 0 &&
        allRequiredPassed;
    const shouldRefine =
        valid &&
        !hasExecutionError &&
        !hasRequiredUnavailable &&
        requiredFailureOracles.length > 0 &&
        requiredObservations.every((observation) =>
            observation.status === 'PASS' ||
            observation.status === 'FAIL' ||
            observation.status === 'BLOCKED'
        );
    return {
        valid,
        converged,
        shouldRefine,
        hasExecutionError,
        hasRequiredUnavailable,
        hasInvariantViolation,
        hasBlockedResults,
        missingRequiredOracles,
        duplicateOracles,
        requirementMismatches,
        requiredFailureOracles,
        requiredExecutionErrorOracles,
        requiredUnavailableOracles,
        blockedOracles
    };
};

const assertV5ReviewerInvocations = (
    run: StoredRunV5
): void => {
    assertV5(
        run.metadata.mode !== 'BASELINE' ||
            run.reviewerInvocations.length === 0,
        'BASELINE_REVIEWER',
        'Baseline non deve invocare Reviewer.'
    );
    const iterations = new Map(
        run.semanticIterations.map((iteration) => [
            iteration.semanticIteration,
            iteration
        ])
    );
    const reviewerInvocationIds = new Set<string>();
    for (const invocation of run.reviewerInvocations) {
        assertV5(
            invocation.invocationId.trim().length > 0 &&
            !reviewerInvocationIds.has(invocation.invocationId),
            'REVIEWER_INVOCATION_ID',
            'Reviewer invocationId deve essere non vuoto e univoco.'
        );
        reviewerInvocationIds.add(invocation.invocationId);
        const iteration = iterations.get(invocation.semanticIteration);
        assertV5(
            run.metadata.mode === 'MULTI_AGENT' &&
            iteration !== undefined &&
            iteration.candidateOrdinal === invocation.candidateOrdinal &&
            iteration.decision.valid &&
            iteration.decision.shouldRefine &&
            !iteration.decision.hasExecutionError &&
            !iteration.decision.hasRequiredUnavailable &&
            isValidAgentUsage(invocation.usage),
            'REVIEWER_ELIGIBILITY',
            'Reviewer è ammesso solo dopo verifica valida non convergente per failure.'
        );
        if (invocation.outcome === 'REVIEW_FAILURE') {
            assertV5(
                invocation.error !== undefined &&
                invocation.error.category === 'REVIEWER_FAILURE',
                'REVIEWER_FAILURE',
                'REVIEW_FAILURE deve conservare l’errore Reviewer.'
            );
        } else {
            assertV5(
                invocation.error === undefined,
                'REVIEWER_SUCCESS',
                'Una Reviewer invocation completata non deve avere un errore.'
            );
        }
    }
};

const assertV5SessionSummary = (
    run: StoredRunV5
): void => {
    const converged = run.semanticIterations.at(-1)?.decision.converged === true;
    if (run.observationVersion === 1) {
        const session = run.session;
        const approved = session.finalizationStatus === 'APPROVED';
        const humanOverrides = run.candidates.filter(
            (candidate) => candidate.patch.humanOverride !== null
        );
        assertV5(
            session.autonomousStatus === run.metadata.status &&
            (
                session.finalizationStatus === 'NOT_FINALIZED' ||
                session.finalizationStatus === 'REJECTED' ||
                approved
            ) &&
            (approved
                ? typeof session.approvalCommitHash === 'string' &&
                    session.approvalCommitHash.trim().length > 0
                : session.approvalCommitHash === undefined) &&
            (session.isHumanAugmented === true
                ? approved &&
                    (run.humanFinalization !== undefined
                        ? humanOverrides.length === 0
                        : humanOverrides.length === 1 &&
                            humanOverrides[0]?.candidateOrdinal ===
                                run.semanticIterations.at(-1)?.candidateOrdinal &&
                            humanOverrides[0]?.patch.humanOverride?.patch === session.finalPatch)
                : humanOverrides.length === 0 &&
                    (!approved ||
                        (run.metadata.status === 'CONVERGED' &&
                            session.finalPatch === run.candidates.find(
                                (candidate) => candidate.candidateOrdinal ===
                                    run.semanticIterations.at(-1)?.candidateOrdinal
                            )?.patch.appliedPatch))),
            'SESSION_FINALIZATION',
            'La finalizzazione deve restare distinta dall’esito autonomo e dalla provenance umana.'
        );
    }
    assertV5(
        run.session.candidateVerified === converged &&
        run.session.autonomousRunSucceeded ===
            (run.metadata.status === 'CONVERGED') &&
        (run.metadata.status !== 'CONVERGED' || converged) &&
        (run.metadata.status !== 'UNRESOLVED' ||
            (!converged &&
                (
                    run.semanticIterations.length > 0 ||
                    run.technicalAttempts.some((attempt) =>
                        attempt.outcome === 'CANDIDATE_REJECTED'
                    )
                ))),
        'SESSION_TERMINAL_SUMMARY',
        'Gli esiti session devono riflettere la verifica autonoma V5 e richiedono storia semantica o una rejection tecnica osservata per UNRESOLVED.'
    );
    const finalVerifiedHash = converged && run.session.autonomousRunSucceeded
        ? run.candidates.find(
            (candidate) =>
                candidate.candidateOrdinal ===
                run.semanticIterations.at(-1)?.candidateOrdinal
        )?.patch.appliedPatchHash ?? null
        : null;
    for (const candidate of run.candidates) {
        const expectedHash =
            candidate.candidateOrdinal ===
                run.semanticIterations.at(-1)?.candidateOrdinal
                ? finalVerifiedHash
                : null;
        assertV5(
            candidate.patch.finalAutonomousVerifiedPatchHash === expectedHash,
            'FINAL_VERIFIED_PATCH_HASH',
            'La patch finale verificata deve restare distinta dalle altre provenance.'
        );
        if (candidate.patch.humanOverride !== null) {
            assertV5(
                PATCH_HASH_V1(candidate.patch.humanOverride.patch) ===
                    candidate.patch.humanOverride.patchHash &&
                run.session.isHumanAugmented === true,
                'HUMAN_OVERRIDE_PROVENANCE',
                'Human override deve avere hash verificato e provenance distinta.'
            );
        }
    }
};

const assertV5HumanFinalization = (run: StoredRunV5): void => {
    const human = run.humanFinalization;
    if (human === undefined) return;
    const schema = z.object({
        owner: z.literal('HUMAN'),
        baseCommitHash: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i),
        patch: z.string().min(1),
        patchHash: z.string().regex(/^[a-f0-9]{64}$/),
        commitHash: z.string().regex(/^(?:[a-f0-9]{40}|[a-f0-9]{64})$/i),
        verification: z.array(z.object({
            oracle: z.enum(['APPLICABILITY', 'BUILD_SYNTAX', 'SEMGREP', 'FUNCTIONAL_TEST']),
            status: z.literal('PASS'),
            required: z.literal(true),
            durationMs: z.number().finite().nonnegative(),
            summary: z.string().min(1),
            evidence: z.record(z.string(), z.unknown())
        }).strict()).length(4)
    }).strict();
    assertV5(
        run.observationVersion === 1 && schema.safeParse(human).success &&
        run.session.finalizationStatus === 'APPROVED' &&
        run.session.isHumanAugmented === true &&
        run.metadata.status !== 'INFRASTRUCTURE_ERROR' &&
        human.baseCommitHash === run.session.initialHead &&
        human.commitHash === run.session.approvalCommitHash &&
        human.patch === run.session.finalPatch &&
        human.patch.trim().length > 0 &&
        human.patchHash === PATCH_HASH_V1(human.patch) &&
        human.verification.every((result, index) => result.oracle === V5_ORACLE_ORDER[index]),
        'HUMAN_FINALIZATION',
        'La provenance umana richiede base/patch/hash, gate reali e commit approvato, senza owner autonomo sintetico.'
    );
    try {
        for (const result of human.verification) {
            switch (result.oracle) {
                case 'APPLICABILITY':
                    assertApplicabilityResultInvariants(result);
                    assertV5(result.evidence.patchHash === human.patchHash,
                        'HUMAN_PATCH_GATE', 'Il gate umano deve riferire la patch umana.');
                    break;
                case 'BUILD_SYNTAX': assertBuildSyntaxResultInvariants(result); break;
                case 'SEMGREP': assertSemgrepResultInvariants(result); break;
                case 'FUNCTIONAL_TEST': assertFunctionalTestResultInvariants(result); break;
            }
        }
        assertV5(
            decideOracleResults(human.verification).converged,
            'HUMAN_VERIFICATION',
            'I gate osservati della finalizzazione umana devono essere convergenti.'
        );
    } catch (error) {
        if (!(error instanceof VerificationInvariantError)) throw error;
        throw new ArtifactPersistenceInvariantError(error.message, 'HUMAN_VERIFICATION');
    }
};

const uniqueOracles = (
    observations: readonly OracleObservationV5[],
    status: OracleObservationV5['status']
): OracleName[] => observations
    .filter((observation) => observation.status === status)
    .map((observation) => observation.oracle)
    .filter((oracle, index, values) => values.indexOf(oracle) === index);

const isBuildExitCode = (
    evidence: OracleObservationV5['evidence'],
    expected: number
): boolean => isObjectRecord(evidence) && evidence.exitCode === expected;

const isValidAgentUsage = (
    usage: AgentUsage
): boolean =>
    Number.isFinite(usage.inferenceDurationMs) &&
    usage.inferenceDurationMs >= 0 &&
    (
        usage.promptTokens === null ||
        (Number.isInteger(usage.promptTokens) && usage.promptTokens >= 0)
    ) &&
    (
        usage.completionTokens === null ||
        (Number.isInteger(usage.completionTokens) && usage.completionTokens >= 0)
    ) &&
    usage.tokenUsageAvailable ===
        (usage.promptTokens !== null && usage.completionTokens !== null);

const assertNoStrategyIdentifier = (
    value: unknown,
    path: string
): void => {
    if (Array.isArray(value)) {
        value.forEach((item, index) =>
            assertNoStrategyIdentifier(item, `${path}[${index}]`)
        );
    } else if (isObjectRecord(value)) {
        for (const [key, item] of Object.entries(value)) {
            assertV5(
                !/^strategy(?:id|identifier)$/i.test(key),
                'STRATEGY_IDENTIFIER_FORBIDDEN',
                `${path}.${key} non è ammesso nello schema V5.`
            );
            assertNoStrategyIdentifier(item, `${path}.${key}`);
        }
    }
};

const canonicalJsonForInvariant = (
    value: unknown
): string => {
    if (value === null || typeof value !== 'object') {
        return JSON.stringify(value);
    }
    if (Array.isArray(value)) {
        return `[${value.map(canonicalJsonForInvariant).join(',')}]`;
    }
    return `{${Object.keys(value)
        .sort()
        .map((key) =>
            `${JSON.stringify(key)}:${canonicalJsonForInvariant(
                (value as Record<string, unknown>)[key]
            )}`
        )
        .join(',')}}`;
};

const computeV5ConfigFingerprint = (
    payload: StoredRunV5['experimentProfile']['configFingerprintPayload']
): string => {
    try {
        return CONFIG_FINGERPRINT_V1(payload);
    } catch (error) {
        if (error instanceof TypeError) {
            throw new ArtifactPersistenceInvariantError(
                `Payload CONFIG_FINGERPRINT_V1 non valido: ${error.message}`,
                'CONFIG_FINGERPRINT_PAYLOAD'
            );
        }
        throw error;
    }
};

const isObjectRecord = (
    value: unknown
): value is Record<string, unknown> =>
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value);

const isSha256 = (
    value: unknown
): value is string =>
    typeof value === 'string' &&
    /^[a-f0-9]{64}$/.test(value);

const isNormalizedRelativePath = (
    value: string,
    allowDot = false
): boolean =>
    value.length > 0 &&
    value === normalizeFingerprintPathV1(value) &&
    (allowDot || value !== '.') &&
    !value.startsWith('/') &&
    !/^[a-zA-Z]:/.test(value) &&
    value.split('/').every((segment) =>
        segment.length > 0 &&
        (allowDot || segment !== '.') &&
        segment !== '..'
    ) &&
    !/[\u0000-\u001F\u007F]/.test(value);

function assertV5(
    condition: boolean,
    invariant: string,
    message: string
): asserts condition {
    if (!condition) {
        throw new ArtifactPersistenceInvariantError(message, invariant);
    }
}

const assertSchemaVersionV4 = (
    run: StoredRunV4
): void => {
    if (run.schemaVersion !== 4) {
        throw new ArtifactPersistenceInvariantError(
            `Il Persistence Gate V4 accetta soltanto ` +
            `artifact schemaVersion 4.`,
            'SCHEMA_VERSION'
        );
    }
};

const assertTestSources = (
    run: StoredRunV4
): void => {
    assertSourceMap(
        run.testSources,
        'testSources',
        'TEST_SOURCES_TYPE',
        'TEST_SOURCE_PATH',
        'TEST_SOURCE_CONTENT'
    );

    assertSameFileSet(
        Object.keys(run.testSources),
        run.experimentProfile.fixture.testFiles,
        'TEST_SOURCES_FIXTURE_MISMATCH'
    );
};

const assertSourceMap = (
    sources: Readonly<Record<string, string>>,
    path: string,
    typeInvariant: string,
    pathInvariant: string,
    contentInvariant: string
): void => {
    if (
        typeof sources !== 'object' ||
        sources === null ||
        Array.isArray(sources)
    ) {
        throw new ArtifactPersistenceInvariantError(
            `${path} deve essere una mappa file-contenuto.`,
            typeInvariant
        );
    }

    for (
        const [file, content]
        of Object.entries(sources)
    ) {
        assertNonEmptyString(
            file,
            `${path} key`
        );

        if (
            /[\u0000-\u001F\u007F]/.test(file)
        ) {
            throw new ArtifactPersistenceInvariantError(
                `Una chiave ${path} contiene ` +
                `un carattere di controllo.`,
                pathInvariant
            );
        }

        if (typeof content !== 'string') {
            throw new ArtifactPersistenceInvariantError(
                `Il contenuto di ${path}['${file}'] ` +
                `deve essere una stringa.`,
                contentInvariant
            );
        }
    }
};

const assertStoredRunPersistenceInvariants = (
    run: PersistableExperimentRun
): void => {
    assertNonEmptyString(
        run.metadata.runId,
        'metadata.runId'
    );

    assertNonEmptyString(
        run.metadata.taskId,
        'metadata.taskId'
    );

    assertNonEmptyString(
        run.session.taskId,
        'session.taskId'
    );

    assertNonEmptyString(
        run.modelConfig.baseUrl,
        'modelConfig.baseUrl'
    );

    assertNonEmptyString(
        run.modelConfig.modelName,
        'modelConfig.modelName'
    );

    try {
        assertWorkbenchSessionInvariants(
            run.session,
            DEFAULT_ORACLE_PROFILE
        );
    } catch (error: unknown) {
        throw new ArtifactPersistenceInvariantError(
            `Sessione non persistibile: ` +
            `${errorMessage(error)}`,
            'SESSION_INVARIANTS'
        );
    }

    assertRunIdentityConsistency(
        run
    );

    assertModelConfigInvariants(
        run.modelConfig
    );

    assertExperimentProfileInvariants(
        run.experimentProfile,
        run
    );

    assertMetadataConsistency(
        run.metadata,
        run.session,
        run.modelConfig
    );

    assertTelemetryInvariants(
        run.session.cumulativeTelemetry,
        'session.cumulativeTelemetry'
    );

    for (
        const [
            index,
            iteration
        ] of run.session.iterations.entries()
    ) {
        assertTelemetryInvariants(
            iteration.telemetry,
            `session.iterations[${index}].telemetry`
        );

        if (
            iteration.agentUsage !==
            undefined
        ) {
            assertAgentUsageInvariants(
                iteration.agentUsage.CODER,
                `session.iterations[${index}]` +
                `.agentUsage.CODER`
            );

            assertAgentUsageInvariants(
                iteration.agentUsage.REVIEWER,
                `session.iterations[${index}]` +
                `.agentUsage.REVIEWER`
            );
        }
    }

    assertTargetSources(
        run.targetSources
    );
};

const assertSchemaVersionV2 = (
    run: StoredRunV2
): void => {
    if (
        run.schemaVersion !== 2
    ) {
        throw new ArtifactPersistenceInvariantError(
            `Il Persistence Gate V2 accetta soltanto ` +
            `artifact schemaVersion 2.`,
            'SCHEMA_VERSION'
        );
    }
};

const assertSchemaVersionV3 = (
    run: StoredRunV3
): void => {
    if (
        run.schemaVersion !== 3
    ) {
        throw new ArtifactPersistenceInvariantError(
            `Il Persistence Gate V3 accetta soltanto ` +
            `artifact schemaVersion 3.`,
            'SCHEMA_VERSION'
        );
    }
};

const assertRunIdentityConsistency = (
    run: PersistableExperimentRun
): void => {
    if (
        run.session.runId === undefined
    ) {
        throw new ArtifactPersistenceInvariantError(
            `session.runId deve essere presente ` +
            `prima della persistenza.`,
            'SESSION_RUN_ID_REQUIRED'
        );
    }

    if (
        run.metadata.runId !==
        run.session.runId
    ) {
        throw new ArtifactPersistenceInvariantError(
            `metadata.runId e session.runId ` +
            `devono coincidere.`,
            'RUN_ID_MISMATCH'
        );
    }

    if (
        run.metadata.taskId !==
        run.session.taskId
    ) {
        throw new ArtifactPersistenceInvariantError(
            `metadata.taskId e session.taskId ` +
            `devono coincidere.`,
            'TASK_ID_MISMATCH'
        );
    }

    if (
        run.metadata.category !==
        run.session.category
    ) {
        throw new ArtifactPersistenceInvariantError(
            `metadata.category e session.category ` +
            `devono coincidere.`,
            'CATEGORY_MISMATCH'
        );
    }

    if (
        run.metadata.status !==
        run.session.status
    ) {
        throw new ArtifactPersistenceInvariantError(
            `metadata.status e session.status ` +
            `devono coincidere.`,
            'STATUS_MISMATCH'
        );
    }
};

const assertModelConfigInvariants = (
    modelConfig:
        ExperimentModelConfig
): void => {
    assertFiniteNumber(
        modelConfig.seed,
        'modelConfig.seed'
    );

    if (
        !Number.isInteger(
            modelConfig.seed
        ) ||
        modelConfig.seed < 0
    ) {
        throw new ArtifactPersistenceInvariantError(
            `modelConfig.seed deve essere ` +
            `un intero non negativo.`,
            'MODEL_SEED'
        );
    }

    assertFiniteNumber(
        modelConfig.temperature,
        'modelConfig.temperature'
    );

    if (
        modelConfig.temperature < 0 ||
        modelConfig.temperature > 2
    ) {
        throw new ArtifactPersistenceInvariantError(
            `modelConfig.temperature deve ` +
            `essere compresa tra 0 e 2.`,
            'MODEL_TEMPERATURE'
        );
    }

    assertFiniteNumber(
        modelConfig.topP,
        'modelConfig.topP'
    );

    if (
        modelConfig.topP <= 0 ||
        modelConfig.topP > 1
    ) {
        throw new ArtifactPersistenceInvariantError(
            `modelConfig.topP deve essere ` +
            `maggiore di 0 e minore o uguale a 1.`,
            'MODEL_TOP_P'
        );
    }

    assertFiniteNumber(
        modelConfig.inferenceTimeoutMs,
        'modelConfig.inferenceTimeoutMs'
    );

    if (
        !Number.isInteger(
            modelConfig.inferenceTimeoutMs
        ) ||
        modelConfig.inferenceTimeoutMs <
        1_000 ||
        modelConfig.inferenceTimeoutMs >
        600_000
    ) {
        throw new ArtifactPersistenceInvariantError(
            `modelConfig.inferenceTimeoutMs ` +
            `deve essere un intero compreso ` +
            `tra 1.000 e 600.000 ms.`,
            'INFERENCE_TIMEOUT'
        );
    }
};

const assertExperimentProfileInvariants = (
    profile: ExperimentProfile,
    run: PersistableExperimentRun
): void => {
    if (
        typeof profile !== 'object' ||
        profile === null
    ) {
        throw new ArtifactPersistenceInvariantError(
            `experimentProfile deve essere un oggetto.`,
            'EXPERIMENT_PROFILE_REQUIRED'
        );
    }

    if (
        typeof profile.limits !== 'object' ||
        profile.limits === null
    ) {
        throw new ArtifactPersistenceInvariantError(
            `experimentProfile.limits deve essere presente.`,
            'EXPERIMENT_LIMITS_REQUIRED'
        );
    }

    if (
        typeof profile.fixture !== 'object' ||
        profile.fixture === null
    ) {
        throw new ArtifactPersistenceInvariantError(
            `experimentProfile.fixture deve essere presente.`,
            'EXPERIMENT_FIXTURE_REQUIRED'
        );
    }

    assertNonEmptyString(
        profile.oracleProfileId,
        'experimentProfile.oracleProfileId'
    );

    if (
        profile.oracleProfileId !==
        DEFAULT_ORACLE_PROFILE.id
    ) {
        throw new ArtifactPersistenceInvariantError(
            `experimentProfile.oracleProfileId non corrisponde ` +
            `al profilo Oracle utilizzato dal framework.`,
            'ORACLE_PROFILE_MISMATCH'
        );
    }

    assertNonEmptyString(
        profile.promptProfileId,
        'experimentProfile.promptProfileId'
    );

    if (
        profile.promptProfileId !==
        DEFAULT_PROMPT_PROFILE.id
    ) {
        throw new ArtifactPersistenceInvariantError(
            `experimentProfile.promptProfileId non corrisponde al profilo prompt utilizzato dal framework.`,
            'PROMPT_PROFILE_MISMATCH'
        );
    }

    assertNonEmptyString(
        profile.semgrepProfileId,
        'experimentProfile.semgrepProfileId'
    );

    if (
        profile.semgrepProfileId !==
        DEFAULT_SEMGREP_PROFILE.id
    ) {
        throw new ArtifactPersistenceInvariantError(
            `experimentProfile.semgrepProfileId non corrisponde ` +
            `al profilo Semgrep utilizzato dal framework.`,
            'SEMGREP_PROFILE_MISMATCH'
        );
    }

    if (
        typeof profile.modelConfig !== 'object' ||
        profile.modelConfig === null
    ) {
        throw new ArtifactPersistenceInvariantError(
            `experimentProfile.modelConfig deve essere presente.`,
            'PROFILE_MODEL_CONFIG_REQUIRED'
        );
    }

    if (
        typeof profile.buildOracleConfig !== 'object' ||
        profile.buildOracleConfig === null
    ) {
        throw new ArtifactPersistenceInvariantError(
            `experimentProfile.buildOracleConfig deve essere presente.`,
            'BUILD_ORACLE_CONFIG_REQUIRED'
        );
    }

    if (
        typeof profile.functionalTestOracleConfig !== 'object' ||
        profile.functionalTestOracleConfig === null
    ) {
        throw new ArtifactPersistenceInvariantError(
            `experimentProfile.functionalTestOracleConfig deve essere presente.`,
            'FUNCTIONAL_TEST_CONFIG_REQUIRED'
        );
    }

    if (
        typeof profile.functionalTestOracleConfig
            .expectedExitPolicy !== 'object' ||
        profile.functionalTestOracleConfig
            .expectedExitPolicy === null
    ) {
        throw new ArtifactPersistenceInvariantError(
            `functionalTestOracleConfig.expectedExitPolicy ` +
            `deve essere presente.`,
            'EXPECTED_EXIT_POLICY_REQUIRED'
        );
    }

    if (
        typeof profile.semgrepConfig !== 'object' ||
        profile.semgrepConfig === null
    ) {
        throw new ArtifactPersistenceInvariantError(
            `experimentProfile.semgrepConfig deve essere presente.`,
            'SEMGREP_CONFIG_REQUIRED'
        );
    }

    assertProfileModelConfigConsistency(
        profile.modelConfig,
        run.modelConfig
    );

    assertExecutionConfig(
        profile.buildOracleConfig,
        'experimentProfile.buildOracleConfig'
    );

    assertExecutionConfig(
        profile.functionalTestOracleConfig,
        'experimentProfile.functionalTestOracleConfig'
    );

    assertExecutionConfig(
        profile.semgrepConfig,
        'experimentProfile.semgrepConfig'
    );

    assertStringArray(
        profile.buildOracleConfig.args,
        'experimentProfile.buildOracleConfig.args'
    );

    if (
        profile.buildOracleConfig.cwd !==
        undefined
    ) {
        assertNonEmptyString(
            profile.buildOracleConfig.cwd,
            'experimentProfile.buildOracleConfig.cwd'
        );
    }

    assertStringArray(
        profile.functionalTestOracleConfig.args,
        'experimentProfile.functionalTestOracleConfig.args'
    );

    assertNonEmptyString(
        profile.functionalTestOracleConfig.cwd,
        'experimentProfile.functionalTestOracleConfig.cwd'
    );

    assertStringArray(
        profile.functionalTestOracleConfig.oracleFiles,
        'experimentProfile.functionalTestOracleConfig.oracleFiles'
    );

    if (
        typeof profile.functionalTestOracleConfig
            .allowImplicitDiscovery !== 'boolean'
    ) {
        throw new ArtifactPersistenceInvariantError(
            `functionalTestOracleConfig.allowImplicitDiscovery ` +
            `deve essere boolean.`,
            'FUNCTIONAL_IMPLICIT_DISCOVERY'
        );
    }

    assertExitCodeArray(
        profile.functionalTestOracleConfig
            .expectedExitPolicy.passExitCodes,
        'expectedExitPolicy.passExitCodes'
    );

    assertExitCodeArray(
        profile.functionalTestOracleConfig
            .expectedExitPolicy.failExitCodes,
        'expectedExitPolicy.failExitCodes'
    );

    assertExitCodeArray(
        profile.functionalTestOracleConfig
            .expectedExitPolicy.executionErrorExitCodes,
        'expectedExitPolicy.executionErrorExitCodes',
        true
    );

    const allExitCodes = [
        ...profile.functionalTestOracleConfig
            .expectedExitPolicy.passExitCodes,

        ...profile.functionalTestOracleConfig
            .expectedExitPolicy.failExitCodes,

        ...profile.functionalTestOracleConfig
            .expectedExitPolicy.executionErrorExitCodes
    ];

    if (
        new Set(allExitCodes).size !==
        allExitCodes.length
    ) {
        throw new ArtifactPersistenceInvariantError(
            `Le classi pass, fail ed execution error ` +
            `della expectedExitPolicy non possono sovrapporsi.`,
            'EXIT_CODE_POLICY_OVERLAP'
        );
    }

    assertPositiveInteger(
        profile.limits.maxIterations,
        'experimentProfile.limits.maxIterations'
    );

    assertPositiveInteger(
        profile.limits.maxTechnicalAttempts,
        'experimentProfile.limits.maxTechnicalAttempts'
    );

    if (
        profile.limits.maxIterations !==
        run.session.maxIterations
    ) {
        throw new ArtifactPersistenceInvariantError(
            `experimentProfile.limits.maxIterations deve coincidere con session.maxIterations.`,
            'MAX_ITERATIONS_MISMATCH'
        );
    }
    for (
        const [
            index,
            iteration
        ] of run.session.iterations.entries()
    ) {
        if (iteration.technicalAttempts !== undefined) {
            if (!Number.isInteger(iteration.technicalAttempts) || iteration.technicalAttempts <= 0) {
                throw new ArtifactPersistenceInvariantError(
                    `session.iterations[${index}].technicalAttempts deve essere un intero positivo.`,
                    'INVALID_TECHNICAL_ATTEMPTS'
                );
            }
            if (iteration.technicalAttempts > profile.limits.maxTechnicalAttempts) {
                throw new ArtifactPersistenceInvariantError(
                    `session.iterations[${index}].technicalAttempts supera il limite dichiarato nel profilo sperimentale.`,
                    'MAX_TECHNICAL_ATTEMPTS_EXCEEDED'
                );
            }
        }
    }

    assertFixtureIdentity(
        profile,
        run
    );
};

const assertProfileModelConfigConsistency = (
    profileModelConfig: ExperimentModelConfig,
    storedModelConfig: ExperimentModelConfig
): void => {
    assertModelConfigInvariants(
        profileModelConfig
    );

    const sameConfig =
        profileModelConfig.baseUrl === storedModelConfig.baseUrl &&
        profileModelConfig.modelName === storedModelConfig.modelName &&
        profileModelConfig.seed === storedModelConfig.seed &&
        profileModelConfig.temperature === storedModelConfig.temperature &&
        profileModelConfig.topP === storedModelConfig.topP &&
        profileModelConfig.inferenceTimeoutMs ===
        storedModelConfig.inferenceTimeoutMs;

    if (!sameConfig) {
        throw new ArtifactPersistenceInvariantError(
            `experimentProfile.modelConfig deve coincidere ` +
            `con modelConfig dell'artifact.`,
            'PROFILE_MODEL_CONFIG_MISMATCH'
        );
    }
};

const assertExecutionConfig = (
    config: {
        readonly command: string;
        readonly timeoutMs: number;
        readonly envAllowList: readonly string[];
    },
    path: string
): void => {
    assertNonEmptyString(
        config.command,
        `${path}.command`
    );

    assertPositiveInteger(
        config.timeoutMs,
        `${path}.timeoutMs`
    );

    if (!Array.isArray(config.envAllowList)) {
        throw new ArtifactPersistenceInvariantError(
            `${path}.envAllowList deve essere un array.`,
            'ENV_ALLOW_LIST'
        );
    }

    for (
        const [
            index,
            variable
        ] of config.envAllowList.entries()
    ) {
        assertNonEmptyString(
            variable,
            `${path}.envAllowList[${index}]`
        );
    }

    if (
        new Set(config.envAllowList).size !==
        config.envAllowList.length
    ) {
        throw new ArtifactPersistenceInvariantError(
            `${path}.envAllowList contiene duplicati.`,
            'ENV_ALLOW_LIST_DUPLICATES'
        );
    }
};

const assertFixtureIdentity = (
    profile: ExperimentProfile,
    run: PersistableExperimentRun
): void => {
    const fixture =
        profile.fixture;

    if (
        !/^[a-f0-9]{64}$/i.test(
            fixture.id
        )
    ) {
        throw new ArtifactPersistenceInvariantError(
            `experimentProfile.fixture.id deve essere ` +
            `un digest SHA-256 esadecimale.`,
            'FIXTURE_ID_FORMAT'
        );
    }

    if (
        fixture.taskId !==
        run.session.taskId
    ) {
        throw new ArtifactPersistenceInvariantError(
            `experimentProfile.fixture.taskId deve ` +
            `coincidere con session.taskId.`,
            'FIXTURE_TASK_ID_MISMATCH'
        );
    }

    if (
        fixture.category !==
        run.session.category
    ) {
        throw new ArtifactPersistenceInvariantError(
            `experimentProfile.fixture.category deve ` +
            `coincidere con session.category.`,
            'FIXTURE_CATEGORY_MISMATCH'
        );
    }

    assertSameFileSet(
        fixture.targetFiles,
        run.session.targetFiles,
        'FIXTURE_TARGET_FILES_MISMATCH'
    );

    assertSameFileSet(
        fixture.testFiles,
        run.session.testFiles,
        'FIXTURE_TEST_FILES_MISMATCH'
    );

    assertSameFileSet(
        Object.keys(run.targetSources),
        fixture.targetFiles,
        'TARGET_SOURCES_FIXTURE_MISMATCH'
    );
};

const assertFixtureIssueSpecProvenance = (
    run: StoredRunV3 | StoredRunV4
): void => {
    const fixture =
        run.experimentProfile.fixture;

    assertNonEmptyString(
        fixture.issueSpec,
        'experimentProfile.fixture.issueSpec'
    );

    if (
        fixture.issueSpec !==
        run.session.issueSpec
    ) {
        throw new ArtifactPersistenceInvariantError(
            `experimentProfile.fixture.issueSpec deve ` +
            `coincidere esattamente con session.issueSpec.`,
            'FIXTURE_ISSUE_SPEC_MISMATCH'
        );
    }
};

const assertSameFileSet = (
    actual: readonly string[],
    expected: readonly string[],
    invariant: string
): void => {
    const normalize = (
        values: readonly string[]
    ): string[] =>
        [...values]
            .map((value) =>
                value.replaceAll('\\', '/')
            )
            .sort((left, right) =>
                left.localeCompare(right)
            );

    if (
        JSON.stringify(normalize(actual)) !==
        JSON.stringify(normalize(expected))
    ) {
        throw new ArtifactPersistenceInvariantError(
            `Gli insiemi di file della fixture non coincidono.`,
            invariant
        );
    }
};

const assertPositiveInteger = (
    value: number,
    path: string
): void => {
    if (
        !Number.isInteger(value) ||
        value <= 0
    ) {
        throw new ArtifactPersistenceInvariantError(
            `${path} deve essere un intero positivo.`,
            'POSITIVE_INTEGER'
        );
    }
};

const assertStringArray = (
    values: readonly string[],
    path: string
): void => {
    if (!Array.isArray(values)) {
        throw new ArtifactPersistenceInvariantError(
            `${path} deve essere un array.`,
            'STRING_ARRAY'
        );
    }

    for (
        const [
            index,
            value
        ] of values.entries()
    ) {
        assertNonEmptyString(
            value,
            `${path}[${index}]`
        );
    }
};

const assertExitCodeArray = (
    values: readonly number[],
    path: string,
    allowEmpty = false
): void => {
    if (
        !Array.isArray(values) ||
        (!allowEmpty && values.length === 0)
    ) {
        throw new ArtifactPersistenceInvariantError(
            allowEmpty
                ? `${path} deve essere un array di exit code.`
                : `${path} deve contenere almeno un exit code.`,
            'EXIT_CODE_ARRAY'
        );
    }

    for (
        const [
            index,
            value
        ] of values.entries()
    ) {
        assertNonNegativeInteger(
            value,
            `${path}[${index}]`
        );
    }

    if (
        new Set(values).size !==
        values.length
    ) {
        throw new ArtifactPersistenceInvariantError(
            `${path} contiene exit code duplicati.`,
            'EXIT_CODE_DUPLICATES'
        );
    }
};

const assertMetadataConsistency = (
    metadata: ExperimentMetadata,
    session: WorkbenchSessionState,
    modelConfig: ExperimentModelConfig
): void => {
    if (metadata.apiBaseUrl !== modelConfig.baseUrl) {
        throw new ArtifactPersistenceInvariantError(
            `metadata.apiBaseUrl non corrisponde ` +
            `a modelConfig.baseUrl.`,
            'MODEL_BASE_URL_MISMATCH'
        );
    }

    if (
        metadata.modelName !==
        modelConfig.modelName
    ) {
        throw new ArtifactPersistenceInvariantError(
            `metadata.modelName non corrisponde ` +
            `a modelConfig.modelName.`,
            'MODEL_NAME_MISMATCH'
        );
    }

    if (
        metadata.seed !==
        modelConfig.seed
    ) {
        throw new ArtifactPersistenceInvariantError(
            `metadata.seed non corrisponde ` +
            `a modelConfig.seed.`,
            'MODEL_SEED_MISMATCH'
        );
    }

    if (
        metadata.temperature !==
        modelConfig.temperature
    ) {
        throw new ArtifactPersistenceInvariantError(
            `metadata.temperature non corrisponde ` +
            `a modelConfig.temperature.`,
            'MODEL_TEMPERATURE_MISMATCH'
        );
    }

    if (
        metadata.topP !==
        modelConfig.topP
    ) {
        throw new ArtifactPersistenceInvariantError(
            `metadata.topP non corrisponde ` +
            `a modelConfig.topP.`,
            'MODEL_TOP_P_MISMATCH'
        );
    }

    if (
        metadata.inferenceTimeoutMs !==
        modelConfig.inferenceTimeoutMs
    ) {
        throw new ArtifactPersistenceInvariantError(
            `metadata.inferenceTimeoutMs non ` +
            `corrisponde alla configurazione ` +
            `effettiva del modello.`,
            'MODEL_TIMEOUT_MISMATCH'
        );
    }

    if (
        session.autonomousStatus === undefined
    ) {
        throw new ArtifactPersistenceInvariantError(
            `session.autonomousStatus deve essere presente ` +
            `per un artifact persistibile.`,
            'AUTONOMOUS_STATUS_REQUIRED'
        );
    }

    if (
        metadata.autonomousStatus !==
        session.autonomousStatus
    ) {
        throw new ArtifactPersistenceInvariantError(
            `metadata.autonomousStatus e ` +
            `session.autonomousStatus devono coincidere.`,
            'AUTONOMOUS_STATUS_MISMATCH'
        );
    }

    if (
        metadata.status !==
        session.autonomousStatus
    ) {
        throw new ArtifactPersistenceInvariantError(
            `metadata.status deve preservare ` +
            `l'outcome autonomo della sessione.`,
            'LEGACY_STATUS_AUTONOMOUS_MISMATCH'
        );
    }
    if (
        metadata.finalizationStatus !==
        session.finalizationStatus
    ) {
        throw new ArtifactPersistenceInvariantError(
            `metadata.finalizationStatus e ` +
            `session.finalizationStatus devono coincidere.`,
            'FINALIZATION_STATUS_MISMATCH'
        );
    }

    if (
        metadata.candidateVerified !==
        session.candidateVerified
    ) {
        throw new ArtifactPersistenceInvariantError(
            `metadata.candidateVerified e ` +
            `session.candidateVerified devono coincidere.`,
            'CANDIDATE_VERIFIED_MISMATCH'
        );
    }

    if (
        metadata.autonomousRunSucceeded !==
        session.autonomousRunSucceeded
    ) {
        throw new ArtifactPersistenceInvariantError(
            `metadata.autonomousRunSucceeded e ` +
            `session.autonomousRunSucceeded devono coincidere.`,
            'AUTONOMOUS_RUN_SUCCESS_MISMATCH'
        );
    }

    if (
        metadata.totalIterations !==
        session.currentIteration
    ) {
        throw new ArtifactPersistenceInvariantError(
            `metadata.totalIterations deve ` +
            `coincidere con session.currentIteration.`,
            'ITERATION_COUNT_MISMATCH'
        );
    }

    if (
        session.currentIteration !==
        session.iterations.length
    ) {
        throw new ArtifactPersistenceInvariantError(
            `session.currentIteration deve ` +
            `coincidere con il numero di iterazioni ` +
            `persistite.`,
            'SESSION_ITERATION_COUNT_MISMATCH'
        );
    }

    if (
        session.currentIteration >
        session.maxIterations
    ) {
        throw new ArtifactPersistenceInvariantError(
            `session.currentIteration non può ` +
            `superare session.maxIterations.`,
            'MAX_ITERATIONS_EXCEEDED'
        );
    }

    const finalVerification =
        session.iterations
            .at(-1)
            ?.verification;

    const expectedCandidateVerified =
        finalVerification?.verified === true;

    if (
        session.candidateVerified !==
        expectedCandidateVerified
    ) {
        throw new ArtifactPersistenceInvariantError(
            `session.candidateVerified non corrisponde ` +
            `al verdetto dell'ultima candidata.`,
            'CANDIDATE_VERIFICATION_MISMATCH'
        );
    }

    const expectedAutonomousRunSucceeded =
        session.autonomousStatus === 'CONVERGED' &&
        session.candidateVerified;

    if (
        session.autonomousRunSucceeded !==
        expectedAutonomousRunSucceeded
    ) {
        throw new ArtifactPersistenceInvariantError(
            `session.autonomousRunSucceeded non è coerente ` +
            `con candidateVerified e autonomousStatus.`,
            'AUTONOMOUS_RUN_SUCCESS_INCONSISTENT'
        );
    }

    const expectedResolutionVerified =
        session.autonomousRunSucceeded;

    if (
        metadata.resolutionVerified !==
        expectedResolutionVerified
    ) {
        throw new ArtifactPersistenceInvariantError(
            `metadata.resolutionVerified non ` +
            `corrisponde al successo autonomo ` +
            `complessivo del run.`,
            'RESOLUTION_MISMATCH'
        );
    }
    if (
        metadata.isHumanAugmented &&
        metadata.finalizationStatus !== 'APPROVED'
    ) {
        throw new ArtifactPersistenceInvariantError(
            `isHumanAugmented può essere true soltanto ` +
            `per una finalizzazione APPROVED.`,
            'HUMAN_AUGMENTATION_FINALIZATION_MISMATCH'
        );
    }

    const telemetry =
        session.cumulativeTelemetry;

    const expectedTotalTokens =
        computeTotalTokens(
            telemetry.promptTokens,
            telemetry.completionTokens,
            telemetry.tokenUsageAvailable
        );

    if (
        metadata.totalTokens !==
        expectedTotalTokens
    ) {
        throw new ArtifactPersistenceInvariantError(
            `metadata.totalTokens non è coerente ` +
            `con la telemetria cumulativa.`,
            'TOTAL_TOKENS_MISMATCH'
        );
    }

    if (
        metadata.tokenUsageAvailable !==
        telemetry.tokenUsageAvailable
    ) {
        throw new ArtifactPersistenceInvariantError(
            `metadata.tokenUsageAvailable non ` +
            `corrisponde alla telemetria cumulativa.`,
            'TOKEN_AVAILABILITY_MISMATCH'
        );
    }

    assertEqualFiniteNumber(
        metadata.totalDurationMs,
        telemetry.totalDurationMs,
        'metadata.totalDurationMs',
        'TOTAL_DURATION_MISMATCH'
    );

    assertEqualFiniteNumber(
        metadata.inferenceDurationMs,
        telemetry.inferenceDurationMs,
        'metadata.inferenceDurationMs',
        'INFERENCE_DURATION_MISMATCH'
    );

    if (
        metadata.oracleDurationMs !==
        telemetry.oracleDurationMs
    ) {
        throw new ArtifactPersistenceInvariantError(
            `metadata.oracleDurationMs non corrisponde ` +
            `alla telemetria cumulativa.`,
            'ORACLE_DURATION_MISMATCH'
        );
    }


    assertEqualFiniteNumber(
        metadata.orchestrationOverheadMs,
        telemetry.orchestrationOverheadMs,
        'metadata.orchestrationOverheadMs',
        'ORCHESTRATION_CPU_MISMATCH'
    );

    if (
        metadata.orchestrationOverheadBasis !==
        'NODE_PROCESS_CPU'
    ) {
        throw new ArtifactPersistenceInvariantError(
            `orchestrationOverheadBasis deve ` +
            `essere NODE_PROCESS_CPU.`,
            'ORCHESTRATION_BASIS'
        );
    }

    const expectedHumanAugmented =
        session.isHumanAugmented ??
        false;

    if (
        metadata.isHumanAugmented !==
        expectedHumanAugmented
    ) {
        throw new ArtifactPersistenceInvariantError(
            `metadata.isHumanAugmented non ` +
            `corrisponde alla sessione.`,
            'HUMAN_AUGMENTATION_MISMATCH'
        );
    }

    assertTimestamp(
        metadata.timestamp
    );
};

const assertTelemetryInvariants = (
    telemetry:
        ComputationalTelemetry,

    path:
        string
): void => {
    assertTokenPair(
        telemetry.promptTokens,
        telemetry.completionTokens,
        telemetry.tokenUsageAvailable,
        path
    );

    assertNonNegativeFiniteNumber(
        telemetry.inferenceDurationMs,
        `${path}.inferenceDurationMs`
    );

    assertOracleDuration(
        telemetry.oracleDurationMs,
        telemetry.oracleDurationAvailable,
        path
    );

    assertNonNegativeFiniteNumber(
        telemetry.orchestrationOverheadMs,
        `${path}.orchestrationOverheadMs`
    );

    assertNonNegativeFiniteNumber(
        telemetry.totalDurationMs,
        `${path}.totalDurationMs`
    );

    assertAgentUsageInvariants(
        telemetry.agentUsage.CODER,
        `${path}.agentUsage.CODER`
    );

    assertAgentUsageInvariants(
        telemetry.agentUsage.REVIEWER,
        `${path}.agentUsage.REVIEWER`
    );

    if (
        telemetry.tokenUsageAvailable
    ) {
        const coder =
            telemetry.agentUsage.CODER;

        const reviewer =
            telemetry.agentUsage.REVIEWER;

        if (
            !coder.tokenUsageAvailable ||
            !reviewer.tokenUsageAvailable
        ) {
            throw new ArtifactPersistenceInvariantError(
                `${path}.tokenUsageAvailable non ` +
                `può essere true se l'usage di un ` +
                `agente è indisponibile.`,
                'AGENT_TOKEN_AVAILABILITY_MISMATCH'
            );
        }

        const expectedPromptTokens =
            (coder.promptTokens ?? 0) +
            (reviewer.promptTokens ?? 0);

        const expectedCompletionTokens =
            (coder.completionTokens ?? 0) +
            (reviewer.completionTokens ?? 0);

        if (
            telemetry.promptTokens !==
            expectedPromptTokens ||
            telemetry.completionTokens !==
            expectedCompletionTokens
        ) {
            throw new ArtifactPersistenceInvariantError(
                `${path} non coincide con la somma ` +
                `dei token per agente.`,
                'AGENT_TOKEN_SUM_MISMATCH'
            );
        }
    }
};

const assertOracleDuration = (
    oracleDurationMs:
        number | null,

    oracleDurationAvailable:
        boolean,

    path:
        string
): void => {
    if (
        typeof oracleDurationAvailable !==
        'boolean'
    ) {
        throw new ArtifactPersistenceInvariantError(
            `${path}.oracleDurationAvailable deve essere boolean.`,
            'ORACLE_DURATION_AVAILABILITY_TYPE'
        );
    }

    if (
        oracleDurationAvailable
    ) {
        if (
            oracleDurationMs === null
        ) {
            throw new ArtifactPersistenceInvariantError(
                `${path}.oracleDurationMs deve essere presente ` +
                `quando oracleDurationAvailable è true.`,
                'ORACLE_DURATION_REQUIRED'
            );
        }

        assertNonNegativeFiniteNumber(
            oracleDurationMs,
            `${path}.oracleDurationMs`
        );

        return;
    }

    if (
        oracleDurationMs !== null
    ) {
        throw new ArtifactPersistenceInvariantError(
            `${path}.oracleDurationMs deve essere null ` +
            `quando oracleDurationAvailable è false.`,
            'UNAVAILABLE_ORACLE_DURATION_MUST_BE_NULL'
        );
    }
};

const assertAgentUsageInvariants = (
    usage:
        AgentUsage,

    path:
        string
): void => {
    assertTokenPair(
        usage.promptTokens,
        usage.completionTokens,
        usage.tokenUsageAvailable,
        path
    );

    assertNonNegativeFiniteNumber(
        usage.inferenceDurationMs,
        `${path}.inferenceDurationMs`
    );
};

const assertTokenPair = (
    promptTokens:
        number | null,

    completionTokens:
        number | null,

    tokenUsageAvailable:
        boolean,

    path:
        string
): void => {
    if (
        typeof tokenUsageAvailable !==
        'boolean'
    ) {
        throw new ArtifactPersistenceInvariantError(
            `${path}.tokenUsageAvailable ` +
            `deve essere boolean.`,
            'TOKEN_AVAILABILITY_TYPE'
        );
    }

    if (tokenUsageAvailable) {
        if (
            typeof promptTokens !== 'number' ||
            typeof completionTokens !== 'number'
        ) {
            throw new ArtifactPersistenceInvariantError(
                `${path} dichiara token disponibili, ` +
                `ma almeno un conteggio è null.`,
                'TOKEN_VALUES_REQUIRED'
            );
        }

        assertNonNegativeInteger(
            promptTokens,
            `${path}.promptTokens`
        );

        assertNonNegativeInteger(
            completionTokens,
            `${path}.completionTokens`
        );

        return;
    }

    if (
        promptTokens !== null ||
        completionTokens !== null
    ) {
        throw new ArtifactPersistenceInvariantError(
            `${path} dichiara token non disponibili, ` +
            `quindi entrambi i conteggi devono ` +
            `essere null.`,
            'UNAVAILABLE_TOKENS_MUST_BE_NULL'
        );
    }
};

const assertTargetSources = (
    targetSources:
        Readonly<Record<string, string>>
): void => {
    assertSourceMap(
        targetSources,
        'targetSources',
        'TARGET_SOURCES_TYPE',
        'TARGET_SOURCE_PATH',
        'TARGET_SOURCE_CONTENT'
    );
};

const computeTotalTokens = (
    promptTokens:
        number | null,

    completionTokens:
        number | null,

    tokenUsageAvailable:
        boolean
): number | null => {
    if (
        !tokenUsageAvailable ||
        promptTokens === null ||
        completionTokens === null
    ) {
        return null;
    }

    return (
        promptTokens +
        completionTokens
    );
};

const assertEqualFiniteNumber = (
    actual:
        number,

    expected:
        number,

    path:
        string,

    invariant:
        string
): void => {
    assertNonNegativeFiniteNumber(
        actual,
        path
    );

    assertNonNegativeFiniteNumber(
        expected,
        `${path}.expected`
    );

    if (actual !== expected) {
        throw new ArtifactPersistenceInvariantError(
            `${path} non corrisponde ` +
            `alla telemetria della sessione.`,
            invariant
        );
    }
};

const assertNonNegativeInteger = (
    value:
        number,

    path:
        string
): void => {
    if (
        !Number.isInteger(value) ||
        value < 0
    ) {
        throw new ArtifactPersistenceInvariantError(
            `${path} deve essere un intero ` +
            `non negativo.`,
            'NON_NEGATIVE_INTEGER'
        );
    }
};

const assertFiniteNumber = (
    value:
        number,

    path:
        string
): void => {
    if (
        typeof value !== 'number' ||
        !Number.isFinite(value)
    ) {
        throw new ArtifactPersistenceInvariantError(
            `${path} deve essere un numero finito.`,
            'FINITE_NUMBER'
        );
    }
};

const assertNonNegativeFiniteNumber = (
    value:
        number,

    path:
        string
): void => {
    assertFiniteNumber(
        value,
        path
    );

    if (value < 0) {
        throw new ArtifactPersistenceInvariantError(
            `${path} non può essere negativo.`,
            'NON_NEGATIVE_NUMBER'
        );
    }
};

const assertNonEmptyString = (
    value:
        string,

    path:
        string
): void => {
    if (
        typeof value !== 'string' ||
        value.trim().length === 0
    ) {
        throw new ArtifactPersistenceInvariantError(
            `${path} deve essere una stringa ` +
            `non vuota.`,
            'NON_EMPTY_STRING'
        );
    }
};

const assertTimestamp = (
    value:
        string
): void => {
    assertNonEmptyString(
        value,
        'metadata.timestamp'
    );

    const parsed =
        Date.parse(value);

    if (
        !Number.isFinite(parsed)
    ) {
        throw new ArtifactPersistenceInvariantError(
            `metadata.timestamp non è ` +
            `una data valida.`,
            'TIMESTAMP'
        );
    }
};

const assertNoNonFiniteNumbers = (
    value:
        unknown,

    path:
        string
): void => {
    if (
        typeof value === 'number'
    ) {
        if (!Number.isFinite(value)) {
            throw new ArtifactPersistenceInvariantError(
                `${path} contiene un numero non finito.`,
                'NON_FINITE_VALUE'
            );
        }

        return;
    }

    if (
        value === null ||
        value === undefined ||
        typeof value !== 'object'
    ) {
        return;
    }

    if (Array.isArray(value)) {
        value.forEach(
            (
                item,
                index
            ) => {
                assertNoNonFiniteNumbers(
                    item,
                    `${path}[${index}]`
                );
            }
        );

        return;
    }

    for (
        const [
            key,
            nestedValue
        ] of Object.entries(
            value
        )
    ) {
        assertNoNonFiniteNumbers(
            nestedValue,
            `${path}.${key}`
        );
    }
};

const errorMessage = (
    error:
        unknown
): string =>
    error instanceof Error
        ? error.message
        : String(error);
