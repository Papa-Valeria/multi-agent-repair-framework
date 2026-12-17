import { describe, expect, it, jest } from '@jest/globals';

import type { CoderAgent } from '../src/agents/CoderAgent.js';
import type { ReviewerAgent } from '../src/agents/ReviewerAgent.js';
import type { GitManager } from '../src/git/GitManager.js';
import { validatePatchStructure } from '../src/git/UnifiedDiff.js';
import type { ContextBuilder, InitialContextParams } from '../src/orchestration/ContextBuilder.js';
import { RefinementFSM } from '../src/orchestration/RefinementFSM.js';
import { resolveTerminalState } from '../src/orchestration/TerminalStatePolicy.js';
import { TelemetryTracker } from '../src/telemetry/TelemetryTracker.js';
import type { ExperimentLimits } from '../src/types/analytics.js';
import type { OracleResult, TestExecutionReport } from '../src/types/domain.js';
import { PATCH_HASH_V1 } from '../src/types/experimentV5.js';
import type { BuildSyntaxOracle } from '../src/verification/BuildSyntaxOracle.js';
import type { SemgrepEngine } from '../src/verification/SemgrepEngine.js';
import type { TestHarness } from '../src/verification/TestHarness.js';
import type { OracleDecision } from '../src/verification/OracleDecision.js';

const patch = [
  '--- a/src/example.ts',
  '+++ b/src/example.ts',
  '@@ -1 +1 @@',
  '-export const value = 1;',
  '+export const value = 2;'
].join('\n');

const params: InitialContextParams = {
  issueSpec: 'Update the exported value.',
  category: 'REPAIR',
  targetFiles: ['src/example.ts'],
  testFiles: ['tests/example.test.ts']
};

const testReport: TestExecutionReport = {
  oracleStatus: 'PASS',
  command: 'pytest',
  args: ['-q', 'tests/example.test.ts'],
  cwd: '.',
  timeoutMs: 5_000,
  envAllowList: [],
  oracleFilesExecuted: ['tests/example.test.ts'],
  implicitDiscoveryUsed: false,
  expectedExitPolicy: {
    passExitCodes: [0],
    failExitCodes: [1],
    executionErrorExitCodes: []
  },
  exitCode: 0,
  suitePassed: true,
  timedOut: false,
  oracleFailed: false,
  totalTests: 1,
  passedTests: 1,
  failedTests: 0,
  skippedTests: 0,
  xfailedTests: 0,
  xpassedTests: 0,
  errorTests: 0,
  passRate: 1,
  durationMs: 2,
  failureDetails: [],
  stdout: '1 passed',
  stderr: '',
  rawStdout: '1 passed',
  rawStderr: '',
  stdoutTruncated: false,
  stderrTruncated: false,
  executionDurationMs: 2
};

const verificationResultSet = (
  semgrepStatus: 'PASS' | 'FAIL'
): {
  readonly build: OracleResult<'BUILD_SYNTAX'>;
  readonly semgrep: OracleResult<'SEMGREP'>;
  readonly functionalTest: OracleResult<'FUNCTIONAL_TEST'>;
} => ({
  build: {
    oracle: 'BUILD_SYNTAX',
    status: 'PASS',
    required: true,
    durationMs: 1,
    summary: 'Build passed.',
    evidence: {
      command: 'npm',
      args: ['run', 'build'],
      cwd: '.',
      timeoutMs: 5_000,
      envAllowList: [],
      exitCode: 0,
      timedOut: false,
      stdout: '',
      stderr: '',
      stdoutTruncated: false,
      stderrTruncated: false
    }
  },
  semgrep: {
    oracle: 'SEMGREP',
    status: semgrepStatus,
    required: true,
    durationMs: 1,
    summary: `Semgrep ${semgrepStatus}.`,
    evidence: {
      findings: semgrepStatus === 'FAIL'
        ? [{
          ruleId: 'test.rule',
          path: 'src/example.ts',
          startLine: 1,
          endLine: 1,
          severity: 'ERROR',
          message: 'Observed finding.'
        }]
        : [],
      scannedFiles: ['src/example.ts']
    }
  },
  functionalTest: {
    oracle: 'FUNCTIONAL_TEST',
    status: 'PASS',
    required: true,
    durationMs: 2,
    summary: 'Functional tests passed.',
    evidence: {
      report: testReport
    }
  }
});

const applicabilityFailure = (
  value: string
): OracleResult<'APPLICABILITY'> => ({
  oracle: 'APPLICABILITY',
  status: 'FAIL',
  required: true,
  durationMs: 1,
  summary: 'Patch rejected by the applicability probe.',
  evidence: {
    applyMode: 'NOT_APPLICABLE',
    patchHash: PATCH_HASH_V1(value),
    reason: 'Patch rejected by the applicability probe.'
  }
});

