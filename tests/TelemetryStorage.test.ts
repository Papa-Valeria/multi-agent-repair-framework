import { afterEach, describe, expect, it } from '@jest/globals';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { DEFAULT_PROMPT_PROFILE } from '../src/inference/PromptProfile.js';
import type {
  ExperimentModelConfig,
  ExperimentProfileV3
} from '../src/types/analytics.js';
import type { WorkbenchSessionState } from '../src/types/domain.js';
import { createFixtureIdentity } from '../src/experiments/FixtureIdentity.js';
import { TelemetryStorage } from '../src/telemetry/TelemetryStorage.js';
import { PATCH_HASH_V1 } from '../src/types/experimentV5.js';
import { DEFAULT_ORACLE_PROFILE } from '../src/verification/OracleDecision.js';
import { DEFAULT_SEMGREP_PROFILE } from '../src/verification/SemgrepProfile.js';

const temporaryDirectories: string[] = [];
const ISSUE_SPEC = 'repair issue';
const TARGET_FILE = 'service.py';
const TEST_FILE = 'tests/test_service.py';
const TARGET_SOURCE = 'def authenticate(token): return False\n';
const TEST_SOURCE = 'def test_authentication():\n    assert True\n';
const targetSources = { [TARGET_FILE]: TARGET_SOURCE };
const testSources = { [TEST_FILE]: TEST_SOURCE };

async function createStorage(): Promise<TelemetryStorage> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), 'telemetry-storage-test-'));
  temporaryDirectories.push(directory);
  return new TelemetryStorage(directory);
}

