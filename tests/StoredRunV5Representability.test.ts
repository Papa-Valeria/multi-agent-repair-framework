import { afterEach, describe, expect, it, jest } from '@jest/globals';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import {
    CoderAgent,
    CoderModelInvocationError,
    CoderOutputExtractionError
} from '../src/agents/CoderAgent.js';
import { ReviewerAgent } from '../src/agents/ReviewerAgent.js';
import { createFixtureIdentity } from '../src/experiments/FixtureIdentity.js';
import { createSingleTreatmentExecutionPlan } from '../src/experiments/ReplicationExecutionPlan.js';
import { GitManager } from '../src/git/GitManager.js';
import { validatePatchStructure } from '../src/git/UnifiedDiff.js';
import { OpenAICompatibleClient } from '../src/inference/OpenAICompatibleClient.js';
import { ContextBuilder } from '../src/orchestration/ContextBuilder.js';
import { RefinementFSM } from '../src/orchestration/RefinementFSM.js';
import { assertStoredRunV5Invariants, isStoredRunV5, parseStoredRunV5 } from '../src/telemetry/ArtifactPersistenceInvariants.js';
import { TelemetryStorage, type StoredRunV5SaveContext } from '../src/telemetry/TelemetryStorage.js';
import { TelemetryTracker } from '../src/telemetry/TelemetryTracker.js';
import type { ExperimentMode } from '../src/types/analytics.js';
import type { OracleResult } from '../src/types/domain.js';
import { PATCH_HASH_V1, type StoredRunV5 } from '../src/types/experimentV5.js';
import { BuildSyntaxOracle } from '../src/verification/BuildSyntaxOracle.js';
import { DEFAULT_ORACLE_PROFILE } from '../src/verification/OracleDecision.js';
import { DEFAULT_SEMGREP_PROFILE } from '../src/verification/SemgrepProfile.js';
import { SemgrepEngine } from '../src/verification/SemgrepEngine.js';
import { TestHarness } from '../src/verification/TestHarness.js';
import { BUILD_MANIFEST_PREFIX } from '../src/verification/BuildEvidence.js';

const patch = [
    '--- a/src/target.py',
    '+++ b/src/target.py',
    '@@ -1 +1 @@',
    '-return False',
    '+return True'
].join('\n');
const malformedPatch = patch.replace('@@ -1 +1 @@', '@@ -1,2 +1,2 @@');
const scopePatch = patch.replaceAll('src/target.py', 'src/outside.py');
const createPatch = [
    'diff --git a/src/generated.py b/src/generated.py',
    'new file mode 100644',
    '--- /dev/null',
    '+++ b/src/generated.py',
    '@@ -0,0 +1 @@',
    '+return True'
].join('\n');
const modelConfig = {
    baseUrl: 'http://localhost:11434/v1',
    modelName: 'representability-model',
    seed: 1,
    temperature: 0,
    topP: 1,
    inferenceTimeoutMs: 5_000
} as const;
const functionalTestOracleConfig = {
    command: process.execPath,
    args: ['-e', 'console.log("1 passed in 0.01s")'],
    cwd: '.',
    timeoutMs: 5_000,
    oracleFiles: [],
    envAllowList: [],
    expectedExitPolicy: {
        passExitCodes: [0],
        failExitCodes: [1],
        executionErrorExitCodes: []
    },
    allowImplicitDiscovery: true
} as const;

type Scenario =
    | 'structural-fail'
    | 'scope-fail'
    | 'applicability-fail'
    | 'normalized-second-fail'
    | 'normalization-unavailable'
    | 'normalization-exception'
    | 'applicability-exception'
    | 'normalized-applicability-exception'
    | 'normalized-applicability-execution-error'
    | 'normalized-pass'
    | 'applicability-execution-error'
    | 'model-failure'
    | 'extraction-failure'
    | 'apply-failure'
    | 'normalized-apply-failure'
    | 'build-pass'
    | 'build-pass-complete'
    | 'build-pass-incomplete'
    | 'build-pass-empty'
    | 'build-fail'
    | 'build-execution-error'
    | 'build-unavailable'
    | 'create-build-pass'
    | 'create-build-included'
    | 'create-build-missing'
    | 'semgrep-fail'
    | 'semgrep-execution-error';

const representableScenarios: readonly Scenario[] = [
    'structural-fail', 'scope-fail', 'applicability-fail',
    'normalized-second-fail', 'normalization-unavailable', 'normalization-exception',
    'model-failure', 'extraction-failure',
    'apply-failure', 'normalized-apply-failure',
    'build-fail', 'build-execution-error', 'build-unavailable',
    'applicability-exception',
    'normalized-applicability-exception', 'applicability-execution-error',
    'normalized-applicability-execution-error', 'normalized-pass',
    'build-pass', 'create-build-pass',
    'build-pass-complete', 'build-pass-incomplete', 'build-pass-empty',
    'create-build-included', 'create-build-missing',
    'semgrep-fail', 'semgrep-execution-error'
];