function createRejectedCandidateRuntime(
  limits: ExperimentLimits
) {
  const evaluateApplicabilityWithStructure = jest.fn(async (value: string) => ({
    result: applicabilityFailure(value),
    structuralViolations: validatePatchStructure(value).violations
  }));
  const gitManager = {
    getHead: jest.fn(async () => 'initial-head'),
    assertWorkingTreeClean: jest.fn(async () => undefined),
    computePatchHash: jest.fn((value: string) => PATCH_HASH_V1(value)),
    evaluateApplicability: jest.fn(async (value: string) =>
      applicabilityFailure(value)
    ),
    evaluateApplicabilityWithStructure,
    normalizeRejectedPatch: jest.fn(async () => null),
    rollback: jest.fn(async () => ({
      status: 'SUCCESS' as const,
      initialHead: 'initial-head',
      finalHead: 'initial-head',
      repositoryClean: true,
      workingTreeStatus: ''
    }))
  } as unknown as GitManager;
  const coder = {
    generatePatch: jest.fn(async () => patch)
  } as unknown as CoderAgent;
  const buildSyntaxOracle = {
    evaluate: jest.fn(async () => {
      throw new Error('Build must not run for a rejected candidate.');
    })
  } as unknown as BuildSyntaxOracle;
  const semgrep = {
    evaluate: jest.fn(async () => {
      throw new Error('Semgrep must not run for a rejected candidate.');
    })
  } as unknown as SemgrepEngine;
  const testHarness = {
    evaluate: jest.fn(async () => {
      throw new Error('Tests must not run for a rejected candidate.');
    })
  } as unknown as TestHarness;
  const reviewer = {
    review: jest.fn(async () => {
      throw new Error('Reviewer must not run for a rejected candidate.');
    })
  } as unknown as ReviewerAgent;
  const contextBuilder = {
    buildInitialPayload: jest.fn(async () => 'initial payload'),
    buildTechnicalRetryPayload: jest.fn(() => 'technical retry payload'),
    buildRefinementPayload: jest.fn(() => 'refinement payload')
  } as unknown as ContextBuilder;
  const fsm = new RefinementFSM(
    'terminal-state-runtime',
    gitManager,
    semgrep,
    testHarness,
    buildSyntaxOracle,
    coder,
    reviewer,
    contextBuilder,
    new TelemetryTracker(),
    limits
  );

  return {
    fsm,
    gitManager,
    coder,
    buildSyntaxOracle,
    semgrep,
    testHarness,
    reviewer,
    evaluateApplicability: evaluateApplicabilityWithStructure
  };
}

function createVerifiedCandidateRuntime(
  semgrepStatus: 'PASS' | 'FAIL',
  applyFailure = false
) {
  const oracleResults = verificationResultSet(semgrepStatus);
  const gitManager = {
    getHead: jest.fn(async () => 'initial-head'),
    assertWorkingTreeClean: jest.fn(async () => undefined),
    computePatchHash: jest.fn((value: string) => PATCH_HASH_V1(value)),
    evaluateApplicabilityWithStructure: jest.fn(async (value: string) => ({
      result: {
        oracle: 'APPLICABILITY' as const,
        status: 'PASS' as const,
        required: true,
        durationMs: 1,
        summary: 'Patch is applicable.',
        evidence: {
          applyMode: 'GIT' as const,
          patchHash: PATCH_HASH_V1(value)
        }
      },
      structuralViolations: validatePatchStructure(value).violations
    })),
    applyPatch: jest.fn(async () => {
      if (applyFailure) {
        throw new Error('Controlled patch application failure.');
      }

      return 'GIT' as const;
    }),
    rollback: jest.fn(async () => ({
      status: 'SUCCESS' as const,
      initialHead: 'initial-head',
      finalHead: 'initial-head',
      repositoryClean: true,
      workingTreeStatus: ''
    }))
  } as unknown as GitManager;
  const buildSyntaxOracle = {
    evaluate: jest.fn(async () => oracleResults.build)
  } as unknown as BuildSyntaxOracle;
  const semgrep = {
    evaluate: jest.fn(async () => oracleResults.semgrep)
  } as unknown as SemgrepEngine;
  const testHarness = {
    evaluate: jest.fn(async () => oracleResults.functionalTest)
  } as unknown as TestHarness;
  const coder = {
    generatePatch: jest.fn(async () => patch)
  } as unknown as CoderAgent;
  const reviewer = {
    review: jest.fn(async () => {
      throw new Error('Reviewer should not run when maxIterations is one.');
    })
  } as unknown as ReviewerAgent;
  const contextBuilder = {
    buildInitialPayload: jest.fn(async () => 'initial payload'),
    buildTechnicalRetryPayload: jest.fn(() => 'technical retry payload'),
    buildRefinementPayload: jest.fn(() => 'refinement payload')
  } as unknown as ContextBuilder;
  const fsm = new RefinementFSM(
    'terminal-state-runtime',
    gitManager,
    semgrep,
    testHarness,
    buildSyntaxOracle,
    coder,
    reviewer,
    contextBuilder,
    new TelemetryTracker(),
    {
      maxIterations: 1,
      maxTechnicalAttempts: 1
    }
  );

  return {
    fsm,
    buildSyntaxOracle,
    semgrep,
    testHarness
  };
}

