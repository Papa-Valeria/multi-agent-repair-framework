import { afterAll, afterEach, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { ProcessRunner } from '../src/verification/ProcessRunner.js';
import { SemgrepEngine } from '../src/verification/SemgrepEngine.js';
import { DEFAULT_SEMGREP_PROFILE } from '../src/verification/SemgrepProfile.js';
import { TestHarness } from '../src/verification/TestHarness.js';
import { createSourceFixture } from './helpers/SourceFixture.js';
import { createPlannedExecution, fastify, repairPatch, reviewerResponse } from './helpers/PlannedV5Execution.js';

describe('Oracle failures are fail-closed', () => {
  let fixture: Awaited<ReturnType<typeof createSourceFixture>>;
  beforeAll(async () => {
    await fastify.ready();
    fixture = await createSourceFixture('oracle-failure-', {
      'src/example.ts': 'old\n',
      'service.py': 'old\n',
      'tests/test_sample.py': 'def test_case():\n    assert True\n'
    });
  });
  afterEach(() => { jest.restoreAllMocks(); });
  afterAll(async () => {
    await fixture.cleanup();
    await fastify.close();
  });

  const evaluateSemgrep = (targetFiles: readonly string[], patchDiff: string) =>
    new SemgrepEngine(fixture.repositoryRoot, {
      command: 'semgrep', timeoutMs: 30000, envAllowList: []
    }, DEFAULT_SEMGREP_PROFILE).evaluate({
      targetFiles, patchDiff, category: 'REPAIR', required: true
    });

  const executeFunctionalOracle = async (command = 'pytest') => {
    const result = await new TestHarness().evaluate({
      required: true,
      config: {
        command, args: [], cwd: fixture.repositoryRoot, timeoutMs: 30000,
        envAllowList: [], oracleFiles: ['tests/test_sample.py'], allowImplicitDiscovery: false,
        expectedExitPolicy: {
          passExitCodes: [0], failExitCodes: [1], executionErrorExitCodes: [2, 3, 4, 5]
        }
      }
    });
    return result.evidence.report;
  };

  it('rejects empty Semgrep output even when the process exits successfully', async () => {
    jest.spyOn(ProcessRunner, 'execute').mockResolvedValue({
      exitCode: 0,
      stdout: '',
      stderr: '',
      stdoutTruncated: false,
      stderrTruncated: false,
      timedOut: false,
      durationMs: 1
    });

    const result = await evaluateSemgrep(['src/example.ts'], 'diff');
    expect(result.status).toBe('EXECUTION_ERROR');
    expect(result.summary).toContain('non ha prodotto un report JSON');
  });

  it('rejects a Semgrep report when the scanner exits abnormally', async () => {
    jest.spyOn(ProcessRunner, 'execute').mockResolvedValue({
      exitCode: 2,
      stdout: '{"results":[]}',
      stderr: 'scanner error',
      stdoutTruncated: false,
      stderrTruncated: false,
      timedOut: false,
      durationMs: 1
    });

    const result = await evaluateSemgrep(['src/example.ts'], 'diff');
    expect(result.status).toBe('EXECUTION_ERROR');
    expect(result.summary).toContain('terminato con codice 2');
  });

  it('uses an available security rule-set instead of the removed p/cwe preset', async () => {
    const executeSpy = jest.spyOn(ProcessRunner, 'execute').mockResolvedValue({
      exitCode: 0,
      stdout: '{"results":[],"errors":[]}',
      stderr: '',
      stdoutTruncated: false,
      stderrTruncated: false,
      timedOut: false,
      durationMs: 1
    });

    await evaluateSemgrep(
      ['service.py'],
      '--- a/service.py\n+++ b/service.py\n@@ -1 +1 @@\n-old\n+new'
    );

    const args = executeSpy.mock.calls[0]?.[1] ?? [];
    expect(args).toContain('--config=p/security-audit');
    expect(args).not.toContain('--config=p/cwe');
  });

  it('reports a runner timeout as a blocking execution failure for refinement', async () => {
    jest.spyOn(ProcessRunner, 'execute').mockResolvedValue({
      exitCode: null,
      stdout: '',
      stderr: '',
      stdoutTruncated: false,
      stderrTruncated: false,
      timedOut: true,
      durationMs: 30000
    });

    const report = await executeFunctionalOracle();

    expect(report.oracleFailed).toBe(true);
    expect(report.suitePassed).toBe(false);
    expect(report.timedOut).toBe(true);
    expect(report.oracleStatus).toBe('EXECUTION_ERROR');
    expect(report.durationMs).toBe(30000);
    expect(report.failureDetails[0]?.testName).toBe('ExecutionTimeout');
    expect(report.failureDetails[0]?.assertionMessage).toBe('Execution Timeout: execution exceeded 30000 ms threshold');
  });

  it('classifies a missing test-runner executable as an oracle failure', async () => {
    const report = await executeFunctionalOracle('__missing_test_runner__');

    expect(report.oracleFailed).toBe(true);
    expect(report.suitePassed).toBe(false);
    expect(report.oracleFailureReason).toMatch(/Impossibile avviare/);
  });

  it('rejects an empty test-runner result even when the process exits successfully', async () => {
    jest.spyOn(ProcessRunner, 'execute').mockResolvedValue({
      exitCode: 0,
      stdout: '',
      stderr: '',
      stdoutTruncated: false,
      stderrTruncated: false,
      timedOut: false,
      durationMs: 1
    });

    const report = await executeFunctionalOracle();

    expect(report.oracleFailed).toBe(true);
    expect(report.suitePassed).toBe(false);
  });

  it('keeps assertion failures distinct from runner failures', async () => {
    jest.spyOn(ProcessRunner, 'execute').mockResolvedValue({
      exitCode: 1,
      stdout: 'FAILED test_sample.py::test_case - AssertionError\n1 failed in 0.1s',
      stderr: '',
      stdoutTruncated: false,
      stderrTruncated: false,
      timedOut: false,
      durationMs: 100
    });

    const report = await executeFunctionalOracle();

    expect(report.oracleFailed).toBe(false);
    expect(report.suitePassed).toBe(false);
    expect(report.failedTests).toBe(1);
  });

  it('treats Pytest exit code 1 without a valid summary as an oracle failure', async () => {
    jest.spyOn(ProcessRunner, 'execute').mockResolvedValue({
      exitCode: 1,
      stdout: 'AssertionError: expected true, got false',
      stderr: '',
      stdoutTruncated: false,
      stderrTruncated: false,
      timedOut: false,
      durationMs: 100
    });

    const report = await executeFunctionalOracle();

    expect(report.oracleFailed).toBe(true);
    expect(report.suitePassed).toBe(false);
    expect(report.oracleFailureReason).toMatch(/riepilogo dei test valido/i);
  });

  it('parses actual passed, failed, and skipped counts from the Pytest summary', async () => {
    jest.spyOn(ProcessRunner, 'execute').mockResolvedValue({
      exitCode: 1,
      stdout: '3 passed, 1 failed in 0.12s',
      stderr: '',
      stdoutTruncated: false,
      stderrTruncated: false,
      timedOut: false,
      durationMs: 420
    });

    const report = await executeFunctionalOracle();

    expect(report.oracleFailed).toBe(false);
    expect(report.totalTests).toBe(4);
    expect(report.passedTests).toBe(3);
    expect(report.failedTests).toBe(1);
    expect(report.passRate).toBe(0.75);
    expect(report.exitCode).toBe(1);
  });

  it('rejects convergence when every Pytest test was skipped', async () => {
    jest.spyOn(ProcessRunner, 'execute').mockResolvedValue({
      exitCode: 0,
      stdout: '4 skipped in 0.12s',
      stderr: '',
      stdoutTruncated: false,
      stderrTruncated: false,
      timedOut: false,
      durationMs: 120
    });

    const report = await executeFunctionalOracle();

    expect(report.oracleFailed).toBe(false);
    expect(report.suitePassed).toBe(false);
    expect(report.totalTests).toBe(4);
    expect(report.passedTests).toBe(0);
    expect(report.skippedTests).toBe(4);
    expect(report.passRate).toBe(0);
  });

  it('blocks convergence when a passing summary contains skipped tests', async () => {
    jest.spyOn(ProcessRunner, 'execute').mockResolvedValue({
      exitCode: 0,
      stdout: '3 passed, 1 skipped in 0.12s',
      stderr: '',
      stdoutTruncated: false,
      stderrTruncated: false,
      timedOut: false,
      durationMs: 120
    });

    const report = await executeFunctionalOracle();

    expect(report.oracleFailed).toBe(false);
    expect(report.suitePassed).toBe(false);
    expect(report.totalTests).toBe(4);
    expect(report.passedTests).toBe(3);
    expect(report.skippedTests).toBe(1);
    expect(report.passRate).toBe(0.75);
  });

  it('tracks xfailed separately and never counts it as passed', async () => {
    jest.spyOn(ProcessRunner, 'execute').mockResolvedValue({
      exitCode: 0,
      stdout: '2 passed, 1 xfailed in 0.12s',
      stderr: '',
      stdoutTruncated: false,
      stderrTruncated: false,
      timedOut: false,
      durationMs: 120
    });

    const report = await executeFunctionalOracle();

    expect(report.oracleFailed).toBe(false);
    expect(report.suitePassed).toBe(false);
    expect(report.totalTests).toBe(3);
    expect(report.passedTests).toBe(2);
    expect(report.xfailedTests).toBe(1);
    expect(report.passRate).toBe(2 / 3);
  });

  it('tracks test errors separately and rejects convergence', async () => {
    jest.spyOn(ProcessRunner, 'execute').mockResolvedValue({
      exitCode: 1,
      stdout: '1 passed, 1 error in 0.12s',
      stderr: '',
      stdoutTruncated: false,
      stderrTruncated: false,
      timedOut: false,
      durationMs: 120
    });

    const report = await executeFunctionalOracle();

    expect(report.oracleFailed).toBe(false);
    expect(report.suitePassed).toBe(false);
    expect(report.totalTests).toBe(2);
    expect(report.passedTests).toBe(1);
    expect(report.errorTests).toBe(1);
    expect(report.passRate).toBe(0.5);
  });

  it('converges only when every reported test passed', async () => {
    jest.spyOn(ProcessRunner, 'execute').mockResolvedValue({
      exitCode: 0,
      stdout: '3 passed in 0.12s',
      stderr: '',
      stdoutTruncated: false,
      stderrTruncated: false,
      timedOut: false,
      durationMs: 120
    });

    const report = await executeFunctionalOracle();

    expect(report.suitePassed).toBe(true);
    expect(report.totalTests).toBe(3);
    expect(report.passedTests).toBe(3);
    expect(report.passRate).toBe(1);
  });

  it('terminates baseline and refinement with an infrastructure error when Semgrep throws', async () => {
    for (const mode of ['BASELINE', 'MULTI_AGENT'] as const) {
      const runtime = await createPlannedExecution({ mode });
      try {
        runtime.semgrep.mockRejectedValue(new Error('Semgrep unavailable'));
        await runtime.execute();
        const state = runtime.inputs[0]?.session;
        expect(state?.status).toBe('INFRASTRUCTURE_ERROR');
        expect(state?.failure).toMatchObject({
          phase: 'EVALUATION', category: 'ORACLE_EXECUTION_FAILURE',
          message: expect.stringContaining('Semgrep unavailable'), recoverable: false
        });
        expect(runtime.semgrep).toHaveBeenCalledTimes(1);
        expect(runtime.reviewer).not.toHaveBeenCalled();
        expect(runtime.test).not.toHaveBeenCalled();
        expect(runtime.rollback).toHaveBeenCalledTimes(1);
      } finally {
        await runtime.cleanup();
      }
    }
  }, 60_000);

  it('measures a failed baseline once without invoking reviewer or refinement', async () => {
    const runtime = await createPlannedExecution({ completions: [repairPatch('null')] });
    try {
      await runtime.execute();
      const state = runtime.inputs[0]?.session;
      expect(state?.status).toBe('UNRESOLVED');
      expect(state?.iterations).toHaveLength(1);
      expect(state?.iterations[0]?.verification.testReport.failedTests).toBe(1);
      expect(runtime.coder).toHaveBeenCalledTimes(1);
      expect(runtime.semgrep).toHaveBeenCalledTimes(1);
      expect(runtime.test).toHaveBeenCalledTimes(1);
      expect(runtime.reviewer).not.toHaveBeenCalled();
      expect(runtime.rollback).toHaveBeenCalledTimes(1);
    } finally {
      await runtime.cleanup();
    }
  }, 60_000);

  it('terminates refinement with an infrastructure error when the test runner fails', async () => {
    const runtime = await createPlannedExecution({ mode: 'MULTI_AGENT' });
    try {
      runtime.test.mockRejectedValue(new Error('Pytest unavailable'));
      await runtime.execute();
      const state = runtime.inputs[0]?.session;
      expect(state?.status).toBe('INFRASTRUCTURE_ERROR');
      expect(state?.failure).toMatchObject({
        phase: 'EVALUATION', category: 'ORACLE_EXECUTION_FAILURE',
        message: expect.stringContaining('Pytest unavailable'), recoverable: false
      });
      expect(runtime.test).toHaveBeenCalledTimes(1);
      expect(runtime.reviewer).not.toHaveBeenCalled();
      expect(runtime.rollback).toHaveBeenCalledTimes(1);
    } finally {
      await runtime.cleanup();
    }
  }, 60_000);

  it('continues refinement after a functional test failure and converges on the next iteration', async () => {
    const runtime = await createPlannedExecution({
      mode: 'MULTI_AGENT', maxIterations: 2, maxTechnicalAttempts: 2,
      completions: [repairPatch('null'), reviewerResponse, repairPatch()]
    });
    try {
      await runtime.execute();
      const state = runtime.inputs[0]?.session;
      expect(state?.status).toBe('CONVERGED');
      expect(state?.iterations).toHaveLength(2);
      expect(state?.iterations[0]?.verification.testReport.failedTests).toBe(1);
      expect(state?.iterations[1]?.verification.verified).toBe(true);
      expect(runtime.reviewer).toHaveBeenCalledTimes(1);
      expect(runtime.coder).toHaveBeenCalledTimes(2);
      expect(runtime.test).toHaveBeenCalledTimes(2);
      expect(runtime.rollback).toHaveBeenCalledTimes(2);
    } finally {
      await runtime.cleanup();
    }
  }, 60_000);

  it('stops refinement on an execution timeout without sending infrastructure failure to Reviewer', async () => {
    const runtime = await createPlannedExecution({
      mode: 'MULTI_AGENT', maxIterations: 2, maxTechnicalAttempts: 2
    });
    const execute = ProcessRunner.execute;
    try {
      jest.spyOn(ProcessRunner, 'execute').mockImplementation((command, args, options) =>
        args.includes('tests/test_target.js')
          ? Promise.resolve({
            exitCode: null, timedOut: true, durationMs: 30000,
            stdout: 'partial process output', stderr: '',
            stdoutTruncated: false, stderrTruncated: false
          })
          : execute(command, args, options));
      await runtime.execute();
      const state = runtime.inputs[0]?.session;
      expect(state?.status).toBe('INFRASTRUCTURE_ERROR');
      expect(state?.iterations).toHaveLength(1);
      expect(state?.iterations[0]?.verification.testReport.timedOut).toBe(true);
      expect(state?.iterations[0]?.verification.oracleResults.find(result => result.oracle === 'FUNCTIONAL_TEST')?.status).toBe('EXECUTION_ERROR');
      expect(runtime.reviewer).not.toHaveBeenCalled();
      expect(runtime.coder).toHaveBeenCalledTimes(1);
    } finally {
      await runtime.cleanup();
    }
  }, 60_000);

  it('does not converge on a skipped-test report and sends it through refinement', async () => {
    const runtime = await createPlannedExecution({
      mode: 'MULTI_AGENT', maxIterations: 3, maxTechnicalAttempts: 3,
      completions: [repairPatch('null'), reviewerResponse, repairPatch('0'), reviewerResponse, repairPatch('"not true"')]
    });
    const execute = ProcessRunner.execute;
    try {
      jest.spyOn(ProcessRunner, 'execute').mockImplementation((command, args, options) =>
        args.includes('tests/test_target.js')
          ? Promise.resolve({
            exitCode: 0, timedOut: false, durationMs: 10,
            stdout: '2 passed, 1 skipped in 0.1s', stderr: '',
            stdoutTruncated: false, stderrTruncated: false
          })
          : execute(command, args, options));
      await runtime.execute();
      const state = runtime.inputs[0]?.session;
      expect(state?.status).toBe('UNRESOLVED');
      expect(state?.iterations).toHaveLength(3);
      expect(state?.iterations.every(iteration =>
        !iteration.verification.verified && iteration.verification.testReport.skippedTests === 1)).toBe(true);
      expect(runtime.reviewer).toHaveBeenCalledTimes(2);
      expect(runtime.coder).toHaveBeenCalledTimes(3);
    } finally {
      await runtime.cleanup();
    }
  }, 60_000);
});
