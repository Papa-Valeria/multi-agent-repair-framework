import { describe, expect, it, jest } from '@jest/globals';

import type { CoderAgent } from '../src/agents/CoderAgent.js';
import type { ReviewerAgent } from '../src/agents/ReviewerAgent.js';
import type { GitManager } from '../src/git/GitManager.js';
import { parseFileDiffs, validatePatchStructure } from '../src/git/UnifiedDiff.js';
import type { ContextBuilder, InitialContextParams } from '../src/orchestration/ContextBuilder.js';
import { RefinementFSM } from '../src/orchestration/RefinementFSM.js';
import { TelemetryTracker } from '../src/telemetry/TelemetryTracker.js';
import type {
  OracleResult,
  ReviewerFeedbackPayload,
  ReviewerReviewResult,
  TestExecutionReport
} from '../src/types/domain.js';
import { PATCH_HASH_V1 } from '../src/types/experimentV5.js';
import type { BuildSyntaxOracle } from '../src/verification/BuildSyntaxOracle.js';
import type { SemgrepEngine } from '../src/verification/SemgrepEngine.js';
import type { TestHarness } from '../src/verification/TestHarness.js';

const validPatch = [
  '--- a/src/target.py',
  '+++ b/src/target.py',
  '@@ -1 +1 @@',
  '-return False',
  '+return True'
].join('\n');

const malformedPatch = [
  '--- a/src/target.py',
  '+++ b/src/target.py',
  '@@ -1,2 +1,2 @@',
  '-return False',
  '+return True'
].join('\n');

const normalizedPatch = validPatch;
const rawCreatePatch = [
  'diff --git a/src/generated.py b/src/generated.py',
  'new file mode 100644',
  '--- /dev/null',
  '+++ b/src/generated.py',
  '@@ -0,0 +1,2 @@',
  '+return True'
].join('\n');
const normalizedCreatePatch = rawCreatePatch.replace(
  '@@ -0,0 +1,2 @@',
  '@@ -0,0 +1 @@'
);
const validCreatePatch = normalizedCreatePatch;

const params: InitialContextParams = {
  issueSpec: 'Correct target behavior.',
  targetFiles: ['src/target.py'],
  testFiles: ['tests/test_target.py'],
  category: 'REPAIR'
};

interface RuntimeOptions {
  readonly patch?: string;
  readonly normalize?: (patch: string) => Promise<string | null>;
  readonly applicability?: (
    patch: string,
    scope: { readonly targetFiles: readonly string[]; readonly testFiles: readonly string[] }
  ) => Promise<OracleResult<'APPLICABILITY'>>;
  readonly applyPatch?: (patch: string) => Promise<'GIT' | 'FUZZY'>;
  readonly verified?: boolean;
  readonly maxIterations?: number;
  readonly maxTechnicalAttempts?: number;
  readonly reviewerResult?: ReviewerReviewResult;
}

const applicabilityResult = (
  patch: string,
  status: 'PASS' | 'FAIL'
): OracleResult<'APPLICABILITY'> => ({
  oracle: 'APPLICABILITY',
  status,
  required: true,
  durationMs: 1,
  summary: status === 'PASS' ? 'Patch applicabile.' : 'Patch non applicabile.',
  evidence: {
    applyMode: status === 'PASS' ? 'GIT' : 'NOT_APPLICABLE',
    patchHash: PATCH_HASH_V1(patch)
  }
});