function createDecision(
  overrides: Partial<OracleDecision>
): OracleDecision {
  return {
    converged: false,
    shouldRefine: false,
    hasExecutionError: false,
    hasRequiredUnavailable: false,
    hasInvariantViolation: false,
    failedResults: [],
    executionErrors: [],
    requiredUnavailable: [],
    missingRequiredOracles: [],
    duplicateOracles: [],
    requirementMismatches: [],
    blockedResults: [],
    hasBlockedResults: false,
    ...overrides
  };
}

describe('TerminalStateRuntime', () => {
  it('requires applied and verified evidence for autonomous success', async () => {
    const runtime = createVerifiedCandidateRuntime('PASS');
    const state = await runtime.fsm.runLoop(params);
    const provenance = runtime.fsm.getPatchProvenances()[0];

    expect(state.status).toBe('CONVERGED');
    expect(state.autonomousStatus).toBe('CONVERGED');
    expect(state.finalizationStatus).toBe('NOT_FINALIZED');
    expect(state.candidateVerified).toBe(true);
    expect(state.autonomousRunSucceeded).toBe(true);
    expect(state.rollbackResult?.status).toBe('SUCCESS');
    expect(provenance?.appliedPatchHash).toBe(PATCH_HASH_V1(patch));
    expect(provenance?.finalAutonomousVerifiedPatchHash).toBe(
      provenance?.appliedPatchHash
    );
    expect(runtime.buildSyntaxOracle.evaluate).toHaveBeenCalledTimes(1);
    expect(runtime.semgrep.evaluate).toHaveBeenCalledTimes(1);
    expect(runtime.testHarness.evaluate).toHaveBeenCalledTimes(1);
  });

  it('does not turn APPLY success plus observed verification FAIL into autonomous success', async () => {
    const runtime = createVerifiedCandidateRuntime('FAIL');
    const state = await runtime.fsm.runLoop(params);

    expect(state.status).toBe('UNRESOLVED');
    expect(state.autonomousStatus).toBe('UNRESOLVED');
    expect(state.candidateVerified).toBe(false);
    expect(state.autonomousRunSucceeded).toBe(false);
    expect(state.rollbackResult?.status).toBe('SUCCESS');
    expect(state.iterations[0]?.verification.oracleResults).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          oracle: 'SEMGREP',
          status: 'FAIL'
        })
      ])
    );
    expect(state.terminationReason).toContain(
      'REFINEMENT_BUDGET_EXHAUSTED'
    );
  });

  it('keeps application failure separate from applicability and verification', async () => {
    const runtime = createVerifiedCandidateRuntime('PASS', true);
    const state = await runtime.fsm.runLoop(params);
    const provenance = runtime.fsm.getPatchProvenances()[0];

    expect(state.status).toBe('INFRASTRUCTURE_ERROR');
    expect(state.failure).toMatchObject({
      category: 'PATCH_APPLICATION_FAILURE'
    });
    expect(state.candidateVerified).toBe(false);
    expect(state.autonomousRunSucceeded).toBe(false);
    expect(state.rollbackResult?.status).toBe('SUCCESS');
    expect(provenance).toMatchObject({
      appliedPatch: null,
      appliedPatchHash: null,
      applyMode: 'NOT_APPLICABLE'
    });
    expect(state.iterations[0]?.verification.oracleResults).toEqual([
      expect.objectContaining({
        oracle: 'APPLICABILITY',
        status: 'PASS'
      })
    ]);
    expect(runtime.buildSyntaxOracle.evaluate).not.toHaveBeenCalled();
    expect(runtime.semgrep.evaluate).not.toHaveBeenCalled();
    expect(runtime.testHarness.evaluate).not.toHaveBeenCalled();
  });

  it('resolves exhausted technical applicability attempts as budget exhaustion without verification observations', async () => {
    const limits: ExperimentLimits = {
      maxIterations: 2,
      maxTechnicalAttempts: 2
    };
    const runtime = createRejectedCandidateRuntime(limits);

    const state = await runtime.fsm.runLoop(params);

    expect(runtime.coder.generatePatch).toHaveBeenCalledTimes(2);
    expect(runtime.evaluateApplicability).toHaveBeenCalledTimes(2);
    expect(runtime.buildSyntaxOracle.evaluate).not.toHaveBeenCalled();
    expect(runtime.semgrep.evaluate).not.toHaveBeenCalled();
    expect(runtime.testHarness.evaluate).not.toHaveBeenCalled();
    expect(runtime.reviewer.review).not.toHaveBeenCalled();
    expect(state.status).toBe('UNRESOLVED');
    expect(state.autonomousStatus).toBe('UNRESOLVED');
    expect(state.finalizationStatus).toBe('NOT_FINALIZED');
    expect(state.candidateVerified).toBe(false);
    expect(state.autonomousRunSucceeded).toBe(false);
    expect(state.failure).toMatchObject({
      category: 'PATCH_NOT_APPLICABLE'
    });
    expect(state.iterations[0]).toMatchObject({
      technicalAttempts: limits.maxTechnicalAttempts,
      verification: {
        verified: false,
        oracleResults: [
          { oracle: 'APPLICABILITY', status: 'FAIL' }
        ]
      }
    });
    expect(state.terminationReason).toContain(
      'REFINEMENT_BUDGET_EXHAUSTED'
    );
    expect(state.terminationReason).not.toContain(
      'VERIFICATION_GATES_FAILED'
    );

    const baselineRuntime = createRejectedCandidateRuntime(limits);
    const baselineState = await baselineRuntime.fsm.runBaseline(params);
    expect(baselineState.status).toBe(state.status);
    expect(baselineState.terminationReason).toBe(state.terminationReason);
  });

  it.each([
    {
      name: 'required Oracle unavailability outranks exhausted budget',
      decision: createDecision({ hasRequiredUnavailable: true }),
      expected: {
        status: 'UNRESOLVED',
        reason: 'REQUIRED_ORACLE_UNAVAILABLE'
      }
    },
    {
      name: 'Oracle execution error is not converted to verification failure',
      decision: createDecision({ hasExecutionError: true }),
      expected: {
        status: 'INFRASTRUCTURE_ERROR',
        reason: 'INFRASTRUCTURE_FAILURE'
      }
    },
    {
      name: 'observed Oracle failure resolves to budget exhaustion when refinement is exhausted',
      decision: createDecision({ shouldRefine: true }),
      expected: {
        status: 'UNRESOLVED',
        reason: 'REFINEMENT_BUDGET_EXHAUSTED'
      }
    }
  ])('$name', ({ decision, expected }) => {
    expect(resolveTerminalState({
      decision,
      refinementBudgetExhausted: true
    })).toEqual(expected);
  });

  it('keeps failure, extraction, and application categories distinct under the frozen policy', () => {
    expect(resolveTerminalState({
      failure: {
        phase: 'INSPECTION',
        category: 'MODEL_GENERATION_FAILURE',
        message: 'Model invocation failed.',
        recoverable: false
      },
      refinementBudgetExhausted: true
    })).toEqual({
      status: 'INFRASTRUCTURE_ERROR',
      reason: 'INFRASTRUCTURE_FAILURE'
    });

    expect(resolveTerminalState({
      failure: {
        phase: 'INSPECTION',
        category: 'DIFF_EXTRACTION_FAILURE',
        message: 'No diff was extracted.',
        recoverable: false
      },
      refinementBudgetExhausted: true
    })).toEqual({
      status: 'FAILED',
      reason: 'EXPERIMENTAL_OUTPUT_FAILURE'
    });

    expect(resolveTerminalState({
      failure: {
        phase: 'PATCH_APPLICATION',
        category: 'PATCH_APPLICATION_FAILURE',
        message: 'Patch application failed.',
        recoverable: false
      },
      refinementBudgetExhausted: true
    })).toEqual({
      status: 'INFRASTRUCTURE_ERROR',
      reason: 'INFRASTRUCTURE_FAILURE'
    });
  });

  it('gives observed Oracle failure the policy-defined budget reason at exhaustion', () => {
    const failedDecision = createDecision({
      shouldRefine: true
    });

    expect(resolveTerminalState({
      decision: failedDecision,
      refinementBudgetExhausted: true
    })).toEqual({
      status: 'UNRESOLVED',
      reason: 'REFINEMENT_BUDGET_EXHAUSTED'
    });
  });
});
