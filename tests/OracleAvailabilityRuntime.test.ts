import { describe, expect, it, jest } from '@jest/globals';

import type { CoderAgent } from '../src/agents/CoderAgent.js';
import type { ReviewerAgent } from '../src/agents/ReviewerAgent.js';
import type { GitManager } from '../src/git/GitManager.js';
import { validatePatchStructure } from '../src/git/UnifiedDiff.js';
import type { ContextBuilder, InitialContextParams } from '../src/orchestration/ContextBuilder.js';
import { RefinementFSM } from '../src/orchestration/RefinementFSM.js';
import { TelemetryTracker } from '../src/telemetry/TelemetryTracker.js';
import type {
  FunctionalTestOracleConfig,
  OracleResult,
  TestExecutionReport
} from '../src/types/domain.js';
import { PATCH_HASH_V1 } from '../src/types/experimentV5.js';
import { BuildSyntaxOracle } from '../src/verification/BuildSyntaxOracle.js';
import { SemgrepEngine } from '../src/verification/SemgrepEngine.js';
import { DEFAULT_SEMGREP_PROFILE } from '../src/verification/SemgrepProfile.js';
import { TestHarness } from '../src/verification/TestHarness.js';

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

const expectedExitPolicy = {
  passExitCodes: [0],
  failExitCodes: [1],
  executionErrorExitCodes: [2, 3, 4, 5]
};

const createTestReport = (
  status: TestExecutionReport['oracleStatus'],
  durationMs: number
): TestExecutionReport => {
  const isPass = status === 'PASS';
  const isFail = status === 'FAIL';
  const isUnavailable = status === 'NOT_AVAILABLE';
  const isBlocked = status === 'BLOCKED';
  const exitCode = isPass ? 0 : isFail ? 1 : null;
  const totalTests = isPass || isFail ? 1 : 0;
  const passedTests = isPass ? 1 : 0;
  const failedTests = isFail ? 1 : 0;

  return {
    oracleStatus: status,
    command: isUnavailable || isBlocked ? null : 'pytest',
    args: isUnavailable || isBlocked ? [] : ['-q'],
    cwd: isUnavailable || isBlocked ? null : '.',
    timeoutMs: isUnavailable || isBlocked ? null : 5_000,
    envAllowList: [],
    oracleFilesExecuted: isPass || isFail ? ['tests/example.test.ts'] : [],
    implicitDiscoveryUsed: false,
    expectedExitPolicy: isUnavailable || isBlocked ? null : expectedExitPolicy,
    exitCode,
    suitePassed: isPass,
    timedOut: false,
    oracleFailed: status === 'EXECUTION_ERROR',
    ...(status === 'EXECUTION_ERROR'
      ? { oracleFailureReason: 'Controlled test execution error.' }
      : {}),
    totalTests,
    passedTests,
    failedTests,
    skippedTests: 0,
    xfailedTests: 0,
    xpassedTests: 0,
    errorTests: 0,
    passRate: isPass ? 1 : 0,
    durationMs,
    failureDetails: [],
    stdout: '',
    stderr: '',
    rawStdout: '',
    rawStderr: '',
    stdoutTruncated: false,
    stderrTruncated: false,
    executionDurationMs: isPass || isFail ? durationMs : 0
  };
};

const buildResult = (
  status: OracleResult<'BUILD_SYNTAX'>['status'],
  durationMs: number
): OracleResult<'BUILD_SYNTAX'> => ({
  oracle: 'BUILD_SYNTAX',
  status,
  required: true,
  durationMs,
  summary: `Build ${status}.`,
  evidence: {
    command: status === 'NOT_AVAILABLE' ? '' : 'npm',
    args: status === 'NOT_AVAILABLE' ? [] : ['run', 'build'],
    cwd: status === 'NOT_AVAILABLE' ? '' : '.',
    timeoutMs: status === 'NOT_AVAILABLE' ? 0 : 5_000,
    envAllowList: [],
    exitCode: status === 'PASS' ? 0 : status === 'FAIL' ? 1 : null,
    timedOut: false,
    stdout: '',
    stderr: '',
    stdoutTruncated: false,
    stderrTruncated: false,
    ...(status === 'EXECUTION_ERROR'
      ? { executionError: 'Controlled build execution error.' }
      : {})
  }
});

