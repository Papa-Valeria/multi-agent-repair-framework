import { afterAll, afterEach, beforeAll, describe, expect, it, jest } from '@jest/globals';
import * as fs from 'node:fs/promises';
import { get, type IncomingMessage } from 'node:http';
import * as path from 'node:path';
import { createInterface } from 'node:readline';
import { setTimeout as delay } from 'node:timers/promises';
import { assertStoredRunV5Invariants } from '../src/telemetry/ArtifactPersistenceInvariants.js';
import { CONFIG_FINGERPRINT_V1, PATCH_HASH_V1 } from '../src/types/experimentV5.js';
import type { WorkbenchSessionState, WorkbenchStreamEvent } from '../src/types/domain.js';
import {
    createPlannedExecution, fastify, originalSource, repairPatch, reviewerResponse,
    type PlannedExecution
} from './helpers/PlannedV5Execution.js';

jest.setTimeout(60_000);

describe('Planned execution V5 persistence through the real HTTP entrypoint', () => {
    let runtime: PlannedExecution | undefined;
    beforeAll(async () => { await fastify.ready(); });
    afterAll(async () => { await fastify.close(); });
    afterEach(async () => { await runtime?.cleanup(); runtime = undefined; });

    it.each(['BASELINE', 'MULTI_AGENT'] as const)(
        '%s writes only canonical amended V5 with stable identity, evidence and historical replay',
        async (mode) => {
            runtime = await createPlannedExecution({ mode });
            const response = await runtime.execute();
            expect(response.statusCode).toBe(200);
            const result = response.json<WorkbenchSessionState>();
            expect(result.status).toBe('CONVERGED');
            expect(result.runId).toBeDefined();
            const run = await runtime.storage.getRun(result.runId!);
            if (run?.schemaVersion !== 5) throw new Error('Expected canonical V5.');
            expect(run.metadata.mode).toBe(mode);
            expect(run.observationVersion).toBe(1);
            expect(runtime.legacy).not.toHaveBeenCalled();
            expect(runtime.save).toHaveBeenCalledTimes(1);
            expect(runtime.inputs[0]?.session.runId).toBe(result.runId);
            expect(run.metadata.runId).toBe(result.runId);
            expect(run.replication).toEqual(runtime.inputs[0]!.context.plannedReplicationIdentity);
            expect(run.replication).toEqual(runtime.replication.mock.results[0]!.value);
            expect(run.session).toEqual(result);
            expect(run.experimentProfile.configFingerprint).toBe(
                CONFIG_FINGERPRINT_V1(run.experimentProfile.configFingerprintPayload)
            );
            expect(run.experimentProfile.functionalTestOracleConfig.cwd).toBe('.');
            expect(run.fixtureSnapshot.manifest).toMatchObject({
                targetSources: { 'src/target.js': originalSource },
                issueSpec: runtime.payload.issueSpec
            });
            const records = runtime.inputs[0]!.context.runtimeRecords;
            expect(run.coderInvocations).toEqual(records.coderInvocations);
            expect(run.technicalAttempts).toEqual(records.technicalAttempts);
            expect(run.candidates).toEqual(records.candidates);
            expect(run.technicalGateObservations).toEqual(records.technicalGateObservations);
            expect(run.semanticIterations).toEqual(records.semanticIterations);
            expect(run.reviewerInvocations).toEqual([]);
            expect(run.candidates[0]!.patch).toMatchObject({
                rawPatch: repairPatch(), appliedPatch: repairPatch(),
                appliedPatchHash: PATCH_HASH_V1(repairPatch()),
                finalAutonomousVerifiedPatchHash: PATCH_HASH_V1(repairPatch())
            });
            expect(run.semanticIterations[0]!.oracleObservations).toEqual(
                expect.arrayContaining([expect.objectContaining({
                    oracle: 'BUILD_SYNTAX', status: 'PASS',
                    buildEvidence: expect.objectContaining({
                        coverage: expect.objectContaining({
                            status: 'OBSERVED', manifest: { files: ['src/target.js'] }
                        })
                    })
                })])
            );
            expect(() => assertStoredRunV5Invariants(run)).not.toThrow();
            const filenames = await fs.readdir(runtime.artifacts);
            expect(filenames).toEqual([expect.stringContaining(`_${result.runId}.json`)]);
            expect(filenames[0]).toContain(run.metadata.timestamp.replace(/[:.]/g, '-'));
            const artifact = path.join(runtime.artifacts, filenames[0]!);
            const before = await fs.readFile(artifact, 'utf8');
            const calls = runtime.calls();
            await fs.writeFile(path.join(runtime.repository, 'src', 'target.js'), 'unreadable as source');
            expect(await runtime.storage.getRun(result.runId!)).toEqual(run);
            expect(await runtime.storage.getRun(result.runId!)).toEqual(run);
            expect(runtime.calls()).toEqual(calls);
            expect(await fs.readFile(artifact, 'utf8')).toBe(before);
            expect(runtime.remaining).toEqual([]);
        }
    );

    it('preserves an explicitly planned identity through the HTTP request and V5 artifact', async () => {
        runtime = await createPlannedExecution({ mode: 'MULTI_AGENT' });
        const plannedIdentity = {
            experimentId: 'planned-experiment',
            replicateId: 'planned-replicate',
            blockId: 'planned-block',
            treatmentOrder: 2
        };
        const response = await fastify.inject({
            method: 'POST',
            url: '/api/tasks/planned-identity-task/execute',
            payload: {
                ...runtime.payload,
                plannedReplicationIdentity: plannedIdentity
            }
        });

        expect(response.statusCode).toBe(200);
        const result = response.json<WorkbenchSessionState>();
        const run = await runtime.storage.getRun(result.runId!);
        if (run?.schemaVersion !== 5) throw new Error('Expected canonical V5.');
        expect(run.metadata.mode).toBe('MULTI_AGENT');
        expect(run.replication).toEqual(plannedIdentity);
        expect(runtime.inputs[0]?.context.plannedReplicationIdentity).toEqual(plannedIdentity);
        expect(runtime.replication.mock.results[0]?.value).toEqual(plannedIdentity);
    });

    it('rejects a malformed planned identity before execution or persistence', async () => {
        runtime = await createPlannedExecution();
        const response = await fastify.inject({
            method: 'POST',
            url: '/api/tasks/malformed-identity-task/execute',
            payload: {
                ...runtime.payload,
                plannedReplicationIdentity: {
                    experimentId: 'planned-experiment',
                    replicateId: 'planned-replicate',
                    blockId: 'planned-block',
                    treatmentOrder: 0
                }
            }
        });

        expect(response.statusCode).toBe(400);
        expect(response.json()).toMatchObject({
            error: expect.stringContaining('Replication identity')
        });
        expect(runtime.inputs).toEqual([]);
        expect(runtime.save).not.toHaveBeenCalled();
        expect(runtime.replication).not.toHaveBeenCalled();
        expect(runtime.remaining).toHaveLength(1);
        expect(runtime.calls().every((count) => count === 0)).toBe(true);
        expect(await fs.readdir(runtime.artifacts)).toEqual([]);
    });

    it('keeps phase IDs distinct when a concurrent same-task request is rejected and retried', async () => {
        const execution = runtime = await createPlannedExecution({ completions: [repairPatch(), repairPatch()] });
        const secondRepo = path.join(runtime.root, 'second-repository');
        await runtime.git('clone', '--local', runtime.repository, secondRepo);
        const taskId = 'shared-task-sse-identity';
        const address = await fastify.listen({ host: '127.0.0.1', port: 0 });
        const stream = await new Promise<IncomingMessage>((resolve, reject) => {
            get(`${address}/api/tasks/${taskId}/stream`, { signal: AbortSignal.timeout(55_000) }, resolve)
                .once('error', reject);
        });
        try {
            expect(stream.statusCode).toBe(200);
            expect(stream.headers['content-type']).toContain('text/event-stream');
            const readPhases = async () => {
                const phases: Extract<WorkbenchStreamEvent, { type: 'PHASE_TRANSITION' }>['payload'][] = [];
                let event = '';
                let completed = 0;
                for await (const line of createInterface({ input: stream })) {
                    if (line.startsWith('event: ')) event = line.slice(7);
                    if (!line.startsWith('data: ')) continue;
                    if (event === 'PHASE_TRANSITION') phases.push(JSON.parse(line.slice(6)));
                    if (event === 'ITERATION_COMPLETE' && ++completed === 2) return phases;
                }
                throw new Error('SSE closed before both executions completed.');
            };
            const executeOnSecondRepo = () => fastify.inject({
                method: 'POST',
                url: `/api/tasks/${taskId}/execute`,
                payload: { ...execution.payload, repoPath: secondRepo }
            });
            const [phases, [first, second]] = await Promise.all([
                readPhases(),
                (async () => {
                    const [accepted, conflict] = await Promise.all([execution.execute(taskId), executeOnSecondRepo()]);
                    expect(accepted.statusCode).toBe(200);
                    expect(conflict.statusCode).toBe(409);
                    expect(conflict.json<{ error: string }>().error).toContain('telemetria CPU');
                    let retried = await executeOnSecondRepo();
                    // The response can arrive before the first execution's gate cleanup finishes.
                    for (let attempt = 0; attempt < 50 && retried.statusCode === 409
                        && retried.json<{ error: string }>().error.includes('telemetria CPU'); attempt++) {
                        await delay(200);
                        retried = await executeOnSecondRepo();
                    }
                    expect(retried.statusCode).toBe(200);
                    return [accepted, retried] as const;
                })()
            ]);
            expect([first.statusCode, second.statusCode]).toEqual([200, 200]);
            const ids = [first, second].map((response) => response.json<WorkbenchSessionState>().runId);
            expect(ids).toEqual([expect.any(String), expect.any(String)]);
            expect(new Set(ids).size).toBe(2);
            expect(new Set(phases.map((phase) => phase.runId))).toEqual(new Set(ids));
            for (const id of ids) {
                expect(phases).toContainEqual({ state: 'INSPECTION', iteration: 1, runId: id });
                const stored = await runtime.storage.getRun(id!);
                expect(stored?.schemaVersion).toBe(5);
                expect(stored?.metadata.runId).toBe(id);
                expect(stored?.session.runId).toBe(id);
            }
        } finally {
            stream.destroy();
        }
    });

    it('does not expose a preallocated ID as persisted if saving the artifact fails', async () => {
        runtime = await createPlannedExecution();
        runtime.save.mockRejectedValueOnce(new Error('Mock artifact write failure.'));
        const response = await runtime.execute('sse-identity-save-failure');
        expect(runtime.save.mock.calls[0]?.[0].runId).toEqual(expect.any(String));
        expect(response.statusCode).toBe(500);
        const body = response.json<{ persisted: boolean; result: WorkbenchSessionState }>();
        expect(body).toMatchObject({
            persisted: false,
            result: {
                status: 'INFRASTRUCTURE_ERROR',
                autonomousRunSucceeded: false,
                failure: { phase: 'PERSISTENCE', category: 'PERSISTENCE_FAILURE' }
            }
        });
        expect(body.result.runId).toBeUndefined();
        expect(await fs.readdir(runtime.artifacts)).toEqual([]);
    });

    it('roundtrips actual Coder/Reviewer inference, usage and multi-agent refinement', async () => {
        runtime = await createPlannedExecution({
            mode: 'MULTI_AGENT', maxIterations: 2, maxTechnicalAttempts: 2,
            completions: [repairPatch('null'), reviewerResponse, repairPatch()]
        });
        const response = await runtime.execute('closure-refinement');
        expect(response.statusCode).toBe(200);
        const result = response.json<WorkbenchSessionState>();
        const run = await runtime.storage.getRun(result.runId!);
        if (run?.schemaVersion !== 5) throw new Error('Expected refinement V5.');
        expect(result.status).toBe('CONVERGED');
        expect(runtime.coder).toHaveBeenCalledTimes(2);
        expect(runtime.reviewer).toHaveBeenCalledTimes(1);
        expect(run.coderInvocations).toHaveLength(2);
        expect(run.technicalAttempts).toHaveLength(2);
        expect(run.candidates).toHaveLength(2);
        expect(run.semanticIterations).toHaveLength(2);
        expect(run.reviewerInvocations).toEqual([expect.objectContaining({
            candidateOrdinal: 1, semanticIteration: 1, outcome: 'REVIEW_COMPLETED',
            usage: expect.objectContaining({
                promptTokens: 0, completionTokens: 0, tokenUsageAvailable: true
            })
        })]);
        expect(run.candidates[0]!.patch.finalAutonomousVerifiedPatchHash).toBeNull();
        expect(run.candidates[1]!.patch.finalAutonomousVerifiedPatchHash).toBe(PATCH_HASH_V1(repairPatch()));
        const calls = runtime.calls();
        expect(await runtime.storage.getRun(result.runId!)).toEqual(run);
        expect(runtime.calls()).toEqual(calls);
        expect(runtime.remaining).toEqual([]);
    });

    it('roundtrips CREATE with a pre-run missing source, authoritative manifest and mutation-free replay', async () => {
        runtime = await createPlannedExecution({ category: 'CREATE' });
        const response = await runtime.execute('closure-create');
        expect(response.statusCode).toBe(200);
        const result = response.json<WorkbenchSessionState>();
        const run = await runtime.storage.getRun(result.runId!);
        if (run?.schemaVersion !== 5) throw new Error('Expected CREATE V5.');
        expect(result.status).toBe('CONVERGED');
        expect(run.fixtureSnapshot.manifest).toMatchObject({
            targetSources: { 'src/generated.js': '' }
        });
        expect(run.candidates[0]!.patch.rawPatch).toContain('--- /dev/null');
        expect(run.candidates[0]!.patch.finalAutonomousVerifiedPatchHash).toBe(
            run.candidates[0]!.patch.appliedPatchHash
        );
        expect(run.semanticIterations[0]!.oracleObservations).toEqual(expect.arrayContaining([
            expect.objectContaining({
                oracle: 'BUILD_SYNTAX',
                buildEvidence: expect.objectContaining({
                    coverage: expect.objectContaining({ manifest: { files: ['src/generated.js'] } })
                })
            })
        ]));
        const before = await runtime.git('status', '--porcelain');
        const calls = runtime.calls();
        expect(await runtime.storage.getRun(result.runId!)).toEqual(run);
        expect(runtime.calls()).toEqual(calls);
        expect(await runtime.git('status', '--porcelain')).toEqual(before);
        await expect(fs.stat(path.join(runtime.repository, 'src', 'generated.js')))
            .rejects.toMatchObject({ code: 'ENOENT' });
    });

    it.each(['model', 'extraction'] as const)('keeps semantic ordinals and Reviewer parents correct after a %s failure', async (failure) => {
        runtime = await createPlannedExecution({
            mode: 'MULTI_AGENT', maxIterations: 3, maxTechnicalAttempts: 3,
            completions: [
                failure === 'model' ? new Error('Controlled local endpoint failure') : 'no patch was extracted',
                repairPatch('null'), reviewerResponse, repairPatch()
            ]
        });
        const response = await runtime.execute(`closure-recovered-${failure}`);
        expect(response.statusCode).toBe(200);
        const result = response.json<WorkbenchSessionState>();
        const run = await runtime.storage.getRun(result.runId!);
        if (run?.schemaVersion !== 5) throw new Error('Expected recovered V5.');
        expect(result.status).toBe('CONVERGED');
        expect(run.coderInvocations.map((call) => [
            call.semanticIterationTarget, call.attempt, call.outcome
        ])).toEqual([
            [1, 1, failure === 'model' ? 'MODEL_FAILURE' : 'EXTRACTION_FAILURE'],
            [1, 2, 'CANDIDATE_EXTRACTED'],
            [2, 1, 'CANDIDATE_EXTRACTED']
        ]);
        expect(run.semanticIterations.map((iteration) => [
            iteration.semanticIteration, iteration.semanticIterationTarget
        ])).toEqual([[1, 1], [2, 2]]);
        expect(run.reviewerInvocations).toMatchObject([{
            semanticIteration: 1, candidateOrdinal: 1, outcome: 'REVIEW_COMPLETED'
        }]);
        const calls = runtime.calls();
        expect(await runtime.storage.getRun(result.runId!)).toEqual(run);
        expect(runtime.calls()).toEqual(calls);
    });

    it('persists the real pre-apply flapping rejection without V4 or synthetic semantic verification', async () => {
        runtime = await createPlannedExecution({
            mode: 'MULTI_AGENT', maxIterations: 2, maxTechnicalAttempts: 2,
            completions: [repairPatch('null'), reviewerResponse, repairPatch('null')]
        });
        const response = await runtime.execute('closure-flapping-blocker');
        expect(response.statusCode).toBe(200);
        const input = runtime.inputs[0]!;
        expect(input.session.status).toBe('UNRESOLVED');
        expect(input.context.runtimeRecords.materializationBlockers).toEqual([]);
        expect(input.context.runtimeRecords.coderInvocations).toHaveLength(2);
        expect(input.context.runtimeRecords.technicalAttempts).toHaveLength(2);
        const run = await runtime.storage.getRun(response.json<WorkbenchSessionState>().runId!);
        if (run?.schemaVersion !== 5) throw new Error('Expected flapping V5.');
        expect(run.technicalAttempts[1]).toMatchObject({
            outcome: 'CANDIDATE_REJECTED', candidateOrdinal: 2,
            rejection: { stage: 'PRE_APPLY_POLICY', previousCandidateOrdinal: 1 }
        });
        expect(run.candidates[1]!.patch.appliedPatch).toBeNull();
        expect(run.semanticIterations).toHaveLength(1);
        expect(runtime.apply).toHaveBeenCalledTimes(1);
        const calls = runtime.calls();
        expect(await runtime.storage.getRun(run.metadata.runId)).toEqual(run);
        expect(runtime.calls()).toEqual(calls);
        expect(runtime.legacy).not.toHaveBeenCalled();
    });
});