const applicability = (
    selectedPatch: string,
    status: 'PASS' | 'FAIL' | 'EXECUTION_ERROR'
): OracleResult<'APPLICABILITY'> => ({
    oracle: 'APPLICABILITY',
    required: true,
    status,
    durationMs: 0,
    summary: `Controlled applicability ${status}`,
    evidence: {
        applyMode: status === 'PASS' ? 'GIT' : 'NOT_APPLICABLE',
        patchHash: PATCH_HASH_V1(selectedPatch),
        ...(status !== 'PASS' ? { reason: `Controlled applicability ${status}` } : {})
    }
});

describe('StoredRunV5 runtime representability boundaries', () => {
    let directory: string | undefined;
    let repositoryDirectory: string | undefined;

    afterEach(async () => {
        jest.restoreAllMocks();
        if (directory !== undefined) {
            await fs.rm(directory, { recursive: true, force: true });
            directory = undefined;
        }
        if (repositoryDirectory !== undefined) {
            await fs.rm(repositoryDirectory, { recursive: true, force: true });
            repositoryDirectory = undefined;
        }
    });

    const execute = async (scenario: Scenario, mode: ExperimentMode) => {
        directory = await fs.mkdtemp(path.join(os.tmpdir(), 'v5-representability-'));
        repositoryDirectory = await fs.mkdtemp(path.join(os.tmpdir(), 'v5-build-inputs-'));
        const plan = createSingleTreatmentExecutionPlan(mode);
        const tracker = new TelemetryTracker();
        tracker.startRun();
        const client = new OpenAICompatibleClient({
            ...modelConfig,
            model: modelConfig.modelName
        }, tracker);
        const coder = new CoderAgent(client);
        const reviewer = new ReviewerAgent(client);
        const contextBuilder = new ContextBuilder(directory);
        jest.spyOn(contextBuilder, 'buildInitialPayload').mockResolvedValue('controlled request');
        jest.spyOn(contextBuilder, 'buildTechnicalRetryPayload').mockReturnValue('controlled retry');
        const normalizationSelected = scenario.startsWith('normalized-');
        const rawPatch = scenario === 'structural-fail' || normalizationSelected
            ? malformedPatch
            : scenario === 'scope-fail'
                ? scopePatch
                : scenario.startsWith('create-') ? createPatch : patch;
        const coderCall = jest.spyOn(coder, 'generatePatch').mockImplementation(async () => {
            tracker.recordLLMUsage('CODER', 0, 0, 0);
            if (scenario === 'model-failure') {
                throw new CoderModelInvocationError('controlled model failure');
            }
            if (scenario === 'extraction-failure') {
                throw new CoderOutputExtractionError('controlled extraction failure');
            }
            return rawPatch;
        });
        const reviewCall = jest.spyOn(reviewer, 'review').mockRejectedValue(
            new Error('controlled reviewer failure')
        );
        const git = new GitManager(directory);
        jest.spyOn(git, 'getHead').mockResolvedValue('initial-head');
        jest.spyOn(git, 'assertWorkingTreeClean').mockResolvedValue(undefined);
        const rollback = jest.spyOn(git, 'rollback').mockResolvedValue({
            status: 'SUCCESS',
            initialHead: 'initial-head',
            finalHead: 'initial-head',
            repositoryClean: true,
            workingTreeStatus: ''
        });
        const applicabilityCall = jest.spyOn(git, 'evaluateApplicabilityWithStructure')
            .mockImplementation(async (selectedPatch, _scope, _required, onValidated) => {
                const structure = validatePatchStructure(selectedPatch);
                onValidated?.(structure);
                if (scenario === 'applicability-exception' ||
                    (scenario === 'normalized-applicability-exception' && selectedPatch === patch)) {
                    throw new Error('controlled applicability exception');
                }
                const status = scenario === 'applicability-execution-error' ||
                    (scenario === 'normalized-applicability-execution-error' && selectedPatch === patch)
                    ? 'EXECUTION_ERROR'
                    : !structure.valid || scenario === 'scope-fail' ||
                        scenario === 'applicability-fail' || scenario === 'normalized-second-fail' ||
                        scenario === 'normalization-unavailable' || scenario === 'normalization-exception'
                        ? 'FAIL' : 'PASS';
                return {
                    result: applicability(selectedPatch, status),
                    structuralViolations: structure.violations
                };
            });
        const normalize = jest.spyOn(git, 'normalizeRejectedPatch').mockImplementation(async () => {
            if (scenario === 'normalization-exception') {
                throw new Error('controlled normalization exception');
            }
            return normalizationSelected ? patch : null;
        });
        const apply = jest.spyOn(git, 'applyPatch').mockImplementation(async () => {
            if (scenario === 'apply-failure' || scenario === 'normalized-apply-failure') {
                throw new Error('controlled apply failure');
            }
            await fs.writeFile(path.join(
                repositoryDirectory!, 'src',
                scenario.startsWith('create-') ? 'generated.py' : 'target.py'
            ), 'return True\n');
            return 'GIT';
        });
        const coverageReported = [
            'build-pass-complete', 'build-pass-incomplete', 'build-pass-empty',
            'create-build-included', 'create-build-missing'
        ].includes(scenario);
        const compiledFiles = scenario === 'build-pass-complete' ? ['src/target.py']
            : scenario === 'create-build-included' ? ['src/generated.py']
                : scenario === 'build-pass-incomplete' ? ['src/other.py'] : [];
        await fs.mkdir(path.join(repositoryDirectory, 'src'));
        for (const file of ['target.py', 'other.py']) {
            await fs.writeFile(path.join(repositoryDirectory, 'src', file), 'return False\n');
        }
        const compilerScript = [
            'const fs = require("node:fs");',
            'const files = process.argv.slice(1);',
            'for (const file of files) new Function(fs.readFileSync(file, "utf8"));',
            `console.log(${JSON.stringify(BUILD_MANIFEST_PREFIX)} + JSON.stringify({files}));`
        ].join('\n');
        const buildOracleConfig = {
            command: scenario === 'build-execution-error'
                ? '__missing_build_oracle_command__' : process.execPath,
            args: coverageReported ? ['-e', compilerScript, ...compiledFiles]
                : ['-e', scenario === 'build-fail' ? 'process.exit(1)' : 'process.exit(0)'],
            timeoutMs: 5_000,
            envAllowList: []
        };
        const build = new BuildSyntaxOracle(repositoryDirectory);
        const buildCall = jest.spyOn(build, 'evaluate');
        const semgrepConfig = { command: 'semgrep', timeoutMs: 5_000, envAllowList: [] };
        const semgrep = new SemgrepEngine(directory, semgrepConfig, DEFAULT_SEMGREP_PROFILE);
        const semgrepCall = jest.spyOn(semgrep, 'evaluate').mockResolvedValue({
            oracle: 'SEMGREP',
            status: scenario === 'semgrep-execution-error' ? 'EXECUTION_ERROR'
                : scenario === 'semgrep-fail' ? 'FAIL' : 'PASS',
            required: true,
            durationMs: 0,
            summary: 'Controlled Semgrep observation',
            evidence: {
                findings: scenario === 'semgrep-fail' ? [{
                    ruleId: 'controlled-rule',
                    path: 'src/target.py',
                    startLine: 1,
                    endLine: 1,
                    message: 'controlled finding',
                    severity: 'ERROR'
                }] : [],
                scannedFiles: ['src/target.py'],
                ...(scenario === 'semgrep-execution-error'
                    ? { executionError: 'controlled Semgrep execution error' } : {})
            }
        });
        const testHarness = new TestHarness();
        const testCall = jest.spyOn(testHarness, 'evaluate');
        const category = scenario.startsWith('create-') ? 'CREATE' : 'REPAIR';
        const targetSources = scenario.startsWith('create-')
            ? { 'src/generated.py': '' } : { 'src/target.py': 'return False\n' };
        const testSources = { 'tests/test_target.py': 'assert target()\n' };
        const params = {
            issueSpec: 'Correct target behavior.',
            targetFiles: Object.keys(targetSources),
            testFiles: Object.keys(testSources),
            category,
            ...(scenario !== 'build-unavailable' ? { buildOracleConfig } : {}),
            functionalTestOracleConfig
        } as const;
        const fsm = new RefinementFSM(
            'representability-task', git, semgrep, testHarness, build, coder, reviewer,
            contextBuilder, tracker, { maxIterations: 1, maxTechnicalAttempts: 1 },
            undefined, plan.replication
        );
        const session = mode === 'BASELINE'
            ? await fsm.runBaseline(params) : await fsm.runLoop(params);
        const runtimeRecords = fsm.getV5RuntimeRecords();
        const context: StoredRunV5SaveContext = {
            mode,
            modelConfig,
            category,
            experimentProfile: {
                oracleProfileId: DEFAULT_ORACLE_PROFILE.id,
                promptProfileId: 'representability-prompt',
                semgrepProfileId: DEFAULT_SEMGREP_PROFILE.id,
                buildOracleConfig,
                functionalTestOracleConfig,
                semgrepConfig,
                modelConfig,
                limits: { maxIterations: 1, maxTechnicalAttempts: 1 },
                fixture: {
                    id: createFixtureIdentity({
                        category, issueSpec: params.issueSpec, targetSources, testSources
                    }),
                    taskId: session.taskId,
                    category,
                    targetFiles: params.targetFiles,
                    testFiles: params.testFiles,
                    issueSpec: params.issueSpec
                }
            },
            targetSources,
            testSources,
            fixtureVersion: '1.0.0',
            runtimeIdentity: { runtime: process.version, identityObserved: true },
            semgrepProfile: DEFAULT_SEMGREP_PROFILE,
            oracleRequirements: DEFAULT_ORACLE_PROFILE.requirements,
            plannedReplicationIdentity: plan.replication,
            runtimeReplicationIdentity: plan.replication,
            runtimeRecords
        };
        const calls = () => [
            coderCall, reviewCall, applicabilityCall, normalize, apply, rollback,
            buildCall, semgrepCall, testCall
        ].map((call) => call.mock.calls.length);
        return {
            session, context, fsm, calls, apply, buildCall, semgrepCall, testCall,
            applicabilityCall, normalize, storage: new TelemetryStorage(directory)
        };
    };

    describe.each(['BASELINE', 'MULTI_AGENT'] as const)('%s producer', (mode) => {
        it.each(representableScenarios)('saves, reads and replays %s without execution', async (scenario) => {
            const runtime = await execute(scenario, mode);
            const records = runtime.context.runtimeRecords;
            expect(records.materializationBlockers).toEqual([]);
            expect(records.coderInvocations).toHaveLength(1);
            expect(records.technicalAttempts).toHaveLength(1);
            const callsBefore = runtime.calls();
            const runId = await runtime.storage.saveRun(runtime.session, runtime.context);
            const run = await runtime.storage.getRun(runId);
            if (run?.schemaVersion !== 5) {
                throw new Error('Expected a V5 artifact, never a legacy fallback.');
            }
            expect(() => assertStoredRunV5Invariants(run)).not.toThrow();
            expect(run.coderInvocations).toEqual(records.coderInvocations);
            expect(run.technicalAttempts).toEqual(records.technicalAttempts);
            expect(run.observationVersion).toBe(1);
            expect(run.technicalGateObservations).toEqual(records.technicalGateObservations);
            expect(run.candidates).toEqual(records.candidates);
            expect(run.semanticIterations).toEqual(records.semanticIterations);
            expect(run.session.failure).toEqual(runtime.session.failure);
            expect(run.session.terminationReason).toBe(runtime.session.terminationReason);
            expect(await runtime.storage.getRun(runId)).toEqual(run);
            const gates = run.technicalGateObservations!;
            if (scenario === 'model-failure' || scenario === 'extraction-failure') {
                expect(gates).toEqual([]);
            } else {
                expect(gates).toHaveLength(scenario.startsWith('normalized-') ? 2 : 1);
                expect(gates[0]).toMatchObject({
                    technicalAttempt: 1, sequence: 1, representation: 'RAW',
                    patchHash: PATCH_HASH_V1(scenario === 'scope-fail' ? scopePatch
                        : scenario === 'structural-fail' || scenario.startsWith('normalized-')
                            ? malformedPatch : scenario.startsWith('create-') ? createPatch : patch)
                });
                if (gates.length === 2) {
                    expect(gates[0]?.result?.status).toBe('FAIL');
                    expect(gates[1]).toMatchObject({
                        technicalAttempt: 1, sequence: 2, representation: 'NORMALIZED',
                        patchHash: PATCH_HASH_V1(patch)
                    });
                }
            }
            expect(runtime.calls()).toEqual(callsBefore);
            expect(await fs.readdir(directory!)).toEqual([
                expect.stringMatching(new RegExp(`_${runId}\\.json$`))
            ]);
            if (scenario.startsWith('build-') || scenario.startsWith('create-') ||
                scenario.startsWith('semgrep-') || scenario === 'normalized-pass') {
                expect(records.semanticIterations).toHaveLength(1);
                expect(runtime.apply).toHaveBeenCalledTimes(1);
                if (scenario === 'build-fail' || scenario === 'build-execution-error') {
                    expect(runtime.semgrepCall).not.toHaveBeenCalled();
                    expect(runtime.testCall).not.toHaveBeenCalled();
                    expect(records.semanticIterations[0]?.oracleObservations.slice(2))
                        .toMatchObject([
                            { status: 'BLOCKED', blockedBy: 'BUILD_SYNTAX' },
                            { status: 'BLOCKED', blockedBy: 'BUILD_SYNTAX' }
                        ]);
                } else if (scenario === 'build-unavailable') {
                    expect(records.semanticIterations[0]?.oracleObservations[1]).toMatchObject({
                        status: 'NOT_AVAILABLE',
                        buildEvidence: { version: 1, coverage: { status: 'NOT_AVAILABLE' } }
                    });
                } else {
                    const observation = run.semanticIterations[0]!.oracleObservations[1]!;
                    expect(observation).toMatchObject({ status: 'PASS' });
                    const coverage = observation.buildEvidence!.coverage;
                    if (scenario.includes('complete') || scenario.includes('empty') ||
                        scenario === 'create-build-included' || scenario === 'create-build-missing') {
                        expect(coverage.status).toBe('OBSERVED');
                        if (coverage.status !== 'OBSERVED') {
                            throw new Error('Expected real command manifest.');
                        }
                        expect(coverage.manifest.files).toEqual(
                            scenario === 'build-pass-complete' ? ['src/target.py']
                                : scenario === 'build-pass-incomplete' ? ['src/other.py']
                                    : scenario === 'create-build-included' ? ['src/generated.py'] : []
                        );
                        const complete = coverage.requiredFiles.every(
                            (file) => coverage.manifest.files.includes(file)
                        );
                        expect(complete).toBe(
                            scenario === 'build-pass-complete' || scenario === 'create-build-included'
                        );
                    } else {
                        expect(coverage).toEqual({ status: 'NOT_AVAILABLE' });
                    }
                    if (scenario === 'semgrep-execution-error') {
                        expect(runtime.testCall).not.toHaveBeenCalled();
                        expect(records.semanticIterations[0]?.oracleObservations[3])
                            .toMatchObject({ status: 'BLOCKED', blockedBy: 'SEMGREP' });
                    } else {
                        expect(runtime.testCall).toHaveBeenCalledTimes(1);
                    }
                }
            } else if (scenario === 'applicability-exception' ||
                scenario === 'normalized-applicability-exception' ||
                scenario === 'applicability-execution-error' ||
                scenario === 'normalized-applicability-execution-error') {
                expect(runtime.apply).not.toHaveBeenCalled();
                expect(records.candidates).toEqual([]);
                expect(records.semanticIterations).toEqual([]);
                expect(records.technicalAttempts).toMatchObject([{
                    outcome: 'ORACLE_EXECUTION_ERROR', candidateOrdinal: null,
                    patch: {
                        rawPatch: scenario.startsWith('normalized-') ? malformedPatch : patch,
                        normalizedPatch: scenario.startsWith('normalized-') ? patch : null,
                        appliedPatch: null
                    }
                }]);
                expect(runtime.session.status).toBe('INFRASTRUCTURE_ERROR');
                expect(run.technicalGateObservations).toHaveLength(
                    scenario.startsWith('normalized-') ? 2 : 1
                );
                const last = run.technicalGateObservations!.at(-1)!;
                if (scenario.endsWith('exception')) {
                    expect(last).toMatchObject({
                        result: null,
                        error: { category: 'ORACLE_EXECUTION_FAILURE', phase: 'PATCH_VALIDATION' }
                    });
                } else {
                    expect(last.result?.status).toBe('EXECUTION_ERROR');
                    expect(last.error).toBeUndefined();
                }
            } else if (scenario === 'apply-failure' || scenario === 'normalized-apply-failure') {
                    expect(runtime.apply).toHaveBeenCalledTimes(1);
                    expect(runtime.session.failure?.category).toBe('PATCH_APPLICATION_FAILURE');
                    expect(runtime.session.status).toBe('INFRASTRUCTURE_ERROR');
                    expect(runtime.session.iterations.at(-1)?.verification.oracleResults)
                        .toMatchObject([{ oracle: 'APPLICABILITY', status: 'PASS' }]);
                    expect(records.candidates).toMatchObject([{
                        applicability: { status: 'PASS', reason: null },
                        patch: {
                            rawPatch: scenario === 'normalized-apply-failure' ? malformedPatch : patch,
                            normalizedPatch: scenario === 'normalized-apply-failure' ? patch : null,
                            appliedPatch: null,
                            appliedPatchHash: null,
                            finalAutonomousVerifiedPatchHash: null
                        }
                    }]);
                    expect(records.technicalAttempts).toMatchObject([{
                        outcome: 'CANDIDATE_REJECTED',
                        error: { category: 'PATCH_APPLICATION_FAILURE' }
                    }]);
                    expect(records.semanticIterations).toEqual([]);
                    expect(runtime.buildCall).not.toHaveBeenCalled();
                    for (const invalidRecords of [
                        {
                            ...records,
                            technicalAttempts: records.technicalAttempts.map((attempt) => ({
                                ...attempt,
                                error: {
                                    ...runtime.session.failure!,
                                    category: 'PATCH_NOT_APPLICABLE' as const
                                }
                            }))
                        },
                        {
                            ...records,
                            candidates: records.candidates.map((candidate) => ({
                                ...candidate,
                                patch: { ...candidate.patch, appliedPatchHash: PATCH_HASH_V1(patch) }
                            }))
                        },
                        {
                            ...records,
                            technicalAttempts: records.technicalAttempts.map((attempt) => ({
                                ...attempt, outcome: 'CANDIDATE_APPLIED' as const
                            }))
                        },
                        {
                            ...records,
                            candidates: records.candidates.map((candidate) => ({
                                ...candidate,
                                patch: {
                                    ...candidate.patch,
                                    finalAutonomousVerifiedPatchHash: PATCH_HASH_V1(patch)
                                }
                            }))
                        },
                        {
                            ...records,
                            candidates: records.candidates.map((candidate) => ({
                                ...candidate,
                                patch: {
                                    ...candidate.patch,
                                    ...(candidate.patch.normalizedPatch === null
                                        ? { rawPatchHash: '0'.repeat(64) }
                                        : { normalizedPatchHash: '0'.repeat(64) })
                                }
                            }))
                        },
                        {
                            ...records,
                            candidates: records.candidates.map((candidate) => ({
                                ...candidate,
                                patch: {
                                    ...candidate.patch,
                                    ...(candidate.patch.normalizedPatch === null
                                        ? { rawPatch: scopePatch, rawPatchHash: PATCH_HASH_V1(scopePatch) }
                                        : {
                                            normalizedPatch: scopePatch,
                                            normalizedPatchHash: PATCH_HASH_V1(scopePatch)
                                        })
                                }
                            }))
                        }
                    ]) {
                        await expect(runtime.storage.saveRun(runtime.session, {
                            ...runtime.context, runtimeRecords: invalidRecords
                        })).rejects.toThrow();
                    }
                    expect(await fs.readdir(directory!)).toHaveLength(1);
            } else {
                expect(records.semanticIterations).toEqual([]);
                expect(runtime.apply).not.toHaveBeenCalled();
                expect(runtime.buildCall).not.toHaveBeenCalled();
                if (scenario === 'model-failure' || scenario === 'extraction-failure') {
                    expect(records.candidates).toEqual([]);
                } else {
                    expect(records.candidates).toHaveLength(1);
                    expect(records.candidates[0]).toMatchObject({
                        applicability: { status: 'FAIL' },
                        patch: {
                            rawPatch: scenario === 'scope-fail' ? scopePatch
                                : scenario === 'structural-fail' || scenario === 'normalized-second-fail'
                                    ? malformedPatch : patch,
                            normalizedPatch: scenario === 'normalized-second-fail' ? patch : null,
                            appliedPatch: null,
                            appliedPatchHash: null,
                            finalAutonomousVerifiedPatchHash: null
                        }
                    });
                    expect(runtime.session.status).toBe(
                        scenario === 'normalization-exception' ? 'INFRASTRUCTURE_ERROR' : 'UNRESOLVED'
                    );
                    if (scenario === 'normalization-exception') {
                        expect(run.session.failure).toMatchObject({
                            phase: 'PATCH_VALIDATION',
                            category: 'UNKNOWN_FAILURE',
                            message: 'controlled normalization exception'
                        });
                    }
                    expect(runtime.applicabilityCall).toHaveBeenCalledTimes(
                        scenario === 'normalized-second-fail' ? 2 : 1
                    );
                }
            }
        });

        it('Phase8C rejects malformed amended gates on parse and read without fallback', async () => {
            const runtime = await execute('normalized-applicability-exception', mode);
            const runId = await runtime.storage.saveRun(runtime.session, runtime.context);
            const run = await runtime.storage.getRun(runId);
            if (run?.schemaVersion !== 5) throw new Error('Expected amended V5.');
            const gates = run.technicalGateObservations!;
            const mutations: ReadonlyArray<readonly [string, (value: StoredRunV5) => unknown]> = [
                ['missing evaluations', (value) => ({ ...value, technicalGateObservations: [] })],
                ['orphan', (value) => ({ ...value, technicalGateObservations: gates.map(
                    (gate) => ({ ...gate, technicalAttempt: 999 })
                ) })],
                ['duplicate ID', (value) => ({ ...value, technicalGateObservations: gates.map(
                    (gate) => ({ ...gate, evaluationId: gates[0]!.evaluationId })
                ) })],
                ['duplicate sequence', (value) => ({
                    ...value, technicalGateObservations: [
                        gates[0], { ...gates[1], sequence: 1, representation: 'RAW' }
                    ]
                })],
                ['unknown patch hash', (value) => ({ ...value, technicalGateObservations: gates.map(
                    (gate) => ({ ...gate, patchHash: '0'.repeat(64) })
                ) })],
                ['second without first', (value) => ({ ...value, technicalGateObservations: [gates[1]] })],
                ['second without normalization', (value) => ({
                    ...value, technicalAttempts: value.technicalAttempts.map((attempt) => ({
                        ...attempt, patch: {
                            ...attempt.patch!, normalization: 'NONE',
                            normalizedPatch: null, normalizedPatchHash: null
                        }
                    }))
                })],
                ['missing exception evidence', (value) => ({
                    ...value, technicalGateObservations: gates.map((gate) => {
                        const { error: _error, ...withoutError } = gate;
                        return withoutError;
                    })
                })],
                ['fabricated applied provenance without candidate', (value) => ({
                    ...value, technicalAttempts: value.technicalAttempts.map((attempt) => ({
                        ...attempt,
                        patch: {
                            ...attempt.patch!,
                            appliedPatch: patch,
                            appliedPatchHash: PATCH_HASH_V1(patch),
                            applyMode: 'GIT'
                        }
                    }))
                })],
                ['fabricated rejection for absent result', (value) => ({
                    ...value,
                    technicalAttempts: value.technicalAttempts.map((attempt) => ({
                        ...attempt, patch: undefined, candidateOrdinal: 1,
                        outcome: 'CANDIDATE_REJECTED',
                        error: { ...attempt.error, category: 'PATCH_NOT_APPLICABLE' }
                    })),
                    candidates: [{
                        candidateOrdinal: 1,
                        semanticIterationTarget: value.technicalAttempts[0]!.semanticIterationTarget,
                        coderInvocationId: value.technicalAttempts[0]!.coderInvocationId,
                        applicability: { status: 'FAIL', reason: 'fabricated rejection' },
                        patch: value.technicalAttempts[0]!.patch
                    }]
                })],
                ['execution error without evidence', (value) => ({
                    ...value, technicalGateObservations: gates.map((gate) => ({
                        ...gate,
                        result: gate.result === null ? {
                            oracle: 'APPLICABILITY', required: true, durationMs: 0,
                            status: 'EXECUTION_ERROR', summary: 'failed',
                            evidence: { applyMode: 'NOT_APPLICABLE', patchHash: gate.patchHash }
                        } : gate.result,
                        error: undefined
                    }))
                })],
                ['missing discriminator', (value) => ({ ...value, observationVersion: undefined })]
            ];
            const [filename] = await fs.readdir(directory!);
            const artifactPath = path.join(directory!, filename!);
            const original = await fs.readFile(artifactPath, 'utf8');
            const before = runtime.calls();
            for (const [label, mutate] of mutations) {
                const invalid = mutate(run);
                expect({ label, valid: isStoredRunV5(invalid) }).toEqual({ label, valid: false });
                expect(() => parseStoredRunV5(invalid)).toThrow();
                await fs.writeFile(artifactPath, JSON.stringify(invalid), 'utf8');
                await expect(runtime.storage.getRun(runId)).rejects.toThrow();
            }
            await fs.writeFile(artifactPath, original, 'utf8');
            expect(await runtime.storage.getRun(runId)).toEqual(run);
            expect(runtime.calls()).toEqual(before);
            expect(await fs.readdir(directory!)).toHaveLength(1);
        });

        it('Phase8C rejects tampered manifest hashes and source reports at the manifest invariant', async () => {
            const runtime = await execute('build-pass-complete', mode);
            const records = runtime.context.runtimeRecords;
            const build = records.semanticIterations[0]!.oracleObservations[1]!;
            const buildEvidence = build.buildEvidence!;
            if (buildEvidence.coverage.status !== 'OBSERVED') throw new Error('Expected compiled-file evidence.');
            const coverage = buildEvidence.coverage;
            for (const changed of [
                { ...coverage, manifestHash: '0'.repeat(64) },
                { ...coverage, manifest: { files: ['src/other.py'] } },
                { ...coverage, requiredFiles: ['src/other.py'] },
                { ...coverage, requiredFiles: [...coverage.requiredFiles, 'src/other.py'] }
            ]) {
                const invalidEvidence = { version: 1 as const, coverage: changed };
                const invalidRecords = {
                    ...records,
                    semanticIterations: records.semanticIterations.map((iteration) => ({
                        ...iteration,
                        oracleObservations: iteration.oracleObservations.map((observation) => {
                            if (observation.oracle !== 'BUILD_SYNTAX' ||
                                observation.evidence === null || !('exitCode' in observation.evidence)) {
                                return observation;
                            }
                            return {
                                ...observation, buildEvidence: invalidEvidence,
                                evidence: { ...observation.evidence, buildEvidence: invalidEvidence }
                            };
                        })
                    }))
                };
                await expect(runtime.storage.saveRun(runtime.session, {
                    ...runtime.context, runtimeRecords: invalidRecords
                })).rejects.toMatchObject({ invariant: 'BUILD_MANIFEST' });
            }
            expect(await fs.readdir(directory!)).toEqual([]);
        });

        it('Phase8C rejects candidate/result disagreement and fabricated coverage', async () => {
            const runtime = await execute('normalized-pass', mode);
            const runId = await runtime.storage.saveRun(runtime.session, runtime.context);
            const run = await runtime.storage.getRun(runId);
            if (run?.schemaVersion !== 5) throw new Error('Expected amended V5.');
            const invalidGate = {
                ...runtime.context.runtimeRecords,
                technicalGateObservations: run.technicalGateObservations!.map((gate) => ({
                    ...gate,
                    result: applicability(gate.sequence === 1 ? malformedPatch : patch, 'FAIL')
                }))
            };
            await expect(runtime.storage.saveRun(runtime.session, {
                ...runtime.context, runtimeRecords: invalidGate
            })).rejects.toMatchObject({ invariant: 'GATE_CANDIDATE_RESULT' });
            expect(() => parseStoredRunV5({
                ...run,
                semanticIterations: run.semanticIterations.map((iteration) => ({
                    ...iteration,
                    oracleObservations: iteration.oracleObservations.map((observation) =>
                        observation.oracle === 'BUILD_SYNTAX'
                            ? {
                                ...observation,
                                buildCoverage: {
                                    status: 'NOT_AVAILABLE', proof: null,
                                    requiredFiles: [], coveredFiles: [], manifestHash: null
                                }
                            }
                            : observation
                    )
                }))
            })).toThrow(expect.objectContaining({ invariant: 'BUILD_COVERAGE_AMBIGUITY' }));
            expect(() => parseStoredRunV5({
                ...run,
                semanticIterations: run.semanticIterations.map((iteration) => ({
                    ...iteration,
                    oracleObservations: iteration.oracleObservations.map((observation) =>
                        observation.oracle === 'APPLICABILITY'
                            ? {
                                ...observation,
                                buildEvidence: { version: 1, coverage: { status: 'NOT_AVAILABLE' } }
                            }
                            : observation
                    )
                }))
            })).toThrow(expect.objectContaining({ invariant: 'BUILD_EVIDENCE_ORACLE' }));
            const variants: readonly unknown[] = [
                { version: 1, coverage: { status: 'OBSERVED', requiredFiles: ['src/target.py'] } },
                { version: 1, coverage: { status: 'NOT_AVAILABLE', coveredFiles: ['src/target.py'] } },
                {
                    version: 1, coverage: {
                        status: 'OBSERVED', requiredFiles: ['src/target.py'],
                        manifest: { files: [] }, manifestHash: '0'.repeat(64),
                        complete: true, missingFiles: ['src/target.py']
                    }
                },
                {
                    version: 1, coverage: {
                        status: 'OBSERVED', requiredFiles: ['src/target.py'],
                        manifest: { files: ['src/target.py'] }, manifestHash: '0'.repeat(64)
                    }
                },
                { version: 1, coverage: { status: 'OBSERVED', compileProof: [], complete: true } }
            ];
            const [filename] = await fs.readdir(directory!);
            const artifactPath = path.join(directory!, filename!);
            const original = await fs.readFile(artifactPath, 'utf8');
            const before = runtime.calls();
            for (const buildEvidence of variants) {
                const invalid = {
                    ...run,
                    semanticIterations: run.semanticIterations.map((iteration) => ({
                        ...iteration,
                        oracleObservations: iteration.oracleObservations.map((observation) =>
                            observation.oracle === 'BUILD_SYNTAX'
                                ? { ...observation, buildEvidence } : observation
                        )
                    }))
                };
                expect(isStoredRunV5(invalid)).toBe(false);
                expect(() => parseStoredRunV5(invalid)).toThrow();
                await fs.writeFile(artifactPath, JSON.stringify(invalid), 'utf8');
                await expect(runtime.storage.getRun(runId)).rejects.toThrow();
            }
            await fs.writeFile(artifactPath, original, 'utf8');
            expect(await runtime.storage.getRun(runId)).toEqual(run);
            expect(runtime.calls()).toEqual(before);
            expect(await fs.readdir(directory!)).toHaveLength(1);
        });

    });

    it('does not infer Build coverage from a successful configured command', async () => {
        const result = await new BuildSyntaxOracle(process.cwd()).evaluate({
            config: {
                command: process.execPath,
                args: ['-e', 'process.exit(0)'],
                timeoutMs: 5_000,
                envAllowList: []
            },
            required: true
        });

        expect(result).toMatchObject({
            oracle: 'BUILD_SYNTAX',
            status: 'PASS',
            evidence: {
                exitCode: 0,
                timedOut: false
            }
        });
        expect('buildCoverage' in result).toBe(false);
    });

    it('keeps unavailable and execution-error Build outcomes distinct', async () => {
        const oracle = new BuildSyntaxOracle(process.cwd());
        const unavailable = await oracle.evaluate({ required: true });
        const executionError = await oracle.evaluate({
            config: {
                command: '__missing_build_oracle_command__',
                args: [],
                timeoutMs: 5_000,
                envAllowList: []
            },
            required: true
        });

        expect(unavailable.status).toBe('NOT_AVAILABLE');
        expect(executionError.status).toBe('EXECUTION_ERROR');
        expect('buildCoverage' in unavailable).toBe(false);
        expect('buildCoverage' in executionError).toBe(false);
    });
});