const semgrepResult = (
  status: OracleResult<'SEMGREP'>['status'],
  durationMs: number
): OracleResult<'SEMGREP'> => ({
  oracle: 'SEMGREP',
  status,
  required: true,
  durationMs,
  summary: `Semgrep ${status}.`,
  evidence: {
    findings: status === 'FAIL'
      ? [{
        ruleId: 'test.rule',
        path: 'src/example.ts',
        startLine: 1,
        endLine: 1,
        severity: 'ERROR',
        message: 'Observed finding.'
      }]
      : [],
    scannedFiles: status === 'NOT_AVAILABLE' ? [] : ['src/example.ts'],
    ...(status === 'EXECUTION_ERROR'
      ? { executionError: 'Controlled Semgrep execution error.' }
      : {})
  }
});

const functionalTestResult = (
  status: OracleResult<'FUNCTIONAL_TEST'>['status'],
  durationMs: number
): OracleResult<'FUNCTIONAL_TEST'> => ({
  oracle: 'FUNCTIONAL_TEST',
  status,
  required: true,
  durationMs,
  summary: `Functional test ${status}.`,
  evidence: {
    report: createTestReport(status, durationMs)
  }
});

interface OracleSet {
  readonly build?: OracleResult<'BUILD_SYNTAX'>;
  readonly semgrep?: OracleResult<'SEMGREP'>;
  readonly functionalTest?: OracleResult<'FUNCTIONAL_TEST'>;
  readonly coderFailure?: Error;
}

function createRuntime(oracleSet: OracleSet = {}) {
  const telemetry = new TelemetryTracker();
  const gitManager = {
    getHead: jest.fn(async () => 'initial-head'),
    assertWorkingTreeClean: jest.fn(async () => undefined),
    computePatchHash: jest.fn((value: string) => PATCH_HASH_V1(value)),
    evaluateApplicabilityWithStructure: jest.fn(async (value: string) => ({
      result: {
        oracle: 'APPLICABILITY' as const,
        status: 'PASS' as const,
        required: true,
        durationMs: 2,
        summary: 'Patch applicable.',
        evidence: {
          applyMode: 'GIT' as const,
          patchHash: PATCH_HASH_V1(value)
        }
      },
      structuralViolations: validatePatchStructure(value).violations
    })),
    normalizeRejectedPatch: jest.fn(async () => null),
    applyPatch: jest.fn(async () => 'GIT' as const),
    rollback: jest.fn(async () => ({
      status: 'SUCCESS' as const,
      initialHead: 'initial-head',
      finalHead: 'initial-head',
      repositoryClean: true,
      workingTreeStatus: ''
    }))
  } as unknown as GitManager;

  const buildSyntaxOracle = {
    evaluate: jest.fn(async () =>
      oracleSet.build ?? buildResult('PASS', 3)
    )
  } as unknown as BuildSyntaxOracle;

  const semgrep = {
    evaluate: jest.fn(async () =>
      oracleSet.semgrep ?? semgrepResult('PASS', 5)
    )
  } as unknown as SemgrepEngine;

  const testHarness = {
    evaluate: jest.fn(async () =>
      oracleSet.functionalTest ?? functionalTestResult('PASS', 7)
    )
  } as unknown as TestHarness;

  const coder = {
    generatePatch: jest.fn(async () => {
      if (oracleSet.coderFailure) {
        throw oracleSet.coderFailure;
      }

      return patch;
    })
  } as unknown as CoderAgent;

  const reviewer = {
    review: jest.fn(async () => ({
      reviewerMode: 'LLM' as const,
      feedback: {
        rootCauseSummary: '',
        violationsPrunedCount: 0,
        targetRemediations: [],
        securityPriorityStrict: true,
        flappingDetected: false
      }
    }))
  } as unknown as ReviewerAgent;

  const contextBuilder = {
    buildInitialPayload: jest.fn(async () => 'initial payload'),
    buildTechnicalRetryPayload: jest.fn(() => 'technical retry payload'),
    buildRefinementPayload: jest.fn(() => 'refinement payload')
  } as unknown as ContextBuilder;

  const fsm = new RefinementFSM(
    'oracle-availability-runtime',
    gitManager,
    semgrep,
    testHarness,
    buildSyntaxOracle,
    coder,
    reviewer,
    contextBuilder,
    telemetry,
    {
      maxIterations: 1,
      maxTechnicalAttempts: 1
    }
  );

  return {
    fsm,
    telemetry,
    buildSyntaxOracle,
    semgrep,
    testHarness,
    coder
  };
}