function createSession(taskId: string, status: 'FAILED' | 'CONVERGED', iterationsCount: number): WorkbenchSessionState {
  const iterations = Array.from({ length: iterationsCount }, (_, index) => {
    const verified = status === 'CONVERGED' && index === iterationsCount - 1;
    const patchDiff = '--- a/service.py\n+++ b/service.py\n@@ -1 +1 @@\n-old\n+new';
    const testReport = {
      oracleStatus: verified ? 'PASS' as const : 'FAIL' as const,
      command: 'pytest',
      args: [TEST_FILE],
      cwd: '.',
      timeoutMs: 30_000,
      envAllowList: [],
      oracleFilesExecuted: [TEST_FILE],
      implicitDiscoveryUsed: false,
      expectedExitPolicy: {
        passExitCodes: [0],
        failExitCodes: [1],
        executionErrorExitCodes: []
      },
      exitCode: verified ? 0 : 1,
      suitePassed: verified,
      timedOut: false,
      oracleFailed: false,
      totalTests: 4,
      passedTests: verified ? 4 : 3,
      failedTests: verified ? 0 : 1,
      skippedTests: 0,
      xfailedTests: 0,
      xpassedTests: 0,
      errorTests: 0,
      passRate: verified ? 1 : 0.75,
      durationMs: 50,
      failureDetails: [],
      stdout: verified ? '4 passed in 0.1s' : '3 passed, 1 failed in 0.1s',
      stderr: '',
      rawStdout: verified ? '4 passed in 0.1s' : '3 passed, 1 failed in 0.1s',
      rawStderr: '',
      stdoutTruncated: false,
      stderrTruncated: false,
      executionDurationMs: 50
    };
    return {
      iteration: index + 1,
      patchDiff,
      patchHash: PATCH_HASH_V1(patchDiff),
      isApplicable: true,
      verification: {
        verified,
        oracleResults: [
          {
            oracle: 'APPLICABILITY' as const,
            status: 'PASS' as const,
            required: true,
            durationMs: 0,
            summary: 'Patch applicable.',
            evidence: {
              applyMode: 'GIT' as const,
              patchHash: PATCH_HASH_V1(patchDiff)
            }
          },
          {
            oracle: 'BUILD_SYNTAX' as const,
            status: 'PASS' as const,
            required: true,
            durationMs: 10,
            summary: 'Build passed.',
            evidence: {
              command: 'python',
              args: ['-B', '-m', 'py_compile', TARGET_FILE],
              cwd: '.',
              timeoutMs: 30_000,
              envAllowList: ['PATH'],
              exitCode: 0,
              timedOut: false,
              stdout: '',
              stderr: '',
              stdoutTruncated: false,
              stderrTruncated: false
            }
          },
          {
            oracle: 'SEMGREP' as const,
            status: 'PASS' as const,
            required: true,
            durationMs: 10,
            summary: 'No findings.',
            evidence: {
              findings: [],
              scannedFiles: [TARGET_FILE]
            }
          },
          {
            oracle: 'FUNCTIONAL_TEST' as const,
            status: verified ? 'PASS' as const : 'FAIL' as const,
            required: true,
            durationMs: 50,
            summary: verified ? 'Tests passed.' : 'One test failed.',
            evidence: { report: testReport }
          }
        ],
        sastFindings: [],
        semgrepDurationMs: 10,
        testReport
      },
      technicalAttempts: 1,
      telemetry: {
        promptTokens: 100 * (index + 1),
        completionTokens: 40 * (index + 1),
        tokenUsageAvailable: true,
        inferenceDurationMs: 250 * (index + 1),
        oracleDurationMs: 70 * (index + 1),
        oracleDurationAvailable: true,
        orchestrationOverheadMs: 10 * (index + 1),
        totalDurationMs: 500 * (index + 1),
        agentUsage: {
          CODER: {
            promptTokens: 100 * (index + 1),
            completionTokens: 40 * (index + 1),
            tokenUsageAvailable: true,
            inferenceDurationMs: 250 * (index + 1)
          },
          REVIEWER: {
            promptTokens: 0,
            completionTokens: 0,
            tokenUsageAvailable: true,
            inferenceDurationMs: 0
          }
        }
      },
      agentUsage: {
        CODER: {
          promptTokens: 100,
          completionTokens: 40,
          tokenUsageAvailable: true,
          inferenceDurationMs: 250
        },
        REVIEWER: {
          promptTokens: 0,
          completionTokens: 0,
          tokenUsageAvailable: true,
          inferenceDurationMs: 0
        }
      },
      patchChanges: { addedLines: 1, deletedLines: 1 },
      applyMode: 'GIT' as const
    };
  });

  return {
    taskId,
    issueSpec: ISSUE_SPEC,
    category: 'REPAIR',
    status: status === 'FAILED' ? 'UNRESOLVED' : 'CONVERGED',
    autonomousStatus: status === 'FAILED' ? 'UNRESOLVED' : 'CONVERGED',
    finalizationStatus: 'NOT_FINALIZED',
    candidateVerified: status === 'CONVERGED',
    autonomousRunSucceeded: status === 'CONVERGED',
    targetFiles: ['service.py'],
    testFiles: [TEST_FILE],
    currentIteration: iterationsCount,
    maxIterations: 3,
    iterations,
    finalPatch: iterations.at(-1)?.patchDiff,
    cumulativeTelemetry: {
      promptTokens: 100 * iterationsCount,
      completionTokens: 40 * iterationsCount,
      tokenUsageAvailable: true,
      inferenceDurationMs: 250 * iterationsCount,
      oracleDurationMs: 70 * iterationsCount,
      oracleDurationAvailable: true,
      orchestrationOverheadMs: 10 * iterationsCount,
      totalDurationMs: 500 * iterationsCount,
      agentUsage: {
        CODER: {
          promptTokens: 100 * iterationsCount,
          completionTokens: 40 * iterationsCount,
          tokenUsageAvailable: true,
          inferenceDurationMs: 250 * iterationsCount
        },
        REVIEWER: {
          promptTokens: 0,
          completionTokens: 0,
          tokenUsageAvailable: true,
          inferenceDurationMs: 0
        }
      }
    },
    isHumanAugmented: false
  };
}

const modelConfig: ExperimentModelConfig = {
  baseUrl: 'http://127.0.0.1:11434/v1',
  modelName: 'qwen2.5-coder:7b',
  seed: 42,
  temperature: 0,
  topP: 1,
  inferenceTimeoutMs: 120_000
};

