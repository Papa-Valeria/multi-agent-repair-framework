import type {
    CandidateV5,
    CoderInvocationV5,
    ReviewerInvocationV5,
    SemanticIterationV5,
    TechnicalAttemptV5,
    TechnicalGateObservationV5
} from './experimentV5.js';

export interface V5RuntimeRecords {
    readonly observationVersion?: 1;
    readonly technicalGateObservations?: readonly TechnicalGateObservationV5[];
    readonly coderInvocations: readonly CoderInvocationV5[];
    readonly technicalAttempts: readonly TechnicalAttemptV5[];
    readonly candidates: readonly CandidateV5[];
    readonly semanticIterations: readonly SemanticIterationV5[];
    readonly reviewerInvocations: readonly ReviewerInvocationV5[];
    readonly materializationBlockers: readonly string[];
}
