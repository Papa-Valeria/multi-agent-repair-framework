import { afterAll, afterEach, beforeAll, describe, expect, it, jest } from '@jest/globals';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { parseStoredRunV5 } from '../src/telemetry/ArtifactPersistenceInvariants.js';
import { TelemetryStorage, type StoredRunV5SaveContext } from '../src/telemetry/TelemetryStorage.js';
import type { OracleObservationV5, StoredRunV5 } from '../src/types/experimentV5.js';
import { CONFIG_FINGERPRINT_V1, PATCH_HASH_V1 } from '../src/types/experimentV5.js';
import type { WorkbenchSessionState } from '../src/types/domain.js';
import {
    createPlannedExecution, fastify, repairPatch, type PlannedExecution
} from './helpers/PlannedV5Execution.js';

jest.setTimeout(60_000);

const mapObservations = (
    context: StoredRunV5SaveContext,
    map: (observation: OracleObservationV5) => OracleObservationV5
): StoredRunV5SaveContext => ({
    ...context,
    runtimeRecords: {
        ...context.runtimeRecords,
        semanticIterations: context.runtimeRecords.semanticIterations.map((iteration) => ({
            ...iteration, oracleObservations: iteration.oracleObservations.map(map)
        }))
    }
});

describe('Phase 8 final closure', () => {
    beforeAll(async () => { await fastify.ready(); });
    afterAll(async () => { await fastify.close(); });

    describe('canonical pre-write and parser boundaries from a real planned run', () => {
        let runtime: PlannedExecution;
        let source: StoredRunV5;
        beforeAll(async () => {
            runtime = await createPlannedExecution({ tokensAvailable: false });
            const response = await runtime.execute('closure-boundaries');
            expect(response.statusCode).toBe(200);
            const result = response.json<WorkbenchSessionState>();
            const read = await runtime.storage.getRun(result.runId!);
            if (read?.schemaVersion !== 5) throw new Error('Expected actual V5 source.');
            source = read;
        });
        afterAll(async () => { await runtime?.cleanup(); });

        const corruptions: ReadonlyArray<{
            name: string;
            context?: (context: StoredRunV5SaveContext) => StoredRunV5SaveContext;
            session?: (session: WorkbenchSessionState) => WorkbenchSessionState;
        }> = [
            {
                name: 'invalid replication identity',
                context: (context) => ({
                    ...context,
                    runtimeReplicationIdentity: { ...context.runtimeReplicationIdentity, treatmentOrder: 0 }
                })
            },
            {
                name: 'broken invocation parent',
                context: (context) => ({
                    ...context, runtimeRecords: {
                        ...context.runtimeRecords,
                        technicalAttempts: context.runtimeRecords.technicalAttempts.map((attempt) => ({
                            ...attempt, coderInvocationId: 'orphan'
                        }))
                    }
                })
            },
            {
                name: 'wrong RAW patch hash',
                context: (context) => ({
                    ...context, runtimeRecords: {
                        ...context.runtimeRecords,
                        candidates: context.runtimeRecords.candidates.map((candidate) => ({
                            ...candidate, patch: { ...candidate.patch, rawPatchHash: '0'.repeat(64) }
                        }))
                    }
                })
            },
            {
                name: 'malformed authoritative Build evidence',
                context: (context) => mapObservations(context, (observation) =>
                    observation.buildEvidence?.coverage.status === 'OBSERVED' ? {
                        ...observation, buildEvidence: {
                            version: 1, coverage: {
                                ...observation.buildEvidence.coverage, manifestHash: '0'.repeat(64)
                            }
                        }
                    } : observation)
            },
            {
                name: 'orphan gate observation',
                context: (context) => ({
                    ...context, runtimeRecords: {
                        ...context.runtimeRecords,
                        technicalGateObservations: context.runtimeRecords.technicalGateObservations!.map((gate) => ({
                            ...gate, technicalAttempt: 999
                        }))
                    }
                })
            },
            {
                name: 'second evaluation without a first evaluation',
                context: (context) => ({
                    ...context, runtimeRecords: {
                        ...context.runtimeRecords,
                        technicalGateObservations: context.runtimeRecords.technicalGateObservations!.map((gate) => ({
                            ...gate, sequence: 2, representation: 'NORMALIZED'
                        }))
                    }
                })
            },
            {
                name: 'impossible candidate/result relationship',
                context: (context) => ({
                    ...context, runtimeRecords: {
                        ...context.runtimeRecords,
                        candidates: context.runtimeRecords.candidates.map((candidate) => ({
                            ...candidate, applicability: { status: 'FAIL', reason: 'contradictory rejection' }
                        }))
                    }
                })
            },
            {
                name: 'incoherent token availability',
                context: (context) => ({
                    ...context, runtimeRecords: {
                        ...context.runtimeRecords,
                        coderInvocations: context.runtimeRecords.coderInvocations.map((invocation) => ({
                            ...invocation, usage: {
                                ...invocation.usage, promptTokens: null,
                                completionTokens: null, tokenUsageAvailable: true
                            }
                        }))
                    }
                })
            },
            {
                name: 'contradictory Semgrep evidence',
                context: (context) => mapObservations(context, (observation) =>
                    observation.oracle === 'SEMGREP' ? {
                        ...observation, evidence: {
                            findings: [{
                                ruleId: 'contradiction', path: 'src/target.js', startLine: 1,
                                endLine: 1, message: 'Finding in a PASS observation', severity: 'ERROR'
                            }],
                            scannedFiles: ['src/target.js']
                        }
                    } : observation)
            },
            {
                name: 'contradictory Functional Test evidence',
                context: (context) => mapObservations(context, (observation) =>
                    observation.oracle === 'FUNCTIONAL_TEST' &&
                        observation.evidence !== null && 'report' in observation.evidence ? {
                            ...observation, evidence: { report: {
                                ...observation.evidence.report, oracleStatus: 'FAIL',
                                exitCode: 1, passedTests: 0, failedTests: 1, passRate: 0, suitePassed: false
                            } }
                        } : observation)
            },
            {
                name: 'incoherent autonomous terminal state',
                session: (session) => ({ ...session, status: 'FAILED', autonomousStatus: 'FAILED' })
            },
            {
                name: 'APPROVED without approval commit',
                session: (session) => ({ ...session, finalizationStatus: 'APPROVED' })
            },
            {
                name: 'Human-Augmented pending edit',
                session: (session) => ({ ...session, isHumanAugmented: true, finalPatch: 'pending edit' })
            }
        ];

        it.each(corruptions)('rejects $name before any atomic-writer output', async (corruption) => {
            const destination = await fs.mkdtemp(path.join(runtime.root, 'invalid-'));
            const context = runtime.inputs[0]!.context;
            const legacyCalls = runtime.legacy.mock.calls.length;
            await expect(runtime.persist(
                corruption.session?.(source.session) ?? source.session,
                corruption.context?.(context) ?? context,
                new TelemetryStorage(destination)
            )).rejects.toThrow();
            expect(await fs.readdir(destination)).toEqual([]);
            expect(runtime.legacy.mock.calls.length).toBe(legacyCalls);
        });

        it('rejects amended fixture tampering and unknown/missing observation discriminators on parse/read', async () => {
            const legacyCalls = runtime.legacy.mock.calls.length;
            const tampered = {
                ...source, fixtureSnapshot: {
                    ...source.fixtureSnapshot,
                    manifest: {
                        issueSpec: source.session.issueSpec,
                        targetSources: { 'src/target.js': 'tampered content' },
                        testSources: runtime.inputs[0]!.context.testSources
                    }
                }
            };
            const files = (await fs.readdir(runtime.artifacts)).filter(name =>
                name.endsWith('.json') && name.includes(source.metadata.runId));
            expect(files).toHaveLength(1);
            const artifact = path.join(runtime.artifacts, files[0]!);
            const original = await fs.readFile(artifact, 'utf8');
            try {
                for (const invalid of [
                    tampered, { ...source, observationVersion: 2 },
                    { ...source, observationVersion: undefined }
                ]) {
                    expect(() => parseStoredRunV5(invalid)).toThrow();
                    await fs.writeFile(artifact, JSON.stringify(invalid));
                    await expect(runtime.storage.getRun(source.metadata.runId)).rejects.toThrow();
                }
            } finally {
                await fs.writeFile(artifact, original);
            }
            expect(await runtime.storage.getRun(source.metadata.runId)).toEqual(source);
            expect(runtime.legacy).toHaveBeenCalledTimes(legacyCalls);
        });

        it('fingerprints actual runtime configuration, never the Build execution manifest', () => {
            const payload = source.experimentProfile.configFingerprintPayload;
            expect(source.experimentProfile.configFingerprint).toBe(CONFIG_FINGERPRINT_V1(payload));
            expect(payload.buildOracleConfig).toEqual(runtime.payload.buildOracleConfig);
            expect(payload.functionalTestOracleConfig).toMatchObject({
                ...runtime.payload.functionalTestOracleConfig, cwd: '.'
            });
            expect(JSON.stringify(payload)).not.toContain('manifestHash');
            expect(CONFIG_FINGERPRINT_V1({
                ...payload,
                buildOracleConfig: {
                    ...runtime.payload.buildOracleConfig, timeoutMs: 9_000
                }
            })).not.toBe(source.experimentProfile.configFingerprint);
        });

        it('reads and finalizes successful pre-amendment V5 without migration or field injection', async () => {
            const { observationVersion: _version, technicalGateObservations: _gates, ...old } = source;
            const historical = {
                ...old,
                semanticIterations: old.semanticIterations.map((iteration) => ({
                    ...iteration,
                    oracleObservations: iteration.oracleObservations.map((observation) => {
                        if (observation.oracle !== 'BUILD_SYNTAX') return observation;
                        const coverage = observation.buildEvidence?.coverage;
                        if (coverage?.status !== 'OBSERVED') throw new Error('Expected real Build manifest.');
                        return {
                            ...observation,
                            buildCoverage: {
                                status: 'OBSERVED', proof: 'FILE_MANIFEST',
                                coveredFiles: coverage.manifest.files,
                                requiredFiles: coverage.requiredFiles,
                                manifestHash: coverage.manifestHash
                            }
                        };
                    })
                }))
            };
            const bytes = JSON.stringify(historical, (key, value: unknown) =>
                key === 'buildEvidence' ? undefined : value, 2);
            const directory = await fs.mkdtemp(path.join(runtime.root, 'old-v5-'));
            const artifact = path.join(directory, `${source.metadata.runId}.json`);
            await fs.writeFile(artifact, bytes);
            const storage = new TelemetryStorage(directory);
            const first = await storage.getRun(source.metadata.runId);
            expect(first).toEqual(parseStoredRunV5(JSON.parse(bytes)));
            expect(await storage.getRun(source.metadata.runId)).toEqual(first);
            expect(await fs.readFile(artifact, 'utf8')).toBe(bytes);
            if (first?.schemaVersion !== 5) throw new Error('Expected old V5.');
            const updatedSession: WorkbenchSessionState = { ...first.session, finalizationStatus: 'REJECTED' };
            await runtime.finalize(source.metadata.runId, updatedSession, storage);
            const finalized = await storage.getRun(source.metadata.runId);
            if (finalized?.schemaVersion !== 5) throw new Error('Expected historical V5 after finalization.');
            expect(finalized.metadata).toEqual(first.metadata);
            expect(finalized.semanticIterations).toEqual(first.semanticIterations);
            expect(finalized.candidates).toEqual(first.candidates);
            expect(finalized.observationVersion).toBeUndefined();
            expect(finalized.technicalGateObservations).toBeUndefined();
            expect(JSON.stringify(finalized)).not.toContain('buildEvidence');
        });

        it.each([1, 2, 3, 4] as const)('reads V%i read-only with legacy comparability and no V5 injection', async (version) => {
            const context = runtime.inputs[0]!.context;
            const legacyId = await runtime.storage.saveLegacyRun(
                source.session, context.mode, context.modelConfig, context.category,
                context.experimentProfile, context.targetSources, context.testSources
            );
            const legacy = await runtime.storage.getRun(legacyId);
            if (legacy?.schemaVersion !== 4) throw new Error('Expected explicit legacy V4 fixture.');
            const { experimentProfile, testSources: _testSources, ...base } = legacy;
            const fixture = {
                ...base, schemaVersion: version,
                ...(version >= 2 ? { experimentProfile } : {}),
                ...(version === 4 ? { testSources: context.testSources } : {})
            };
            const directory = await fs.mkdtemp(path.join(runtime.root, `legacy-v${version}-`));
            const artifact = path.join(directory, `${legacyId}.json`);
            const before = JSON.stringify(fixture);
            await fs.writeFile(artifact, before);
            const storage = new TelemetryStorage(directory);
            const first = await storage.getRun(legacyId);
            expect(first?.schemaVersion).toBe(version);
            expect(await storage.getRun(legacyId)).toEqual(first);
            const summaries = await storage.listRuns();
            expect(summaries).toHaveLength(1);
            expect(summaries[0]!.comparability).toEqual({
                inferenceTimeoutObserved: version !== 1, agentUsageObserved: version !== 1
            });
            expect(summaries[0]!.fixtureId).toBe(version === 1 ? null : experimentProfile.fixture.id);
            expect(first).not.toHaveProperty('observationVersion');
            expect(first).not.toHaveProperty('technicalGateObservations');
            expect(await fs.readFile(artifact, 'utf8')).toBe(before);
        });
    });

    describe('real finalization and runtime availability', () => {
        let runtime: PlannedExecution | undefined;
        afterEach(async () => { await runtime?.cleanup(); runtime = undefined; });

        it('finalizes a real human override separately from the autonomous history and pending edit', async () => {
            runtime = await createPlannedExecution();
            const response = await runtime.execute('closure-human');
            expect(response.statusCode).toBe(200);
            const result = response.json<WorkbenchSessionState>();
            const before = await runtime.storage.getRun(result.runId!);
            if (before?.schemaVersion !== 5) throw new Error('Expected autonomous V5.');
            await runtime.storage.updateRun(result.runId!, {
                ...result, finalPatch: 'pending edit', isHumanAugmented: false
            });
            const pending = await runtime.storage.getRun(result.runId!);
            expect(pending?.session.isHumanAugmented).toBe(false);
            if (pending?.schemaVersion !== 5) throw new Error('Expected pending V5.');
            expect(pending.candidates.every((candidate) => candidate.patch.humanOverride === null)).toBe(true);
            const humanPatch = `${repairPatch('!!1')}\n`;
            const approval = await fastify.inject({
                method: 'POST', url: '/api/tasks/closure-human/approve',
                payload: { repoPath: runtime.repository, overrideDiff: humanPatch }
            });
            expect(approval.statusCode).toBe(200);
            const after = await runtime.storage.getRun(result.runId!);
            if (after?.schemaVersion !== 5) throw new Error('Expected finalized V5.');
            expect(after.metadata).toEqual(before.metadata);
            expect(after.replication).toEqual(before.replication);
            expect(after.coderInvocations).toEqual(before.coderInvocations);
            expect(after.technicalAttempts).toEqual(before.technicalAttempts);
            expect(after.technicalGateObservations).toEqual(before.technicalGateObservations);
            expect(after.semanticIterations).toEqual(before.semanticIterations);
            expect(after.session.terminationReason).toBe(before.session.terminationReason);
            expect(after.session.autonomousStatus).toBe(before.session.autonomousStatus);
            expect(after.session).toMatchObject({
                finalizationStatus: 'APPROVED', isHumanAugmented: true, finalPatch: humanPatch
            });
            expect(after.candidates).toEqual(before.candidates);
            expect(after.humanFinalization).toMatchObject({
                owner: 'HUMAN', patch: humanPatch, patchHash: PATCH_HASH_V1(humanPatch),
                baseCommitHash: before.session.initialHead,
                commitHash: after.session.approvalCommitHash
            });
            const calls = runtime.calls();
            expect(await runtime.storage.getRun(result.runId!)).toEqual(after);
            expect(runtime.calls()).toEqual(calls);
        });

        it.each([true, false])('preserves actual token availability=%s and observed zero vs unavailable oracle duration', async (available) => {
            runtime = await createPlannedExecution({ tokensAvailable: available });
            if (!available) runtime.gate.mockRejectedValue(new Error('Applicability failed before any result.'));
            const response = await runtime.execute(`closure-availability-${available}`);
            expect(response.statusCode).toBe(200);
            const result = response.json<WorkbenchSessionState>();
            const run = await runtime.storage.getRun(result.runId!);
            if (run?.schemaVersion !== 5) throw new Error('Expected availability V5.');
            expect(run.coderInvocations[0]!.usage).toMatchObject({
                promptTokens: available ? 0 : null,
                completionTokens: available ? 0 : null,
                tokenUsageAvailable: available
            });
            if (available) {
                expect(run.semanticIterations[0]!.oracleObservations).toEqual(expect.arrayContaining([
                    expect.objectContaining({
                        oracle: 'SEMGREP', durationMs: 0, metricsObserved: true, executionObserved: true
                    })
                ]));
            } else {
                expect(run.semanticIterations).toEqual([]);
                expect(run.session.cumulativeTelemetry).toMatchObject({
                    oracleDurationMs: null, oracleDurationAvailable: false
                });
            }
            const calls = runtime.calls();
            expect(await runtime.storage.getRun(result.runId!)).toEqual(run);
            expect(runtime.calls()).toEqual(calls);
        });

        it('preserves unavailable Semgrep separately from its observed-zero control', async () => {
            runtime = await createPlannedExecution();
            runtime.semgrep.mockResolvedValue({
                oracle: 'SEMGREP', status: 'NOT_AVAILABLE', required: true,
                durationMs: 0, summary: 'Controlled unavailable Semgrep',
                evidence: { findings: [], scannedFiles: [] }
            });
            const response = await runtime.execute('closure-semgrep-unavailable');
            expect(response.statusCode).toBe(200);
            const result = response.json<WorkbenchSessionState>();
            const run = await runtime.storage.getRun(result.runId!);
            if (run?.schemaVersion !== 5) throw new Error('Expected unavailable-Oracle V5.');
            expect(run.semanticIterations[0]!.oracleObservations).toEqual(expect.arrayContaining([
                expect.objectContaining({
                    oracle: 'SEMGREP', status: 'NOT_AVAILABLE', durationMs: 0,
                    metricsObserved: false, executionObserved: false, evidence: null
                })
            ]));
            const calls = runtime.calls();
            expect(await runtime.storage.getRun(result.runId!)).toEqual(run);
            expect(runtime.calls()).toEqual(calls);
        });

        it('persists Human-Augmented provenance when autonomy produced no candidate', async () => {
            runtime = await createPlannedExecution({ completions: ['no extractable patch'] });
            const response = await runtime.execute('closure-human-without-candidate');
            expect(response.statusCode).toBe(200);
            const result = response.json<WorkbenchSessionState>();
            const before = await runtime.storage.getRun(result.runId!);
            if (before?.schemaVersion !== 5) throw new Error('Expected failed autonomous V5.');
            expect(before.session.status).toBe('FAILED');
            expect(before.candidates).toEqual([]);
            const files = await fs.readdir(runtime.artifacts);
            const artifact = path.join(runtime.artifacts, files[0]!);
            const humanPatch = `${repairPatch()}\n`;
            const approval = await fastify.inject({
                method: 'POST', url: '/api/tasks/closure-human-without-candidate/approve',
                payload: { repoPath: runtime.repository, overrideDiff: humanPatch }
            });
            expect(approval.statusCode).toBe(200);
            expect(approval.json()).toMatchObject({ success: true, commitHash: expect.any(String) });
            expect((await runtime.git('rev-parse', 'HEAD')).stdout.trim()).toBe(
                approval.json<{ commitHash: string }>().commitHash
            );
            const after = await runtime.storage.getRun(result.runId!);
            if (after?.schemaVersion !== 5) throw new Error('Expected finalized V5.');
            expect(after.candidates).toEqual([]);
            expect(after.session).toMatchObject({
                autonomousStatus: before.session.autonomousStatus,
                terminationReason: before.session.terminationReason,
                finalizationStatus: 'APPROVED', isHumanAugmented: true
            });
            expect(after.humanFinalization).toMatchObject({
                owner: 'HUMAN', patch: humanPatch, commitHash: after.session.approvalCommitHash
            });
            const bytes = await fs.readFile(artifact, 'utf8');
            const calls = runtime.calls();
            expect(await runtime.storage.getRun(result.runId!)).toEqual(after);
            expect(await fs.readFile(artifact, 'utf8')).toBe(bytes);
            expect(runtime.calls()).toEqual(calls);
            expect(runtime.legacy).not.toHaveBeenCalled();
        });

        it.each(['BASELINE', 'MULTI_AGENT'] as const)(
            'persists %s rollback failure without promoting candidate verification to autonomous success',
            async (mode) => {
                runtime = await createPlannedExecution({ mode });
                const head = (await runtime.git('rev-parse', 'HEAD')).stdout.trim();
                runtime.rollback.mockResolvedValue({
                    status: 'FAILED', initialHead: head,
                    finalHead: head, repositoryClean: false,
                    workingTreeStatus: ' M src/target.js', message: 'Controlled rollback failure'
                });
                const response = await runtime.execute(`closure-rollback-${mode}`);
                expect(response.statusCode).toBe(200);
                const result = response.json<WorkbenchSessionState>();
                const run = await runtime.storage.getRun(result.runId!);
                if (run?.schemaVersion !== 5) throw new Error('Expected rollback-failure V5.');
                expect(run.session).toMatchObject({
                    status: 'INFRASTRUCTURE_ERROR', autonomousStatus: 'INFRASTRUCTURE_ERROR',
                    candidateVerified: true, autonomousRunSucceeded: false
                });
                expect(run.candidates[0]!.patch.finalAutonomousVerifiedPatchHash).toBeNull();
                expect(run.semanticIterations[0]!.decision.converged).toBe(true);
            }
        );
    });
});