const createDependencies = (options?: RuntimeOptions) => {
  const coder = {
    generatePatch: jest.fn(async () => options?.patch ?? validPatch)
  } as unknown as CoderAgent;

  const rollback = jest.fn(async () => ({
    status: 'SUCCESS' as const,
    initialHead: 'initial-head',
    finalHead: 'initial-head',
    repositoryClean: true,
    workingTreeStatus: ''
  }));

  const gitManager = {
    getHead: jest.fn(async () => 'initial-head'),
    assertWorkingTreeClean: jest.fn(async () => undefined),
    computePatchHash: jest.fn((patch: string) => PATCH_HASH_V1(patch)),
    evaluateApplicabilityWithStructure: jest.fn(async (
      patch: string,
      scope: { readonly targetFiles: readonly string[]; readonly testFiles: readonly string[] }
    ) => {
      const structure = validatePatchStructure(patch);
      const changedFiles = parseFileDiffs(patch).map((file) => file.file.replaceAll('\\', '/'));
      const allowedFiles = new Set(scope.targetFiles.map((file) => file.replaceAll('\\', '/')));
      const inScope = changedFiles.length > 0 &&
        changedFiles.every((file) =>
          allowedFiles.has(file) && !scope.testFiles.includes(file)
        );
      const result = !structure.valid || !inScope
        ? applicabilityResult(patch, 'FAIL')
        : await (options?.applicability?.(patch, scope) ??
          Promise.resolve(applicabilityResult(patch, 'PASS')));
      return {
        result,
        structuralViolations: structure.violations
      };
    }),
    normalizeRejectedPatch: jest.fn(async (patch: string) =>
      options?.normalize?.(patch) ?? null
    ),
    applyPatch: jest.fn(async (patch: string) =>
      options?.applyPatch?.(patch) ?? 'GIT' as const
    ),
    rollback
  } as unknown as GitManager;

  const buildSyntaxOracle = {
    evaluate: jest.fn(async (): Promise<OracleResult<'BUILD_SYNTAX'>> => ({
      oracle: 'BUILD_SYNTAX',
      status: options?.verified ? 'PASS' : 'FAIL',
      required: true,
      durationMs: 1,
      summary: options?.verified ? 'Build valida.' : 'Controlled build failure.',
      evidence: {
        command: 'python',
        args: [],
        cwd: '.',
        timeoutMs: 5_000,
        envAllowList: [],
        exitCode: options?.verified ? 0 : 1,
        timedOut: false,
        stdout: '',
        stderr: '',
        stdoutTruncated: false,
        stderrTruncated: false
      }
    }))
  } as unknown as BuildSyntaxOracle;

  const semgrep = {
    evaluate: jest.fn(async (): Promise<OracleResult<'SEMGREP'>> => ({
      oracle: 'SEMGREP',
      status: 'PASS',
      required: true,
      durationMs: 1,
      summary: 'Nessun finding.',
      evidence: { findings: [], scannedFiles: ['src/target.py'] }
    }))
  } as unknown as SemgrepEngine;
  const testHarness = {
    evaluate: jest.fn(async (): Promise<OracleResult<'FUNCTIONAL_TEST'>> => {
      const report: TestExecutionReport = {
        oracleStatus: 'PASS',
        command: 'pytest',
        args: ['-q', 'tests/test_target.py'],
        cwd: '.',
        timeoutMs: 5_000,
        envAllowList: [],
        oracleFilesExecuted: ['tests/test_target.py'],
        implicitDiscoveryUsed: false,
        expectedExitPolicy: {
          passExitCodes: [0],
          failExitCodes: [1],
          executionErrorExitCodes: [2, 3, 4, 5]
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
        durationMs: 1,
        failureDetails: [],
        stdout: '',
        stderr: '',
        rawStdout: '',
        rawStderr: '',
        stdoutTruncated: false,
        stderrTruncated: false,
        executionDurationMs: 1
      };
      return {
        oracle: 'FUNCTIONAL_TEST',
        status: 'PASS',
        required: true,
        durationMs: 1,
        summary: 'Test superati.',
        evidence: { report }
      };
    })
  } as unknown as TestHarness;
  const reviewer = {
    review: jest.fn(async () => options?.reviewerResult)
  } as unknown as ReviewerAgent;
  const contextBuilder = {
    buildInitialPayload: jest.fn(async () => 'initial payload'),
    buildRefinementPayload: jest.fn(() => 'refinement payload'),
    buildTechnicalRetryPayload: jest.fn(() => 'technical retry payload')
  } as unknown as ContextBuilder;

  const fsm = new RefinementFSM(
    'patch-provenance-runtime',
    gitManager,
    semgrep,
    testHarness,
    buildSyntaxOracle,
    coder,
    reviewer,
    contextBuilder,
    new TelemetryTracker(),
    {
      maxIterations: options?.maxIterations ?? 1,
      maxTechnicalAttempts: options?.maxTechnicalAttempts ?? 1
    }
  );

  return { fsm, gitManager, rollback, coder, reviewer, contextBuilder };
};

const runMode = async (
  mode: 'BASELINE' | 'MULTI_AGENT',
  options?: RuntimeOptions,
  runParams: InitialContextParams = params
) => {
  const dependencies = createDependencies(options);
  const result = mode === 'BASELINE'
    ? await dependencies.fsm.runBaseline(runParams)
    : await dependencies.fsm.runLoop(runParams);
  return { ...dependencies, result };
};

describe('Patch provenance runtime wiring', () => {
  it('records the raw patch as applied only after a successful Baseline apply', async () => {
    const { fsm, gitManager } = createDependencies();

    await fsm.runBaseline(params);

    const [provenance] = fsm.getPatchProvenances();
    expect(provenance).toMatchObject({
      rawPatch: validPatch,
      rawPatchHash: PATCH_HASH_V1(validPatch),
      normalizedPatch: null,
      normalization: 'NONE',
      appliedPatch: validPatch,
      appliedPatchHash: PATCH_HASH_V1(validPatch),
      applyMode: 'GIT'
    });
    expect(gitManager.applyPatch).toHaveBeenCalledWith(
      validPatch,
      expect.any(Object),
      'GIT'
    );
  });

  it('does not report an unapplied Baseline patch as applicable provenance', async () => {
    const { fsm } = createDependencies({
      applyPatch: async () => {
        throw new Error('controlled apply failure');
      }
    });

    await fsm.runBaseline(params);

    expect(fsm.getPatchProvenances()[0]).toMatchObject({
      appliedPatch: null,
      appliedPatchHash: null,
      applyMode: 'NOT_APPLICABLE'
    });
  });

  it('marks only the autonomously verified Baseline patch as final', async () => {
    const { fsm } = createDependencies({ verified: true });

    const result = await fsm.runBaseline(params);

    expect(result.autonomousRunSucceeded).toBe(true);
    expect(fsm.getPatchProvenances()[0]?.finalAutonomousVerifiedPatchHash)
      .toBe(PATCH_HASH_V1(validPatch));
  });

  it('marks only the autonomously verified multi-agent patch as final', async () => {
    const { fsm } = createDependencies({ verified: true });

    const result = await fsm.runLoop(params);

    expect(result.autonomousRunSucceeded).toBe(true);
    expect(fsm.getPatchProvenances()[0]?.finalAutonomousVerifiedPatchHash)
      .toBe(PATCH_HASH_V1(validPatch));
  });

  it('resets candidate provenance when the same FSM starts another execution', async () => {
    const { fsm } = createDependencies();

    await fsm.runBaseline(params);
    await fsm.runBaseline(params);

    expect(fsm.getPatchProvenances()).toHaveLength(1);
    expect(fsm.getPatchProvenances()[0]?.rawPatchHash)
      .toBe(PATCH_HASH_V1(validPatch));
  });

  it('keeps raw and normalized candidates distinct and leaves applied provenance empty on apply failure', async () => {
    const evaluate = jest.fn(async (patch: string) =>
      applicabilityResult(
        patch,
        patch === malformedPatch ? 'FAIL' : 'PASS'
      )
    );
    const { fsm, gitManager } = createDependencies({
      patch: malformedPatch,
      applicability: evaluate,
      normalize: async () => normalizedPatch,
      applyPatch: async () => {
        throw new Error('controlled apply failure');
      }
    });

    await fsm.runLoop(params);

    const [provenance] = fsm.getPatchProvenances();
    expect(gitManager.evaluateApplicabilityWithStructure).toHaveBeenNthCalledWith(
      1,
      malformedPatch,
      expect.any(Object),
      true,
      expect.any(Function)
    );
    expect(gitManager.evaluateApplicabilityWithStructure).toHaveBeenNthCalledWith(
      2,
      normalizedPatch,
      expect.any(Object),
      true,
      expect.any(Function)
    );
    expect(evaluate).toHaveBeenCalledWith(normalizedPatch, expect.any(Object));
    expect(gitManager.applyPatch).toHaveBeenCalledWith(
      normalizedPatch,
      expect.any(Object),
      'GIT'
    );
    expect(provenance).toMatchObject({
      rawPatch: malformedPatch,
      rawPatchHash: PATCH_HASH_V1(malformedPatch),
      normalizedPatch,
      normalizedPatchHash: PATCH_HASH_V1(normalizedPatch),
      normalization: 'HUNK_COUNT_RECOUNT',
      structuralViolations: [],
      appliedPatch: null,
      appliedPatchHash: null,
      applyMode: 'NOT_APPLICABLE'
    });
    const runtimeRecords = fsm.getV5RuntimeRecords();
    expect(runtimeRecords.candidates).toHaveLength(1);
    expect(runtimeRecords.candidates[0]?.applicability.status).toBe('PASS');
    expect(runtimeRecords.technicalAttempts).toMatchObject([{
      outcome: 'CANDIDATE_REJECTED',
      error: { phase: 'PATCH_APPLICATION', category: 'PATCH_APPLICATION_FAILURE' }
    }]);
    expect(runtimeRecords.semanticIterations).toEqual([]);
    expect(runtimeRecords.materializationBlockers).toEqual([
      'Coder returned an extracted candidate without an observed model invocation.'
    ]);
  });

  it('uses the same gate and apply selection for an equivalent directly applicable patch', async () => {
    const baseline = await runMode('BASELINE');
    const multiAgent = await runMode('MULTI_AGENT');

    for (const { fsm, gitManager } of [baseline, multiAgent]) {
      expect(gitManager.evaluateApplicabilityWithStructure).toHaveBeenCalledTimes(1);
      expect(gitManager.evaluateApplicabilityWithStructure).toHaveBeenCalledWith(
        validPatch,
        expect.objectContaining({ targetFiles: params.targetFiles }),
        true,
        expect.any(Function)
      );
      expect(gitManager.applyPatch).toHaveBeenCalledWith(
        validPatch,
        expect.objectContaining({ targetFiles: params.targetFiles }),
        'GIT'
      );
      expect(fsm.getPatchProvenances()[0]).toMatchObject({
        rawPatch: validPatch,
        normalizedPatch: null,
        appliedPatch: validPatch,
        rawPatchHash: PATCH_HASH_V1(validPatch),
        appliedPatchHash: PATCH_HASH_V1(validPatch)
      });

    }
    for (const { coder, result } of [baseline, multiAgent]) {
      expect(coder.generatePatch).toHaveBeenCalledTimes(1);
      expect(result.currentIteration).toBe(1);
      expect(result.iterations[0]?.technicalAttempts).toBe(1);
      expect(result.iterations).toHaveLength(1);
    }
    expect(baseline.gitManager.applyPatch).toHaveBeenCalledTimes(1);
    expect(multiAgent.gitManager.applyPatch).toHaveBeenCalledTimes(1);
  });

  it('counts reviewer calls separately and blocks a second Coder call at the run budget', async () => {
    const feedback: ReviewerFeedbackPayload = {
      rootCauseSummary: 'The required build gate failed.',
      violationsPrunedCount: 0,
      targetRemediations: [{
        file: 'src/target.py',
        lineRange: { start: 1, end: 1 },
        rootCause: 'The candidate does not satisfy the build gate.',
        mandatoryCorrection: 'Update the candidate to pass the build.'
      }],
      securityPriorityStrict: true,
      flappingDetected: false
    };
    const reviewerResult: ReviewerReviewResult = {
      feedback,
      reviewerMode: 'LLM'
    };
    const options = {
      maxIterations: 2,
      maxTechnicalAttempts: 1,
      reviewerResult
    };
    const baseline = await runMode('BASELINE', options);
    const multiAgent = await runMode('MULTI_AGENT', options);

    expect(baseline.reviewer.review).not.toHaveBeenCalled();
    expect(multiAgent.reviewer.review).toHaveBeenCalledTimes(1);
    expect(multiAgent.coder.generatePatch).toHaveBeenCalledTimes(1);
    expect(multiAgent.fsm.getPatchProvenances()).toHaveLength(1);
    expect(multiAgent.result.iterations).toHaveLength(1);
    expect(multiAgent.result.iterations[0]?.technicalAttempts).toBe(1);
    expect(multiAgent.result.currentIteration).toBe(1);
    expect(multiAgent.contextBuilder.buildRefinementPayload).toHaveBeenCalledTimes(1);
  });

  it('keeps CREATE normalization, provenance, counters, and mode parity in the shared gate', async () => {
    const createParams: InitialContextParams = {
      ...params,
      targetFiles: ['src/generated.py'],
      category: 'CREATE'
    };
    const options: RuntimeOptions = {
      patch: rawCreatePatch,
      normalize: async () => normalizedCreatePatch
    };
    const baseline = await runMode('BASELINE', options, createParams);
    const multiAgent = await runMode('MULTI_AGENT', options, createParams);

    for (const { fsm, coder, result } of [baseline, multiAgent]) {
      expect(coder.generatePatch).toHaveBeenCalledTimes(1);
      expect(result.currentIteration).toBe(1);
      expect(result.iterations[0]?.technicalAttempts).toBe(1);
      expect(fsm.getPatchProvenances()[0]).toMatchObject({
        rawPatch: rawCreatePatch,
        rawPatchHash: PATCH_HASH_V1(rawCreatePatch),
        normalizedPatch: normalizedCreatePatch,
        normalizedPatchHash: PATCH_HASH_V1(normalizedCreatePatch),
        normalization: 'HUNK_COUNT_RECOUNT',
        appliedPatch: normalizedCreatePatch,
        appliedPatchHash: PATCH_HASH_V1(normalizedCreatePatch)
      });
    }
    expect(baseline.fsm.getPatchProvenances()[0])
      .toEqual(multiAgent.fsm.getPatchProvenances()[0]);
  });

  it('does not record CREATE as APPLIED when the shared apply path fails', async () => {
    const createParams: InitialContextParams = {
      ...params,
      targetFiles: ['src/generated.py'],
      category: 'CREATE'
    };
    const options: RuntimeOptions = {
      patch: validCreatePatch,
      applyPatch: async () => {
        throw new Error('controlled CREATE apply failure');
      }
    };
    const baseline = await runMode('BASELINE', options, createParams);
    const multiAgent = await runMode('MULTI_AGENT', options, createParams);

    for (const { fsm, coder } of [baseline, multiAgent]) {
      expect(coder.generatePatch).toHaveBeenCalledTimes(1);
      expect(fsm.getPatchProvenances()[0]).toMatchObject({
        rawPatch: validCreatePatch,
        rawPatchHash: PATCH_HASH_V1(validCreatePatch),
        normalizedPatch: null,
        appliedPatch: null,
        appliedPatchHash: null,
        applyMode: 'NOT_APPLICABLE'
      });
    }
  });

  it('rejects the same structural failure in Baseline and Multi-Agent', async () => {
    const baseline = await runMode('BASELINE', { patch: malformedPatch });
    const multiAgent = await runMode('MULTI_AGENT', { patch: malformedPatch });

    for (const { fsm, gitManager } of [baseline, multiAgent]) {
      const [provenance] = fsm.getPatchProvenances();
      expect(provenance?.structuralViolations.map((violation) => violation.code))
        .toEqual(['HUNK_COUNT_MISMATCH']);
      expect(provenance).toMatchObject({
        rawPatch: malformedPatch,
        normalizedPatch: null,
        appliedPatch: null,
        appliedPatchHash: null,
        applyMode: 'NOT_APPLICABLE'
      });
      expect(gitManager.applyPatch).not.toHaveBeenCalled();
      expect(gitManager.normalizeRejectedPatch).toHaveBeenCalledTimes(1);
      expect(gitManager.computePatchHash).toHaveBeenCalledWith(malformedPatch);
    }
    for (const { coder, result } of [baseline, multiAgent]) {
      expect(coder.generatePatch).toHaveBeenCalledTimes(1);
      expect(result.currentIteration).toBe(1);
      expect(result.iterations[0]?.technicalAttempts).toBe(1);
    }
    expect(baseline.gitManager.evaluateApplicabilityWithStructure).toHaveBeenCalledTimes(1);
    expect(multiAgent.gitManager.evaluateApplicabilityWithStructure).toHaveBeenCalledTimes(1);
    expect(baseline.fsm.getPatchProvenances()[0]?.structuralViolations)
      .toEqual(multiAgent.fsm.getPatchProvenances()[0]?.structuralViolations);
  });

  it('rejects the same out-of-scope patch before applying in either mode', async () => {
    const outOfScopePatch = validPatch.replaceAll(
      'src/target.py',
      'src/other.py'
    );
    const baseline = await runMode('BASELINE', { patch: outOfScopePatch });
    const multiAgent = await runMode('MULTI_AGENT', { patch: outOfScopePatch });

    for (const { fsm, gitManager } of [baseline, multiAgent]) {
      expect(gitManager.evaluateApplicabilityWithStructure).toHaveBeenCalledTimes(1);
      expect(gitManager.normalizeRejectedPatch).toHaveBeenCalledTimes(1);
      expect(gitManager.applyPatch).not.toHaveBeenCalled();
      expect(fsm.getV5RuntimeRecords().technicalAttempts).toMatchObject([
        {
          outcome: 'CANDIDATE_REJECTED',
          candidateOrdinal: 1
        }
      ]);
      expect(fsm.getV5RuntimeRecords().candidates[0]?.applicability)
        .toMatchObject({ status: 'FAIL' });
      expect(fsm.getPatchProvenances()[0]).toMatchObject({
        rawPatch: outOfScopePatch,
        normalizedPatch: null,
        appliedPatch: null,
        structuralViolations: []
      });
    }
    for (const { coder, result } of [baseline, multiAgent]) {
      expect(coder.generatePatch).toHaveBeenCalledTimes(1);
      expect(result.currentIteration).toBe(1);
      expect(result.iterations[0]?.technicalAttempts).toBe(1);
    }
  });

  it('normalizes and revalidates the same RAW patch in both modes without another coder invocation', async () => {
    const normalize = jest.fn(async () => normalizedPatch);
    const baseline = await runMode('BASELINE', {
      patch: malformedPatch,
      normalize
    });
    const multiAgent = await runMode('MULTI_AGENT', {
      patch: malformedPatch,
      normalize
    });

    for (const { fsm, gitManager } of [baseline, multiAgent]) {
      expect(gitManager.evaluateApplicabilityWithStructure).toHaveBeenNthCalledWith(
        1,
        malformedPatch,
        expect.any(Object),
        true,
        expect.any(Function)
      );
      expect(gitManager.evaluateApplicabilityWithStructure).toHaveBeenNthCalledWith(
        2,
        normalizedPatch,
        expect.any(Object),
        true,
        expect.any(Function)
      );
      expect(gitManager.applyPatch).toHaveBeenCalledWith(
        normalizedPatch,
        expect.any(Object),
        'GIT'
      );
      expect(gitManager.normalizeRejectedPatch).toHaveBeenCalledTimes(1);
      expect(gitManager.computePatchHash).toHaveBeenCalledWith(malformedPatch);
      expect(gitManager.computePatchHash).toHaveBeenCalledWith(normalizedPatch);
      expect(fsm.getPatchProvenances()[0]).toMatchObject({
        rawPatch: malformedPatch,
        rawPatchHash: PATCH_HASH_V1(malformedPatch),
        normalizedPatch,
        normalizedPatchHash: PATCH_HASH_V1(normalizedPatch),
        normalization: 'HUNK_COUNT_RECOUNT',
        structuralViolations: [],
        appliedPatch: normalizedPatch,
        appliedPatchHash: PATCH_HASH_V1(normalizedPatch)
      });
    }
    for (const { result } of [baseline, multiAgent]) {
      expect(result.currentIteration).toBe(1);
      expect(result.iterations[0]?.technicalAttempts).toBe(1);
    }
    expect(baseline.coder.generatePatch).toHaveBeenCalledTimes(1);
    expect(multiAgent.coder.generatePatch).toHaveBeenCalledTimes(1);
    expect(baseline.fsm.getPatchProvenances()[0])
      .toEqual(multiAgent.fsm.getPatchProvenances()[0]);
  });

  it('keeps normalization and applicability failures symmetric without applying', async () => {
    const noNormalization = async () => null;
    const alwaysRejected = async (patch: string) =>
      applicabilityResult(patch, 'FAIL');
    const baseline = await runMode('BASELINE', {
      applicability: alwaysRejected,
      normalize: noNormalization
    });
    const multiAgent = await runMode('MULTI_AGENT', {
      applicability: alwaysRejected,
      normalize: noNormalization
    });

    for (const { fsm, gitManager } of [baseline, multiAgent]) {
      expect(gitManager.evaluateApplicabilityWithStructure).toHaveBeenCalledTimes(1);
      expect(gitManager.normalizeRejectedPatch).toHaveBeenCalledTimes(1);
      expect(gitManager.applyPatch).not.toHaveBeenCalled();
      expect(fsm.getPatchProvenances()[0]).toMatchObject({
        rawPatch: validPatch,
        normalizedPatch: null,
        normalizedPatchHash: null,
        appliedPatch: null,
        appliedPatchHash: null,
        applyMode: 'NOT_APPLICABLE'
      });
    }
    expect(baseline.coder.generatePatch).toHaveBeenCalledTimes(1);
    expect(multiAgent.coder.generatePatch).toHaveBeenCalledTimes(1);
  });

  it('rejects a normalized candidate consistently when its second applicability fails', async () => {
    const rejectEveryCandidate = async (patch: string) =>
      applicabilityResult(patch, 'FAIL');
    const baseline = await runMode('BASELINE', {
      patch: malformedPatch,
      normalize: async () => normalizedPatch,
      applicability: rejectEveryCandidate
    });
    const multiAgent = await runMode('MULTI_AGENT', {
      patch: malformedPatch,
      normalize: async () => normalizedPatch,
      applicability: rejectEveryCandidate
    });

    for (const { fsm, gitManager, coder } of [baseline, multiAgent]) {
      expect(gitManager.evaluateApplicabilityWithStructure).toHaveBeenCalledTimes(2);
      expect(gitManager.applyPatch).not.toHaveBeenCalled();
      expect(coder.generatePatch).toHaveBeenCalledTimes(1);
      expect(fsm.getV5RuntimeRecords().technicalAttempts).toMatchObject([
        {
          outcome: 'CANDIDATE_REJECTED',
          candidateOrdinal: 1
        }
      ]);
      expect(fsm.getV5RuntimeRecords().candidates[0]?.applicability)
        .toMatchObject({ status: 'FAIL' });
      expect(fsm.getPatchProvenances()[0]).toMatchObject({
        rawPatch: malformedPatch,
        normalizedPatch,
        structuralViolations: [],
        appliedPatch: null,
        appliedPatchHash: null,
        applyMode: 'NOT_APPLICABLE'
      });
    }
    expect(baseline.fsm.getPatchProvenances()[0])
      .toEqual(multiAgent.fsm.getPatchProvenances()[0]);
  });

  it('records a real technical attempt without inventing a candidate for applicability execution errors', async () => {
    const executionError = await runMode('MULTI_AGENT', {
      applicability: async (patch) => ({
        oracle: 'APPLICABILITY',
        status: 'EXECUTION_ERROR',
        required: true,
        durationMs: 1,
        summary: 'Applicability tool failed.',
        evidence: {
          applyMode: 'NOT_APPLICABLE',
          patchHash: PATCH_HASH_V1(patch),
          reason: 'Probe failed.'
        }
      })
    });

    expect(executionError.fsm.getPatchProvenances()).toHaveLength(1);
    expect(executionError.fsm.getV5RuntimeRecords()).toMatchObject({
      candidates: [],
      technicalAttempts: [{
        outcome: 'ORACLE_EXECUTION_ERROR', candidateOrdinal: null,
        patch: { rawPatch: validPatch, appliedPatch: null }
      }],
      technicalGateObservations: [{ result: { status: 'EXECUTION_ERROR' } }],
      materializationBlockers: [
        'Coder returned an extracted candidate without an observed model invocation.'
      ]
    });
  });

  it('records absent result and the original exception without a candidate', async () => {
    const thrown = new Error('applicability probe threw');
    const runtime = await runMode('MULTI_AGENT', {
      applicability: async () => {
        throw thrown;
      }
    });

    expect(runtime.fsm.getPatchProvenances()).toHaveLength(1);
    expect(runtime.fsm.getV5RuntimeRecords()).toMatchObject({
      candidates: [],
      technicalAttempts: [{ outcome: 'ORACLE_EXECUTION_ERROR', candidateOrdinal: null }],
      technicalGateObservations: [{
        result: null, error: { message: thrown.message, originalErrorName: 'Error' }
      }],
      materializationBlockers: [
        'Coder returned an extracted candidate without an observed model invocation.'
      ]
    });
  });

  it('preserves the observed rejection when rejected-patch normalization throws', async () => {
    const runtime = await runMode('MULTI_AGENT', {
      applicability: async (patch) => applicabilityResult(patch, 'FAIL'),
      normalize: async () => {
        throw new Error('normalizer failed');
      }
    });

    expect(runtime.fsm.getPatchProvenances()).toHaveLength(1);
    expect(runtime.fsm.getV5RuntimeRecords()).toMatchObject({
      candidates: [{ applicability: { status: 'FAIL' } }],
      technicalAttempts: [{
        outcome: 'CANDIDATE_REJECTED',
        error: { category: 'PATCH_NOT_APPLICABLE' }
      }],
      materializationBlockers: [
        'Coder returned an extracted candidate without an observed model invocation.'
      ]
    });
  });

  it('uses the shared apply path and preserves null APPLIED provenance on failure', async () => {
    const applyFailure = async (): Promise<'GIT'> => {
      throw new Error('shared controlled apply failure');
    };
    const baseline = await runMode('BASELINE', { applyPatch: applyFailure });
    const multiAgent = await runMode('MULTI_AGENT', { applyPatch: applyFailure });

    for (const { fsm, gitManager } of [baseline, multiAgent]) {
      expect(gitManager.applyPatch).toHaveBeenCalledWith(
        validPatch,
        expect.any(Object),
        'GIT'
      );
      expect(fsm.getPatchProvenances()[0]).toMatchObject({
        appliedPatch: null,
        appliedPatchHash: null,
        applyMode: 'NOT_APPLICABLE'
      });
    }
  });
});
