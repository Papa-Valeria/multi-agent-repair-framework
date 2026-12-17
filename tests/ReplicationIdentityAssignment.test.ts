import {
    describe,
    expect,
    it
} from '@jest/globals';
import {
    assertReplicationIdentity,
    createSingleTreatmentExecutionPlan
} from '../src/experiments/ReplicationExecutionPlan.js';

describe('authoritative replication identity assignment', () => {
    it.each(['BASELINE', 'MULTI_AGENT'] as const)(
        'creates a frozen singleton plan before a %s run',
        (mode) => {
            const plan =
                createSingleTreatmentExecutionPlan(mode);
            const identity =
                plan.replication;

            expect(plan.kind).toBe('SINGLE_TREATMENT');
            expect(plan.mode).toBe(mode);
            expect(identity.experimentId).toMatch(
                /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
            );
            expect(identity.replicateId).toMatch(
                /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
            );
            expect(identity.blockId).toMatch(
                /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
            );
            expect(new Set([
                identity.experimentId,
                identity.replicateId,
                identity.blockId
            ]).size).toBe(3);
            expect(identity.treatmentOrder).toBe(1);
            expect(Object.isFrozen(plan)).toBe(true);
            expect(Object.isFrozen(identity)).toBe(true);
            expect(() => assertReplicationIdentity(identity)).not.toThrow();
        }
    );

    it('assigns independent experiment, replicate, and block identities per plan', () => {
        const first =
            createSingleTreatmentExecutionPlan('BASELINE');
        const second =
            createSingleTreatmentExecutionPlan('MULTI_AGENT');

        expect(first.replication.experimentId)
            .not.toBe(second.replication.experimentId);
        expect(first.replication.replicateId)
            .not.toBe(second.replication.replicateId);
        expect(first.replication.blockId)
            .not.toBe(second.replication.blockId);
    });

    it.each([
        { mode: 'BASELINE' as const, treatmentOrder: 1 },
        { mode: 'MULTI_AGENT' as const, treatmentOrder: 2 }
    ])(
        'preserves an explicitly planned identity for %s',
        ({ mode, treatmentOrder }) => {
            const plannedIdentity = {
                experimentId: 'planned-experiment',
                replicateId: 'planned-replicate',
                blockId: 'planned-block',
                treatmentOrder
            };
            const plan =
                createSingleTreatmentExecutionPlan(
                    mode,
                    plannedIdentity
                );

            expect(plan.kind).toBe('SINGLE_TREATMENT');
            expect(plan.mode).toBe(mode);
            expect(plan.replication).toEqual(plannedIdentity);
            expect(plan.replication).not.toBe(plannedIdentity);
            expect(Object.isFrozen(plan.replication)).toBe(true);
        }
    );

    it.each([
        null,
        {},
        {
            experimentId: '',
            replicateId: 'replicate',
            blockId: 'block',
            treatmentOrder: 1
        },
        {
            experimentId: 'experiment',
            replicateId: 'replicate',
            blockId: 'block',
            treatmentOrder: 0
        }
    ])('rejects an invalid explicitly planned identity: %p', (identity) => {
        expect(() =>
            createSingleTreatmentExecutionPlan(
                'BASELINE',
                identity
            )
        ).toThrow(TypeError);
    });

    it.each([
        undefined,
        null,
        {},
        {
            experimentId: 'experiment',
            replicateId: 'replicate',
            blockId: 'block',
            treatmentOrder: 0
        },
        {
            experimentId: 'experiment',
            replicateId: 'replicate',
            blockId: 'block',
            treatmentOrder: 1,
            extra: 'not-contractual'
        }
    ])('rejects an incomplete or invalid identity: %p', (identity) => {
        expect(() => assertReplicationIdentity(identity)).toThrow(
            TypeError
        );
    });
});