function createExperimentProfile(
  taskId: string,
  profileModelConfig: ExperimentModelConfig
): ExperimentProfileV3 {
  return {
    oracleProfileId: DEFAULT_ORACLE_PROFILE.id,
    promptProfileId: DEFAULT_PROMPT_PROFILE.id,
    semgrepProfileId: DEFAULT_SEMGREP_PROFILE.id,
    buildOracleConfig: {
      command: 'python',
      args: ['-B', '-m', 'py_compile', TARGET_FILE],
      cwd: '.',
      timeoutMs: 30_000,
      envAllowList: ['PATH']
    },
    functionalTestOracleConfig: {
      command: 'pytest',
      args: [TEST_FILE],
      cwd: '.',
      timeoutMs: 30_000,
      oracleFiles: [TEST_FILE],
      envAllowList: ['PATH'],
      expectedExitPolicy: {
        passExitCodes: [0],
        failExitCodes: [1],
        executionErrorExitCodes: [2, 3, 4, 5]
      },
      allowImplicitDiscovery: false
    },
    semgrepConfig: {
      command: 'semgrep',
      timeoutMs: 60_000,
      envAllowList: ['PATH']
    },
    modelConfig: profileModelConfig,
    limits: {
      maxIterations: 3,
      maxTechnicalAttempts: 2
    },
    fixture: {
      id: createFixtureIdentity({
        category: 'REPAIR',
        issueSpec: ISSUE_SPEC,
        targetSources,
        testSources
      }),
      taskId,
      category: 'REPAIR',
      targetFiles: [TARGET_FILE],
      testFiles: [TEST_FILE],
      issueSpec: ISSUE_SPEC
    }
  };
}

function saveTestRun(
  storage: TelemetryStorage,
  session: WorkbenchSessionState,
  mode: 'BASELINE' | 'MULTI_AGENT',
  runModelConfig: ExperimentModelConfig
): Promise<string> {
  return storage.saveLegacyRun(
    session,
    mode,
    runModelConfig,
    'REPAIR',
    createExperimentProfile(session.taskId, runModelConfig),
    targetSources,
    testSources
  );
}

afterEach(async () => {
  await Promise.all(temporaryDirectories.splice(0).map((directory) => fs.rm(directory, { recursive: true, force: true })));
});

