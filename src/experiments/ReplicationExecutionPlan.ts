import { randomUUID } from 'node:crypto';
import type { ExperimentMode } from '../types/analytics.js';
import type { ReplicationIdentityV5 } from '../types/experimentV5.js';

export interface ReplicationExecutionPlan {
    readonly kind: 'SINGLE_TREATMENT';
    readonly mode: ExperimentMode;
    readonly replication: ReplicationIdentityV5;
}

export const assertReplicationIdentity: (
    value: unknown
) => asserts value is ReplicationIdentityV5 = (
    value: unknown
) => {
    if (
        typeof value !== 'object' ||
        value === null ||
        Array.isArray(value)
    ) {
        throw new TypeError(
            'Replication identity deve essere un oggetto.'
        );
    }

    const identity = value as Record<string, unknown>;
    const expectedKeys = [
        'experimentId',
        'replicateId',
        'blockId',
        'treatmentOrder'
    ];
    if (
        Object.keys(identity).length !== expectedKeys.length ||
        expectedKeys.some((key) => !Object.hasOwn(identity, key)) ||
        typeof identity.experimentId !== 'string' ||
        identity.experimentId.trim().length === 0 ||
        typeof identity.replicateId !== 'string' ||
        identity.replicateId.trim().length === 0 ||
        typeof identity.blockId !== 'string' ||
        identity.blockId.trim().length === 0 ||
        typeof identity.treatmentOrder !== 'number' ||
        !Number.isInteger(identity.treatmentOrder) ||
        identity.treatmentOrder <= 0
    ) {
        throw new TypeError(
            'Replication identity incompleta o non valida.'
        );
    }
};

export const createSingleTreatmentExecutionPlan = (
    mode: ExperimentMode,
    plannedIdentity?: unknown
): ReplicationExecutionPlan => {
    let replication: ReplicationIdentityV5;
    if (plannedIdentity === undefined) {
        const assignedIds = new Set<string>();
        const createDistinctId = (): string => {
            let id = randomUUID();
            while (assignedIds.has(id)) {
                id = randomUUID();
            }
            assignedIds.add(id);
            return id;
        };

        replication = Object.freeze({
            experimentId: createDistinctId(),
            replicateId: createDistinctId(),
            blockId: createDistinctId(),
            treatmentOrder: 1
        });
    } else {
        assertReplicationIdentity(plannedIdentity);
        replication = Object.freeze({
            ...plannedIdentity
        });
    }

    assertReplicationIdentity(replication);

    return Object.freeze({
        kind: 'SINGLE_TREATMENT',
        mode,
        replication
    });
};