async function runMode(
  mode: 'BASELINE' | 'MULTI_AGENT',
  oracleSet: OracleSet = {}
) {
  const runtime = createRuntime(oracleSet);
  const state = mode === 'BASELINE'
    ? await runtime.fsm.runBaseline(params)
    : await runtime.fsm.runLoop(params);
  return { ...runtime, state };
}

describe('Oracle availability runtime', () => {
  it('uses the frozen NOT_AVAILABLE status for real unavailable Oracle inputs', async () => {
    const build = await new BuildSyntaxOracle(process.cwd())
      .evaluate({ required: true });
    const functionalTest = await new TestHarness()
      .evaluate({ required: true });
    const semgrep = await new SemgrepEngine(
      process.cwd(),
      {
        command: 'not-invoked-without-scan-targets',
        timeoutMs: 1_000,
        envAllowList: []
      },
      DEFAULT_SEMGREP_PROFILE
    ).evaluate({
      targetFiles: [],
      patchDiff: '',
      category: 'REPAIR',
      required: true
    });

    expect(build).toMatchObject({
      status: 'NOT_AVAILABLE',
      evidence: { exitCode: null, timedOut: false }
    });
    expect(functionalTest).toMatchObject({
      status: 'NOT_AVAILABLE',
      evidence: {
        report: {
          oracleStatus: 'NOT_AVAILABLE',
          exitCode: null,
          suitePassed: false,
          failedTests: 0,
          totalTests: 0
        }
      }
    });
    expect(semgrep).toMatchObject({
      status: 'NOT_AVAILABLE',
      evidence: { findings: [], scannedFiles: [] }
    });
  });

  it('blocks V5 materialization for Build PASS without observed coverage evidence', async () => {
    const { fsm, state } = await runMode('BASELINE');

    expect(state.iterations[0]?.verification.oracleResults).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          oracle: 'BUILD_SYNTAX',
          status: 'PASS',
          evidence: expect.objectContaining({ exitCode: 0 })
        })
      ])
    );
    expect(fsm.getV5RuntimeRecords().semanticIterations[0]?.oracleObservations[1])
      .toMatchObject({
        status: 'PASS',
        buildEvidence: { version: 1, coverage: { status: 'NOT_AVAILABLE' } }
      });
    expect(fsm.getV5RuntimeRecords().materializationBlockers).not.toContain(
      'BUILD_SYNTAX PASS did not report the coverage evidence required by StoredRunV5.'
    );
  });

  it('distinguishes an unavailable Oracle from an available tool that fails to launch', async () => {
    const missingCommand = 'phase-six-oracle-command-not-installed';
    const build = await new BuildSyntaxOracle(process.cwd()).evaluate({
      required: true,
      config: {
        command: missingCommand,
        args: [],
        cwd: process.cwd(),
        timeoutMs: 1_000,
        envAllowList: []
      }
    });
    const functionalTestConfig: FunctionalTestOracleConfig = {
      command: missingCommand,
      args: [],
      cwd: process.cwd(),
      timeoutMs: 1_000,
      oracleFiles: ['tests/OracleAvailabilityRuntime.test.ts'],
      envAllowList: [],
      expectedExitPolicy: {
        passExitCodes: [0],
        failExitCodes: [1],
        executionErrorExitCodes: []
      },
      allowImplicitDiscovery: false
    };
    const functionalTest = await new TestHarness().evaluate({
      required: true,
      config: functionalTestConfig
    });
    const semgrep = await new SemgrepEngine(
      process.cwd(),
      {
        command: missingCommand,
        timeoutMs: 1_000,
        envAllowList: []
      },
      { id: 'phase-six-test-profile', configs: [] }
    ).evaluate({
      targetFiles: ['src/verification/SemgrepEngine.ts'],
      patchDiff: '',
      category: 'REPAIR',
      required: true
    });

    expect(build.status).toBe('EXECUTION_ERROR');
    expect(build.evidence.executionError).toBeTruthy();
    expect(functionalTest.status).toBe('EXECUTION_ERROR');
    expect(functionalTest.evidence.report.oracleFailed).toBe(true);
    expect(semgrep.status).toBe('EXECUTION_ERROR');
    expect(semgrep.evidence.executionError).toBeTruthy();
  });

  it('preserves an observed zero duration and distinguishes it from no recorded duration', () => {
    const telemetry = new TelemetryTracker();
    expect(telemetry.getSnapshot()).toMatchObject({
      oracleDurationMs: null,
      oracleDurationAvailable: false,
      tokenUsageAvailable: false,
      promptTokens: null,
      completionTokens: null
    });

    telemetry.recordOracleDuration(0);
    expect(telemetry.getSnapshot()).toMatchObject({
      oracleDurationMs: 0,
      oracleDurationAvailable: true
    });
  });

  it.each(['BASELINE', 'MULTI_AGENT'] as const)(
    '%s keeps unavailable Build distinct from observed Semgrep/Test results',
    async (mode) => {
      const { state, telemetry, semgrep, testHarness } = await runMode(mode, {
        build: buildResult('NOT_AVAILABLE', 11),
        semgrep: semgrepResult('PASS', 13),
        functionalTest: functionalTestResult('PASS', 17)
      });

      expect(state.failure).toBeUndefined();
      const results = state.iterations[0]?.verification.oracleResults;
      expect(results?.map(({ oracle, status }) => [oracle, status])).toEqual([
        ['APPLICABILITY', 'PASS'],
        ['BUILD_SYNTAX', 'NOT_AVAILABLE'],
        ['SEMGREP', 'PASS'],
        ['FUNCTIONAL_TEST', 'PASS']
      ]);
      expect(semgrep.evaluate).toHaveBeenCalledTimes(1);
      expect(testHarness.evaluate).toHaveBeenCalledTimes(1);
      expect(state.cumulativeTelemetry).toMatchObject({
        oracleDurationMs: 2 + 11 + 13 + 17,
        oracleDurationAvailable: true
      });
      expect(telemetry.getSnapshot()).toEqual(state.cumulativeTelemetry);
    }
  );

  it('retains observed FAIL and zero-finding PASS as different result states', async () => {
    const { state } = await runMode('BASELINE', {
      semgrep: semgrepResult('FAIL', 0)
    });

    const semgrep = state.iterations[0]?.verification.oracleResults
      .find((result) => result.oracle === 'SEMGREP');
    expect(semgrep).toMatchObject({
      status: 'FAIL',
      durationMs: 0,
      evidence: {
        findings: [expect.objectContaining({ ruleId: 'test.rule' })]
      }
    });
    expect(state.cumulativeTelemetry).toMatchObject({
      oracleDurationMs: 2 + 3 + 0 + 7,
      oracleDurationAvailable: true
    });
  });

  it('keeps an observed Functional Test FAIL separate from an unavailable test report', async () => {
    const { state } = await runMode('BASELINE', {
      functionalTest: functionalTestResult('FAIL', 29)
    });

    const result = state.iterations[0]?.verification.oracleResults
      .find((oracleResult) => oracleResult.oracle === 'FUNCTIONAL_TEST');
    expect(result).toMatchObject({
      status: 'FAIL',
      durationMs: 29,
      evidence: {
        report: {
          oracleStatus: 'FAIL',
          failedTests: 1,
          totalTests: 1,
          suitePassed: false
        }
      }
    });
  });

  it('keeps an unavailable Functional Test distinct from its zero-valued required report fields', async () => {
    const { state } = await runMode('BASELINE', {
      functionalTest: functionalTestResult('NOT_AVAILABLE', 31)
    });

    const result = state.iterations[0]?.verification.oracleResults
      .find((oracleResult) => oracleResult.oracle === 'FUNCTIONAL_TEST');
    expect(result).toMatchObject({
      status: 'NOT_AVAILABLE',
      durationMs: 31,
      evidence: {
        report: {
          oracleStatus: 'NOT_AVAILABLE',
          exitCode: null,
          failedTests: 0,
          totalTests: 0,
          passRate: 0,
          suitePassed: false
        }
      }
    });
  });

  it('marks downstream oracles BLOCKED after a Build execution error without recording synthetic zeros', async () => {
    const { state, semgrep, testHarness } = await runMode('BASELINE', {
      build: buildResult('EXECUTION_ERROR', 19)
    });

    expect(semgrep.evaluate).not.toHaveBeenCalled();
    expect(testHarness.evaluate).not.toHaveBeenCalled();
    expect(state.iterations[0]?.verification.oracleResults).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          oracle: 'BUILD_SYNTAX',
          status: 'EXECUTION_ERROR',
          durationMs: 19
        }),
        expect.objectContaining({
          oracle: 'SEMGREP',
          status: 'BLOCKED',
          durationMs: 0,
          blockedBy: 'BUILD_SYNTAX'
        }),
        expect.objectContaining({
          oracle: 'FUNCTIONAL_TEST',
          status: 'BLOCKED',
          durationMs: 0,
          blockedBy: 'BUILD_SYNTAX'
        })
      ])
    );
    expect(state.cumulativeTelemetry).toMatchObject({
      oracleDurationMs: 2 + 19,
      oracleDurationAvailable: true
    });
  });

  it('marks downstream oracles BLOCKED after Build FAIL and does not invoke them', async () => {
    const { state, fsm, semgrep, testHarness } = await runMode('BASELINE', {
      build: buildResult('FAIL', 19)
    });

    expect(semgrep.evaluate).not.toHaveBeenCalled();
    expect(testHarness.evaluate).not.toHaveBeenCalled();
    expect(state.iterations[0]?.verification.oracleResults).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          oracle: 'BUILD_SYNTAX',
          status: 'FAIL',
          durationMs: 19
        }),
        expect.objectContaining({
          oracle: 'SEMGREP',
          status: 'BLOCKED',
          durationMs: 0,
          blockedBy: 'BUILD_SYNTAX'
        }),
        expect.objectContaining({
          oracle: 'FUNCTIONAL_TEST',
          status: 'BLOCKED',
          durationMs: 0,
          blockedBy: 'BUILD_SYNTAX'
        })
      ])
    );
    expect(fsm.getV5RuntimeRecords().materializationBlockers).not.toContain(
      'BUILD_SYNTAX PASS did not report the coverage evidence required by StoredRunV5.'
    );
  });

  it('marks functional tests not executed after a Semgrep execution error', async () => {
    const { state, testHarness } = await runMode('BASELINE', {
      semgrep: semgrepResult('EXECUTION_ERROR', 23)
    });

    expect(testHarness.evaluate).not.toHaveBeenCalled();
    expect(state.iterations[0]?.verification.oracleResults).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          oracle: 'SEMGREP',
          status: 'EXECUTION_ERROR',
          durationMs: 23
        }),
        expect.objectContaining({
          oracle: 'FUNCTIONAL_TEST',
          status: 'BLOCKED',
          durationMs: 0,
          blockedBy: 'SEMGREP'
        })
      ])
    );
    expect(state.cumulativeTelemetry).toMatchObject({
      oracleDurationMs: 2 + 3 + 23,
      oracleDurationAvailable: true
    });
  });

  it('does not create Oracle observations or zero token usage after a model failure', async () => {
    const { state } = await runMode('MULTI_AGENT', {
      coderFailure: new Error('model unavailable')
    });

    expect(
      state.iterations.flatMap((iteration) =>
        iteration.verification.oracleResults
      )
    ).toHaveLength(0);
    expect(state.cumulativeTelemetry).toMatchObject({
      oracleDurationMs: null,
      oracleDurationAvailable: false,
      tokenUsageAvailable: false,
      promptTokens: null,
      completionTokens: null,
      agentUsage: {
        CODER: {
          tokenUsageAvailable: false,
          promptTokens: null,
          completionTokens: null
        },
        REVIEWER: {
          tokenUsageAvailable: false,
          promptTokens: null,
          completionTokens: null
        }
      }
    });
  });

  it('keeps availability and observations in parity across Baseline and Multi-Agent', async () => {
    const oracleSet = {
      build: buildResult('PASS', 0),
      semgrep: semgrepResult('PASS', 5),
      functionalTest: functionalTestResult('PASS', 7)
    };
    const baseline = await runMode('BASELINE', oracleSet);
    const multiAgent = await runMode('MULTI_AGENT', oracleSet);

    const summarize = (state: typeof baseline.state) =>
      state.iterations[0]?.verification.oracleResults.map(
        ({ oracle, status, durationMs }) => ({ oracle, status, durationMs })
      );

    expect(summarize(baseline.state)).toEqual(summarize(multiAgent.state));
    expect(baseline.state.cumulativeTelemetry.oracleDurationMs)
      .toBe(multiAgent.state.cumulativeTelemetry.oracleDurationMs);
    expect(baseline.state.cumulativeTelemetry.oracleDurationAvailable)
      .toBe(multiAgent.state.cumulativeTelemetry.oracleDurationAvailable);
  });
});
