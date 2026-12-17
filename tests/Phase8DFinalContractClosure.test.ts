import { afterAll, afterEach, beforeAll, describe, expect, it, jest } from '@jest/globals';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { parseStoredRunV5 } from '../src/telemetry/ArtifactPersistenceInvariants.js';
import { TelemetryStorage } from '../src/telemetry/TelemetryStorage.js';
import type { WorkbenchSessionState } from '../src/types/domain.js';
import { PATCH_HASH_V1, type HumanFinalizationV5, type StoredRunV5 } from '../src/types/experimentV5.js';
import {
    createPlannedExecution, fastify, repairPatch, reviewerResponse, type PlannedExecution
} from './helpers/PlannedV5Execution.js';

jest.setTimeout(60_000);

async function readV5(runtime: PlannedExecution, runId: string): Promise<StoredRunV5> {
    const run = await runtime.storage.getRun(runId);
    if (run?.schemaVersion !== 5) throw new Error('Expected canonical V5, never legacy fallback.');
    return run;
}

describe('Phase 8D final contract closure through real planned execution', () => {
    beforeAll(async () => { await fastify.ready(); });
    afterAll(async () => { await fastify.close(); });

    describe('observed pre-apply anti-flapping rejection', () => {
        let runtime: PlannedExecution;
        let source: StoredRunV5;
        beforeAll(async () => {
            runtime = await createPlannedExecution({
                mode: 'MULTI_AGENT', maxIterations: 2, maxTechnicalAttempts: 2,
                completions: [repairPatch('null'), reviewerResponse, repairPatch('null')]
            });
            const response = await runtime.execute('8d-flapping');
            expect(response.statusCode).toBe(200);
            source = await readV5(runtime, response.json<WorkbenchSessionState>().runId!);
        });
        afterAll(async () => { await runtime?.cleanup(); });

        it('archives the actual policy event, technical PASS/mode and complete counters without applying twice', async () => {
            expect(source.session.status).toBe('UNRESOLVED');
            expect(source.session.terminationReason).toContain('REFINEMENT_STAGNATION');
            expect(source.session).toEqual({
                ...runtime.inputs[0]!.session, runId: source.metadata.runId
            });
            expect(source.technicalAttempts).toEqual(runtime.inputs[0]!.context.runtimeRecords.technicalAttempts);
            expect(source.coderInvocations).toHaveLength(2);
            expect(source.technicalAttempts).toHaveLength(2);
            expect(source.candidates).toHaveLength(2);
            expect(source.technicalGateObservations).toHaveLength(2);
            expect(source.semanticIterations).toHaveLength(1);
            expect(source.reviewerInvocations).toHaveLength(1);
            expect(source.technicalAttempts[1]).toMatchObject({
                outcome: 'CANDIDATE_REJECTED', candidateOrdinal: 2,
                rejection: { stage: 'PRE_APPLY_POLICY', previousCandidateOrdinal: 1 },
                error: { phase: 'REFINEMENT', category: 'REFINEMENT_STAGNATION' }
            });
            expect(source.candidates[1]).toMatchObject({
                applicability: { status: 'PASS', reason: null },
                patch: {
                    applyMode: 'GIT', appliedPatch: null, appliedPatchHash: null,
                    finalAutonomousVerifiedPatchHash: null
                }
            });
            expect(source.technicalGateObservations![1]).toMatchObject({
                technicalAttempt: 2, result: { status: 'PASS', evidence: { applyMode: 'GIT' } }
            });
            expect(runtime.apply).toHaveBeenCalledTimes(1);
            expect(runtime.normalize).not.toHaveBeenCalled();
            expect(runtime.legacy).not.toHaveBeenCalled();
            const calls = runtime.calls();
            const files = await fs.readdir(runtime.artifacts);
            expect(files).toEqual([expect.stringContaining(`_${source.metadata.runId}.json`)]);
            const artifact = path.join(runtime.artifacts, files[0]!);
            const bytes = await fs.readFile(artifact, 'utf8');
            expect(await readV5(runtime, source.metadata.runId)).toEqual(source);
            expect(await readV5(runtime, source.metadata.runId)).toEqual(source);
            expect(await fs.readFile(artifact, 'utf8')).toBe(bytes);
            expect(runtime.calls()).toEqual(calls);
        });

        const invalid: ReadonlyArray<readonly [string, (run: StoredRunV5) => StoredRunV5]> = [
            ['applicability FAIL', (run) => ({
                ...run, candidates: run.candidates.map((candidate) => candidate.candidateOrdinal !== 2 ? candidate : {
                    ...candidate, applicability: { status: 'FAIL', reason: 'not a policy rejection' }
                })
            })],
            ['APPLIED patch', (run) => ({
                ...run, candidates: run.candidates.map((candidate) => candidate.candidateOrdinal !== 2 ? candidate : {
                    ...candidate, patch: { ...candidate.patch,
                        appliedPatch: candidate.patch.rawPatch, appliedPatchHash: candidate.patch.rawPatchHash }
                })
            })],
            ['verified candidate hash', (run) => ({
                ...run, candidates: run.candidates.map((candidate) => candidate.candidateOrdinal !== 2 ? candidate : {
                    ...candidate, patch: { ...candidate.patch, finalAutonomousVerifiedPatchHash: candidate.patch.rawPatchHash }
                })
            })],
            ['no candidate owner', (run) => ({
                ...run, technicalAttempts: run.technicalAttempts.map((attempt) => attempt.technicalAttempt !== 2
                    ? attempt : { ...attempt, candidateOrdinal: null })
            })],
            ['absent policy stage', (run) => ({
                ...run, technicalAttempts: run.technicalAttempts.map((attempt) => {
                    if (attempt.technicalAttempt !== 2) return attempt;
                    const { rejection: _rejection, ...withoutRejection } = attempt;
                    return withoutRejection;
                })
            })],
            ['self-referenced previous candidate', (run) => ({
                ...run, technicalAttempts: run.technicalAttempts.map((attempt) => attempt.technicalAttempt !== 2
                    ? attempt : { ...attempt, rejection: { stage: 'PRE_APPLY_POLICY', previousCandidateOrdinal: 2 } })
            })],
            ['missing observed flapping evidence', (run) => ({
                ...run, session: { ...run.session, iterations: run.session.iterations.map((iteration) =>
                    iteration.failure?.category !== 'REFINEMENT_STAGNATION' ? iteration : {
                        ...iteration, reviewerFeedback: { ...iteration.reviewerFeedback!, flappingDetected: false }
                    }) }
            })],
            ['missing cumulative policy feedback', (run) => ({
                ...run, session: { ...run.session, iterations: run.session.iterations.map((iteration) =>
                    iteration.failure?.category !== 'REFINEMENT_STAGNATION' ? iteration : {
                        ...iteration, reviewerFeedback: { ...iteration.reviewerFeedback!, targetRemediations: [] }
                    }) }
            })],
            ['synthetic semantic verification', (run) => ({
                ...run, semanticIterations: [...run.semanticIterations, {
                    ...run.semanticIterations[0]!, semanticIteration: 2, semanticIterationTarget: 2,
                    candidateOrdinal: 2, verifiedIteration: 2
                }]
            })],
            ['unknown apply mode', (run) => ({
                ...run, candidates: run.candidates.map((candidate) => candidate.candidateOrdinal !== 2 ? candidate : {
                    ...candidate, patch: { ...candidate.patch, applyMode: 'NOT_APPLICABLE' }
                })
            })],
            ['wrong terminal/reason relationship', (run) => ({
                ...run, metadata: { ...run.metadata, status: 'FAILED' },
                session: { ...run.session, status: 'FAILED', autonomousStatus: 'FAILED' }
            })]
        ];
        it.each(invalid)('rejects %s at parse and canonical pre-write boundaries', async (_name, corrupt) => {
            const changed = corrupt(source);
            expect(() => parseStoredRunV5(changed)).toThrow();
            const destination = await fs.mkdtemp(path.join(runtime.root, 'invalid-policy-'));
            const context = runtime.inputs[0]!.context;
            await expect(runtime.persist(changed.session, {
                ...context, runtimeRecords: {
                    ...context.runtimeRecords, technicalAttempts: changed.technicalAttempts,
                    candidates: changed.candidates, semanticIterations: changed.semanticIterations
                }
            }, new TelemetryStorage(destination))).rejects.toThrow();
            expect(await fs.readdir(destination)).toEqual([]);
        });
    });

    describe('continuation and independent human finalization', () => {
        let runtime: PlannedExecution | undefined;
        afterEach(async () => { await runtime?.cleanup(); runtime = undefined; });

        it.each([
            { ending: 'convergence', patch: repairPatch(), status: 'CONVERGED',
                semantic: [[1, 1, 1], [2, 2, 3]], applications: 2 },
            { ending: 'repeated terminal policy', patch: repairPatch('null'), status: 'UNRESOLVED',
                semantic: [[1, 1, 1]], applications: 1 }
        ])('can continue after a pre-apply rejection to $ending without inventing semantic iterations', async (expected) => {
            runtime = await createPlannedExecution({
                mode: 'MULTI_AGENT', maxIterations: 3, maxTechnicalAttempts: 3,
                completions: [repairPatch('null'), reviewerResponse, repairPatch('null'), expected.patch]
            });
            const response = await runtime.execute('8d-flapping-continued');
            expect(response.statusCode).toBe(200);
            const run = await readV5(runtime, response.json<WorkbenchSessionState>().runId!);
            expect(run.session.status).toBe(expected.status);
            expect(run.technicalAttempts).toHaveLength(3);
            expect(run.candidates).toHaveLength(3);
            expect(run.semanticIterations.map((iteration) => [
                iteration.semanticIteration, iteration.semanticIterationTarget, iteration.candidateOrdinal
            ])).toEqual(expected.semantic);
            expect(runtime.apply).toHaveBeenCalledTimes(expected.applications);
            expect(run.candidates[1]!.patch.appliedPatch).toBeNull();
            expect(run.technicalAttempts[1]!.error?.recoverable).toBe(true);
            if (expected.status === 'UNRESOLVED') {
                expect(run.technicalAttempts[2]).toMatchObject({
                    rejection: { stage: 'PRE_APPLY_POLICY', previousCandidateOrdinal: 1 },
                    error: { category: 'REFINEMENT_STAGNATION', recoverable: false }
                });
                expect(run.session.terminationReason).toContain('REFINEMENT_STAGNATION');
                expect(run.candidates[2]!.patch.appliedPatch).toBeNull();
            }
        });

        it.each([false, true])('finalizes real human provenance with autonomous candidate present=%s', async (hasCandidate) => {
            runtime = await createPlannedExecution({
                completions: [hasCandidate ? repairPatch() : 'no extractable patch']
            });
            const response = await runtime.execute(`8d-human-${hasCandidate}`);
            expect(response.statusCode).toBe(200);
            const before = await readV5(runtime, response.json<WorkbenchSessionState>().runId!);
            expect(before.candidates).toHaveLength(hasCandidate ? 1 : 0);
            await runtime.storage.updateRun(before.metadata.runId, {
                ...before.session, finalPatch: 'pending edit', isHumanAugmented: false
            });
            const pending = await readV5(runtime, before.metadata.runId);
            expect(pending.session.isHumanAugmented).toBe(false);
            expect(pending.humanFinalization).toBeUndefined();
            const humanPatch = `${repairPatch('!!1')}\n`;
            const approval = await fastify.inject({
                method: 'POST', url: `/api/tasks/8d-human-${hasCandidate}/approve`,
                payload: { repoPath: runtime.repository, overrideDiff: humanPatch }
            });
            expect(approval.statusCode).toBe(200);
            const commitHash = approval.json<{ success: boolean; commitHash: string }>().commitHash;
            expect(approval.json()).toMatchObject({ success: true });
            expect((await runtime.git('rev-parse', 'HEAD')).stdout.trim()).toBe(commitHash);
            const after = await readV5(runtime, before.metadata.runId);
            const human = after.humanFinalization!;
            expect(human).toEqual(runtime.update.mock.calls.at(-1)![2]);
            expect(human).toMatchObject({
                owner: 'HUMAN', baseCommitHash: before.session.initialHead,
                patch: humanPatch, patchHash: PATCH_HASH_V1(humanPatch), commitHash
            });
            expect(human).not.toHaveProperty('candidateOrdinal');
            expect(human.verification.map((result) => [result.oracle, result.status])).toEqual([
                ['APPLICABILITY', 'PASS'], ['BUILD_SYNTAX', 'PASS'],
                ['SEMGREP', 'PASS'], ['FUNCTIONAL_TEST', 'PASS']
            ]);
            expect(after).toEqual({
                ...before, humanFinalization: human,
                session: { ...before.session, finalizationStatus: 'APPROVED',
                    finalPatch: humanPatch, approvalCommitHash: commitHash, isHumanAugmented: true }
            });
            expect(runtime.legacy).not.toHaveBeenCalled();
            const files = await fs.readdir(runtime.artifacts);
            const artifact = path.join(runtime.artifacts, files[0]!);
            const bytes = await fs.readFile(artifact, 'utf8');
            const live = await fs.readFile(path.join(runtime.repository, 'src', 'target.js'), 'utf8');
            const calls = runtime.calls();
            expect(await readV5(runtime, before.metadata.runId)).toEqual(after);
            expect(await readV5(runtime, before.metadata.runId)).toEqual(after);
            expect(await fs.readFile(artifact, 'utf8')).toBe(bytes);
            expect(await fs.readFile(path.join(runtime.repository, 'src', 'target.js'), 'utf8')).toBe(live);
            expect(runtime.calls()).toEqual(calls);

            const invalidHuman: readonly HumanFinalizationV5[] = [
                { ...human, patchHash: '0'.repeat(64) },
                { ...human, baseCommitHash: '1'.repeat(40) },
                { ...human, commitHash: '2'.repeat(40) },
                { ...human, verification: human.verification.slice(1) },
                { ...human, verification: human.verification.map((result) =>
                    result.oracle !== 'FUNCTIONAL_TEST' ? result : {
                        ...result, evidence: { report: {
                            ...result.evidence.report, oracleStatus: 'FAIL', suitePassed: false,
                            exitCode: 1, passedTests: 0, failedTests: 1, passRate: 0
                        } }
                    }) }
            ];
            for (const invalid of invalidHuman) {
                expect(() => parseStoredRunV5({ ...after, humanFinalization: invalid })).toThrow();
                const destination = await fs.mkdtemp(path.join(runtime.root, 'invalid-human-'));
                await expect(runtime.persist(after.session, {
                    ...runtime.inputs[0]!.context, humanFinalization: invalid
                }, new TelemetryStorage(destination))).rejects.toThrow();
                expect(await fs.readdir(destination)).toEqual([]);
            }
            for (const invalid of [
                { ...after, humanFinalization: undefined },
                { ...after, humanFinalization: { ...human, owner: 'CODER' } },
                { ...after, humanFinalization: { ...human, candidateOrdinal: 0 } },
                { ...after, session: { ...after.session, isHumanAugmented: false } },
                { ...after, session: { ...after.session, finalizationStatus: 'NOT_FINALIZED' } },
                { ...after, observationVersion: undefined }
            ]) expect(() => parseStoredRunV5(invalid)).toThrow();
            await expect(runtime.finalize(before.metadata.runId, {
                ...after.session, terminationReason: 'rewritten autonomous reason'
            })).rejects.toThrow('storia autonoma');
            await expect(runtime.finalize(before.metadata.runId, after.session, undefined, {
                ...human, patch: repairPatch('1'), patchHash: PATCH_HASH_V1(repairPatch('1'))
            })).rejects.toThrow('immutabile');
            expect(await fs.readFile(artifact, 'utf8')).toBe(bytes);

            const destination = await fs.mkdtemp(path.join(runtime.root, 'materialized-human-'));
            const storage = new TelemetryStorage(destination);
            await runtime.persist(after.session, {
                ...runtime.inputs[0]!.context, humanFinalization: human
            }, storage);
            const rematerialized = await storage.getRun(after.metadata.runId);
            if (rematerialized?.schemaVersion !== 5) throw new Error('Expected canonical human V5.');
            expect(rematerialized.humanFinalization).toEqual(human);
            expect(rematerialized.candidates).toEqual(before.candidates);
        });

        it('does not classify a failed pre-commit human verification as Human-Augmented', async () => {
            runtime = await createPlannedExecution({ completions: ['no extractable patch'] });
            const response = await runtime.execute('8d-precommit-failure');
            const before = await readV5(runtime, response.json<WorkbenchSessionState>().runId!);
            const approval = await fastify.inject({
                method: 'POST', url: '/api/tasks/8d-precommit-failure/approve',
                payload: { repoPath: runtime.repository, overrideDiff: `${repairPatch('null')}\n` }
            });
            expect(approval.statusCode).toBe(422);
            expect((await runtime.git('rev-parse', 'HEAD')).stdout.trim()).toBe(before.session.initialHead);
            const after = await readV5(runtime, before.metadata.runId);
            expect(after.session.finalizationStatus).toBe('NOT_FINALIZED');
            expect(after.session.isHumanAugmented).toBe(false);
            expect(after.humanFinalization).toBeUndefined();
            expect(after.candidates).toEqual([]);
            expect(after.session.autonomousStatus).toBe(before.session.autonomousStatus);
            expect(after.session.terminationReason).toBe(before.session.terminationReason);
        });

        it('reports the real committed boundary if storage encounters an actual OS I/O error after commit', async () => {
            runtime = await createPlannedExecution({ completions: ['no extractable patch'] });
            const response = await runtime.execute('8d-postcommit-io');
            const before = await readV5(runtime, response.json<WorkbenchSessionState>().runId!);
            const artifact = path.join(runtime.artifacts, (await fs.readdir(runtime.artifacts))[0]!);
            const bytes = await fs.readFile(artifact, 'utf8');
            runtime.update.mockImplementationOnce(async () => {
                await fs.writeFile(path.join(artifact, 'impossible-child'), 'I/O fault at persistence boundary');
            });
            const approval = await fastify.inject({
                method: 'POST', url: '/api/tasks/8d-postcommit-io/approve',
                payload: { repoPath: runtime.repository, overrideDiff: `${repairPatch()}\n` }
            });
            expect(approval.statusCode).toBe(500);
            expect(approval.json()).toMatchObject({ committed: true, commitHash: expect.any(String) });
            expect((await runtime.git('rev-parse', 'HEAD')).stdout.trim()).toBe(
                approval.json<{ commitHash: string }>().commitHash
            );
            expect(await fs.readFile(artifact, 'utf8')).toBe(bytes);
            expect(await readV5(runtime, before.metadata.runId)).toEqual(before);
        });

        it.each(['pre-amendment', '8C'] as const)('reads and finalizes %s V5 with historical candidate-owned human provenance', async (version) => {
            runtime = await createPlannedExecution();
            const response = await runtime.execute(`8d-old-${version}`);
            const before = await readV5(runtime, response.json<WorkbenchSessionState>().runId!);
            const approval = await fastify.inject({
                method: 'POST', url: `/api/tasks/8d-old-${version}/approve`,
                payload: { repoPath: runtime.repository, overrideDiff: `${repairPatch('!!1')}\n` }
            });
            expect(approval.statusCode).toBe(200);
            const current = await readV5(runtime, before.metadata.runId);
            const historical = version === '8C' ? before : {
                ...before, observationVersion: undefined, technicalGateObservations: undefined,
                semanticIterations: before.semanticIterations.map((iteration) => ({
                    ...iteration, oracleObservations: iteration.oracleObservations.map((observation) => {
                        if (observation.oracle !== 'BUILD_SYNTAX') return observation;
                        const coverage = observation.buildEvidence?.coverage;
                        if (coverage?.status !== 'OBSERVED') throw new Error('Expected observed old Build fixture.');
                        return { ...observation, buildCoverage: {
                            status: 'OBSERVED', proof: 'FILE_MANIFEST',
                            coveredFiles: coverage.manifest.files, requiredFiles: coverage.requiredFiles,
                            manifestHash: coverage.manifestHash
                        } };
                    })
                }))
            };
            const bytes = JSON.stringify(historical, (key, value: unknown) =>
                version === 'pre-amendment' && key === 'buildEvidence' ? undefined : value);
            const directory = await fs.mkdtemp(path.join(runtime.root, 'historical-'));
            const artifact = path.join(directory, `${before.metadata.runId}.json`);
            await fs.writeFile(artifact, bytes);
            const storage = new TelemetryStorage(directory);
            const historicalRun = parseStoredRunV5(JSON.parse(bytes));
            expect(await storage.getRun(before.metadata.runId)).toEqual(historicalRun);
            expect(await fs.readFile(artifact, 'utf8')).toBe(bytes);
            const human = current.humanFinalization;
            if (human === undefined) throw new Error('Expected observed human finalization.');
            await runtime.finalize(before.metadata.runId, {
                ...historicalRun.session,
                finalizationStatus: current.session.finalizationStatus,
                approvalCommitHash: human.commitHash,
                isHumanAugmented: true,
                finalPatch: human.patch,
                ...(current.session.rollbackResult === undefined
                    ? {} : { rollbackResult: current.session.rollbackResult })
            }, storage);
            const old = await storage.getRun(before.metadata.runId);
            if (old?.schemaVersion !== 5) throw new Error('Expected historical V5, never migration.');
            expect(old.humanFinalization).toBeUndefined();
            expect(old.observationVersion).toBe(version === '8C' ? 1 : undefined);
            expect(old.technicalAttempts.every((attempt) => attempt.rejection === undefined)).toBe(true);
            expect(old.candidates[0]!.patch.humanOverride).toEqual({
                patch: current.session.finalPatch, patchHash: PATCH_HASH_V1(current.session.finalPatch!)
            });
            const finalizedBytes = await fs.readFile(artifact, 'utf8');
            const calls = runtime.calls();
            expect(await storage.getRun(before.metadata.runId)).toEqual(old);
            expect(await fs.readFile(artifact, 'utf8')).toBe(finalizedBytes);
            expect(runtime.calls()).toEqual(calls);
        });
    });
});