describe('TelemetryStorage', () => {
  it('persists runs and derives paired metrics from stored JSON artifacts', async () => {
    const storage = await createStorage();
    const baselineRunId = await saveTestRun(
      storage,
      createSession('BENCH-01', 'FAILED', 1),
      'BASELINE',
      modelConfig
    );
    const multiRunId = await saveTestRun(
      storage,
      createSession('BENCH-01', 'CONVERGED', 2),
      'MULTI_AGENT',
      modelConfig
    );

    const baseline = await storage.getRun(baselineRunId);
    const history = await storage.listRuns({ mode: 'MULTI_AGENT', category: 'REPAIR' });
    const baselineHistory = await storage.listRuns({ mode: 'BASELINE', category: 'REPAIR' });
    const aggregate = await storage.getAggregatedMetrics();
    const comparison = await storage.compareTask('BENCH-01');

    expect(baseline?.schemaVersion).toBe(4);
    if (baseline?.schemaVersion !== 4) {
      throw new Error('Expected the legacy writer to persist schema V4.');
    }
    expect(baseline.targetSources[TARGET_FILE]).toContain('return False');
    expect(history).toHaveLength(1);
    expect(history[0]?.metrics.testPassRatePct).toBe(100);
    expect(baselineHistory[0]?.metrics.testPassRatePct).toBe(75);
    expect(history[0]?.metrics.coderPromptTokens).toBe(200);
    expect(history[0]?.metrics.reviewerPromptTokens).toBe(0);
    expect(aggregate.modes.BASELINE.successRatePct).toBe(0);
    expect(aggregate.modes.MULTI_AGENT.successRatePct).toBe(100);
    expect(aggregate.autonomousRecoveryRatePct).toBe(100);
    expect(aggregate.pairedTasks[0]?.recoveredAfterRefinement).toBe(true);
    expect(comparison.multiAgent?.metadata.runId).toBe(multiRunId);
    expect(comparison.multiAgent?.metadata.totalDurationMs).toBe(1_000);
    expect(comparison.multiAgent?.metadata.inferenceDurationMs).toBe(500);
    expect(comparison.multiAgent?.metadata.oracleDurationMs).toBe(140);
    expect(comparison.multiAgent?.metadata.orchestrationOverheadMs).toBe(20);
    expect(comparison.multiAgent?.metadata.orchestrationOverheadBasis).toBe('NODE_PROCESS_CPU');
  });

  it('updates the stored artifact after an HITL approval', async () => {
    const storage = await createStorage();
    const session = createSession('BENCH-02', 'CONVERGED', 1);
    const runId = await saveTestRun(storage, session, 'MULTI_AGENT', modelConfig);

    await storage.updateRun(runId, {
      ...session,
      status: 'CONVERGED',
      finalizationStatus: 'APPROVED',
      approvalCommitHash: 'commit-123',
      isHumanAugmented: true
    });

    const stored = await storage.getRun(runId);
    expect(stored?.schemaVersion).toBe(4);
    if (stored?.schemaVersion !== 4) {
      throw new Error('Expected the legacy artifact to remain schema V4.');
    }
    expect(stored?.session.approvalCommitHash).toBe('commit-123');
    expect(stored?.metadata.status).toBe('CONVERGED');
    expect(stored?.metadata.finalizationStatus).toBe('APPROVED');
    expect(stored?.metadata.isHumanAugmented).toBe(true);
  });

  it('does not pair runs with different endpoint or sampling configuration', async () => {
    const storage = await createStorage();
    await saveTestRun(
      storage,
      createSession('BENCH-PAIR', 'FAILED', 1),
      'BASELINE',
      modelConfig
    );
    await saveTestRun(
      storage,
      createSession('BENCH-PAIR', 'CONVERGED', 2),
      'MULTI_AGENT',
      { ...modelConfig, baseUrl: 'http://127.0.0.1:8000/v1', seed: 99 }
    );

    const comparison = await storage.compareTask('BENCH-PAIR');
    const aggregate = await storage.getAggregatedMetrics();

    expect(comparison.baseline).toBeNull();
    expect(comparison.multiAgent).toBeNull();
    expect(aggregate.pairedTasks.some((pair) => pair.taskId === 'BENCH-PAIR')).toBe(false);
  });

  it('reconstructs legacy duration fields from iteration telemetry when loading an artifact', async () => {
    const storage = await createStorage();
    const runId = await saveTestRun(
      storage,
      createSession('BENCH-03', 'CONVERGED', 1),
      'MULTI_AGENT',
      modelConfig
    );
    const directory = temporaryDirectories.at(-1)!;
    const filename = (await fs.readdir(directory)).find((name) => name.endsWith('.json'))!;
    const artifact = JSON.parse(await fs.readFile(path.join(directory, filename), 'utf8')) as {
      metadata: Record<string, unknown>;
      session: { cumulativeTelemetry: Record<string, unknown> };
    };
    delete artifact.session.cumulativeTelemetry.oracleDurationMs;
    await fs.writeFile(path.join(directory, filename), JSON.stringify(artifact), 'utf8');

    const replay = await storage.getRun(runId);

    expect(replay?.schemaVersion).toBe(4);
    if (replay?.schemaVersion !== 4) {
      throw new Error('Expected the legacy artifact to remain schema V4.');
    }
    expect(replay.metadata.totalDurationMs).toBe(500);
    expect(replay.metadata.inferenceDurationMs).toBe(250);
    expect(replay.metadata.oracleDurationMs).toBe(70);
    expect(replay?.session.cumulativeTelemetry.agentUsage.CODER.promptTokens).toBe(100);
  });

  it('downgrades a legacy CONVERGED run when its raw pytest report contains skipped tests', async () => {
    const storage = await createStorage();
    const session = createSession('BENCH-04', 'CONVERGED', 1);
    const runId = await saveTestRun(storage, session, 'MULTI_AGENT', modelConfig);
    const directory = temporaryDirectories.at(-1)!;
    const filename = (await fs.readdir(directory)).find((name) => name.endsWith('.json'))!;
    const artifact = JSON.parse(await fs.readFile(path.join(directory, filename), 'utf8')) as {
      schemaVersion: number;
      session: {
        iterations: Array<{
          verification: {
            verified: boolean;
            testReport: Record<string, unknown>;
          };
        }>;
      };
    };
    artifact.schemaVersion = 1;
    const report = artifact.session.iterations[0]!.verification.testReport;
    artifact.session.iterations[0]!.verification.verified = true;
    report.stdout = '3 passed, 1 skipped in 0.12s';
    delete report.exitCode;
    delete report.skippedTests;
    delete report.xfailedTests;
    delete report.errorTests;
    delete report.passRate;
    await fs.writeFile(path.join(directory, filename), JSON.stringify(artifact), 'utf8');

    const replay = await storage.getRun(runId);
    const history = await storage.listRuns();

    expect(replay?.session.status).toBe('FAILED');
    expect(replay?.session.iterations[0]?.verification.verified).toBe(false);
    expect(replay?.session.iterations[0]?.verification.testReport.skippedTests).toBe(1);
    expect(replay?.session.iterations[0]?.verification.testReport.suitePassed).toBe(false);
    expect(history[0]?.metadata.resolutionVerified).toBe(false);
  });
});
