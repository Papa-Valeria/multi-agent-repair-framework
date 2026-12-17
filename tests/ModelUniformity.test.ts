import { afterEach, beforeEach, describe, expect, it, jest } from '@jest/globals';
import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { CoderAgent } from '../src/agents/CoderAgent.js';
import { ReviewerAgent } from '../src/agents/ReviewerAgent.js';
import { GitManager, type PatchScope } from '../src/git/GitManager.js';
import { OpenAICompatibleClient } from '../src/inference/OpenAICompatibleClient.js';
import { TelemetryTracker } from '../src/telemetry/TelemetryTracker.js';
import type { FunctionalTestOracleConfig } from '../src/types/domain.js';
import { ProcessRunner } from '../src/verification/ProcessRunner.js';
import { TestHarness } from '../src/verification/TestHarness.js';

const execFileAsync = promisify(execFile);

const scopeFor = (file: string): PatchScope => ({
  category: 'REPAIR', targetFiles: [file], testFiles: []
});
const createClient = () => new OpenAICompatibleClient({
  baseUrl: 'http://127.0.0.1:11434/v1', model: 'uniform-model',
  seed: 1, temperature: 0, topP: 1, inferenceTimeoutMs: 1000
}, new TelemetryTracker());
const testConfig: FunctionalTestOracleConfig = {
  command: 'pytest', args: [], cwd: process.cwd(), timeoutMs: 30000,
  envAllowList: [], oracleFiles: ['tests/test_contract.py'], allowImplicitDiscovery: false,
  expectedExitPolicy: { passExitCodes: [0], failExitCodes: [1], executionErrorExitCodes: [2, 3, 4, 5] }
};

afterEach(() => { jest.restoreAllMocks(); });

describe('Patch application is identical for every model', () => {
  let repo: string;
  let git: GitManager;

  const writeAndCommit = async (name: string, content: string): Promise<void> => {
    await writeFile(path.join(repo, name), content);
    await execFileAsync('git', ['add', '-A'], { cwd: repo });
    await execFileAsync('git', ['commit', '-m', 'initial'], { cwd: repo });
  };

  beforeEach(async () => {
    repo = await mkdtemp(path.join(os.tmpdir(), 'patch-uniformity-'));
    await execFileAsync('git', ['init'], { cwd: repo });
    await execFileAsync('git', ['config', 'user.name', 'Test User'], { cwd: repo });
    await execFileAsync('git', ['config', 'user.email', 'test@example.com'], { cwd: repo });
    git = new GitManager(repo);
  });

  afterEach(async () => {
    await rm(repo, { recursive: true, force: true });
  });

  it('rejects invented context rather than silently discarding unverifiable lines', async () => {
    const original = 'def authenticate(token: str) -> bool:\n    query = "SELECT * FROM tokens WHERE t = " + token\n    return False\n';
    await writeAndCommit('service.py', original);
    const hallucinated = [
      'diff --git a/service.py b/service.py',
      '--- a/service.py',
      '+++ b/service.py',
      '@@ -11,7 +11,7 @@ def authenticate(token: str) -> bool:',
      '     query = "SELECT * FROM tokens WHERE t = ?"',
      '     cursor = conn.cursor()',
      '     cursor.execute(query, (token,))',
      '-    return False',
      '+    return bool(cursor.fetchone())'
    ].join('\n');

    const result = await git.evaluateApplicability(hallucinated, scopeFor('service.py'), true);
    expect(result.status).toBe('FAIL');
    expect(result.evidence.applyMode).toBe('NOT_APPLICABLE');
    expect(await readFile(path.join(repo, 'service.py'), 'utf-8')).toBe(original);
  });

  it('rejects a rewritten function whose leading context contains invented imports', async () => {
    const original = 'def authenticate(token: str) -> bool:\n    query = "SELECT * FROM tokens WHERE t = " + token\n    return False\n';
    await writeAndCommit(
      'service.py',
      original
    );
    const rewrite = [
      '--- a/service.py',
      '+++ b/service.py',
      '@@ -1,5 +1,5 @@',
      ' import psycopg2',
      ' from psycopg2 import sql',
      ' ',
      '-def authenticate(token: str) -> bool:',
      '-    query = "SELECT * FROM tokens WHERE t = " + token',
      '-    return False',
      '+def authenticate(token: str) -> bool:',
      '+    return True'
    ].join('\n');

    expect((await git.evaluateApplicability(rewrite, scopeFor('service.py'), true)).status).toBe('FAIL');
    expect(await readFile(path.join(repo, 'service.py'), 'utf-8')).toBe(original);
  });

  it('rejects ambiguous removals and additions anchored only to invented context', async () => {
    const original = 'def a():\n    return False\n\ndef b():\n    return False\n';
    await writeAndCommit('twice.py', original);
    const ambiguous = ['--- a/twice.py', '+++ b/twice.py', '@@ -40,2 +40,2 @@', ' invented context', '-    return False', '+    return True'].join('\n');

    expect((await git.evaluateApplicability(ambiguous, scopeFor('twice.py'), true)).status).toBe('FAIL');
    expect(await readFile(path.join(repo, 'twice.py'), 'utf-8')).toBe(original);

    const additionOnly = ['--- a/twice.py', '+++ b/twice.py', '@@ -40,2 +40,3 @@', ' invented context', '+    x = 1'].join('\n');
    expect((await git.evaluateApplicability(additionOnly, scopeFor('twice.py'), true)).status).toBe('FAIL');
    expect(await readFile(path.join(repo, 'twice.py'), 'utf-8')).toBe(original);
  });

  it('applies a diff with wrong line numbers and flattened context while keeping file indentation', async () => {
    await writeAndCommit(
      'service.py',
      'def authenticate(token: str) -> bool:\n    query = "SELECT 1"\n    cursor.execute(query)\n    return False\n'
    );
    const diff = [
      '--- a/service.py',
      '+++ b/service.py',
      '@@ -40,3 +40,3 @@',
      ' query = "SELECT 1"',
      ' cursor.execute(query)',
      '-return False',
      '+    return True'
    ].join('\n');

    expect((await git.evaluateApplicability(diff, scopeFor('service.py'), true)).status).toBe('PASS');
    expect(await git.applyPatch(diff, scopeFor('service.py'), 'FUZZY')).toBe('FUZZY');
    expect(await readFile(path.join(repo, 'service.py'), 'utf-8')).toBe(
      'def authenticate(token: str) -> bool:\n    query = "SELECT 1"\n    cursor.execute(query)\n    return True\n'
    );
  });

  it('preserves CRLF line endings when the fuzzy engine rewrites a file', async () => {
    await writeAndCommit('crlf.py', 'def f():\r\n    return 1\r\n');
    const diff = ['--- a/crlf.py', '+++ b/crlf.py', '@@ -9,2 +9,2 @@', ' def f():', '-return 1', '+    return 2'].join('\n');

    expect((await git.evaluateApplicability(diff, scopeFor('crlf.py'), true)).status).toBe('PASS');
    expect(await git.applyPatch(diff, scopeFor('crlf.py'), 'FUZZY')).toBe('FUZZY');
    expect(await readFile(path.join(repo, 'crlf.py'), 'utf-8')).toBe('def f():\r\n    return 2\r\n');
  });

  it('rejects the entire patch when a later hunk removes lines that do not exist', async () => {
    await writeAndCommit('values.py', 'a = 1\nb = 2\n');
    const diff = [
      '--- a/values.py',
      '+++ b/values.py',
      '@@ -1 +1 @@',
      '-a = 1',
      '+a = 10',
      '@@ -2 +2 @@',
      '-b = 999',
      '+b = 20'
    ].join('\n');

    expect((await git.evaluateApplicability(diff, scopeFor('values.py'), true)).status).toBe('FAIL');
    await expect(git.applyPatch(diff, scopeFor('values.py'), 'FUZZY')).rejects.toThrow();
    expect(await readFile(path.join(repo, 'values.py'), 'utf-8')).toBe('a = 1\nb = 2\n');
  });

  it('has no output only when the diff contains no change at all', async () => {
    await writeAndCommit('values.py', 'a = 1\n');
    const noChange = ['--- a/values.py', '+++ b/values.py', '@@ -1 +1 @@', ' a = 1'].join('\n');

    expect((await git.evaluateApplicability(noChange, scopeFor('values.py'), true)).status).toBe('FAIL');
    expect(await readFile(path.join(repo, 'values.py'), 'utf-8')).toBe('a = 1\n');
  });

  it('refuses diffs that point outside the repository', async () => {
    await writeAndCommit('inside.py', 'x = 1\n');
    const diff = ['--- a/../outside.py', '+++ b/../outside.py', '@@ -1 +1 @@', '-x = 1', '+x = 2'].join('\n');

    expect((await git.evaluateApplicability(diff, scopeFor('inside.py'), true)).status).toBe('FAIL');
    await expect(git.applyPatch(diff, scopeFor('inside.py'), 'FUZZY')).rejects.toThrow();
    expect(await readFile(path.join(repo, 'inside.py'), 'utf-8')).toBe('x = 1\n');
  });
});

describe('Pytest collection errors are patch failures, not oracle failures', () => {
  beforeEach(() => {
    jest.restoreAllMocks();
  });

  it('classifies a collection error as functional when explicitly declared by the exit policy', async () => {
    jest.spyOn(ProcessRunner, 'execute').mockResolvedValue({
      exitCode: 2,
      stdout: [
        'E     File "service.py", line 4',
        'E       cursor = conn.cursor()',
        'E   IndentationError: unexpected indent',
        '!!!!!!!!!!!!!!!!!!! Interrupted: 1 error during collection !!!!!!!!!!!!!!!!!!!!',
        '1 error in 0.34s'
      ].join('\n'),
      stderr: '',
      stdoutTruncated: false,
      stderrTruncated: false,
      timedOut: false,
      durationMs: 340
    });

    const result = await new TestHarness().evaluate({
      required: true,
      config: { ...testConfig, expectedExitPolicy: {
        passExitCodes: [0], failExitCodes: [1, 2], executionErrorExitCodes: [3, 4, 5]
      } }
    });
    const report = result.evidence.report;

    expect(result.status).toBe('FAIL');
    expect(report.oracleFailed).toBe(false);
    expect(report.suitePassed).toBe(false);
    expect(report.errorTests).toBe(1);
    expect(report.failureDetails[0]?.testName).toBe('TestSuiteNonConformity');
    expect(report.stdout).toContain('IndentationError');
  });

  it('keeps exit code 2 without a collection marker as an oracle failure', async () => {
    jest.spyOn(ProcessRunner, 'execute').mockResolvedValue({
      exitCode: 2,
      stdout: '1 error in 0.30s',
      stderr: '',
      stdoutTruncated: false,
      stderrTruncated: false,
      timedOut: false,
      durationMs: 300
    });

    const result = await new TestHarness().evaluate({ required: true, config: testConfig });
    const report = result.evidence.report;

    expect(result.status).toBe('EXECUTION_ERROR');
    expect(report.oracleFailed).toBe(true);
    expect(report.suitePassed).toBe(false);
  });
});

describe('Agents do not depend on the task or the model', () => {
  it('rejects a generated diff touching declared test files instead of silently stripping them', () => {
    const coder = new CoderAgent(createClient());
    const diff = [
      'diff --git a/latest.py b/latest.py',
      '--- a/latest.py',
      '+++ b/latest.py',
      '@@ -1 +1 @@',
      '-a',
      '+b',
      'diff --git a/test_service.py b/test_service.py',
      '--- a/test_service.py',
      '+++ b/test_service.py',
      '@@ -1 +1 @@',
      '-a',
      '+b',
      'diff --git a/tests/helpers.py b/tests/helpers.py',
      '--- a/tests/helpers.py',
      '+++ b/tests/helpers.py',
      '@@ -1 +1 @@',
      '-a',
      '+b'
    ].join('\n');

    expect(() => coder.extractDiff(diff, ['latest.py'], ['test_service.py', 'tests/helpers.py'], 'REPAIR'))
      .toThrow(/test\/oracolo protetto/);
  });

  it('reports an empty model response as such instead of a generic format error', () => {
    const coder = new CoderAgent(createClient());

    expect(() => coder.extractDiff('  \n', ['latest.py'], [], 'REPAIR')).toThrow(/risposta vuota/);
    expect(() => coder.extractDiff('just prose', ['latest.py'], [], 'REPAIR')).toThrow(/candidato Unified Diff riconoscibile/);
  });

  it('binds a header-less diff but preserves explicit paths for the applicability gate', () => {
    const coder = new CoderAgent(createClient());
    const headerless = '@@ -1,2 +1,2 @@\n def f():\n-    return 1\n+    return 2';
    const wrongPath = '--- a/app/service.py\n+++ b/app/service.py\n@@ -1 +1 @@\n-x\n+y';

    expect(coder.extractDiff(headerless, ['pagination.py'], [], 'REPAIR')).toMatch(/^--- a\/pagination\.py\n\+\+\+ b\/pagination\.py\n@@/);
    expect(coder.extractDiff(wrongPath, ['pagination.py'], [], 'REPAIR')).toBe(wrongPath);
  });

  it('builds a Reviewer fallback from oracle results only, without task-specific hints', async () => {
    const failingClient = createClient();
    jest.spyOn(failingClient, 'completeChat').mockResolvedValue('not json');
    jest.spyOn(ProcessRunner, 'execute').mockResolvedValue({
      exitCode: 1, stdout: 'FAILED tests/test_contract.py::test_collection - IndentationError: unexpected indent\n1 error in 0.1s', stderr: '',
      timedOut: false, durationMs: 100, stdoutTruncated: false, stderrTruncated: false
    });
    const result = await new TestHarness().evaluate({ required: true, config: testConfig });
    jest.spyOn(console, 'warn').mockImplementation(() => undefined);

    const review = await new ReviewerAgent(failingClient).review({
      buildSyntax: {
        oracle: 'BUILD_SYNTAX', status: 'PASS', required: true, durationMs: 0,
        summary: 'Controlled passing build observation.',
        evidence: {
          command: 'python', args: ['-m', 'py_compile', 'pagination.py'], cwd: process.cwd(),
          timeoutMs: 30000, envAllowList: [], exitCode: 0, timedOut: false,
          stdout: '', stderr: '', stdoutTruncated: false, stderrTruncated: false
        }
      },
      sastFindings: [], testReport: result.evidence.report, flappingDetected: false,
      targetFiles: ['pagination.py'], testFiles: ['tests/test_contract.py'], category: 'REPAIR'
    });
    const feedback = review.feedback;
    expect(review.reviewerMode).toBe('DETERMINISTIC_FALLBACK');
    const serialized = JSON.stringify(feedback);

    expect(feedback.targetRemediations[0]?.file).toBe('pagination.py');
    expect(serialized).toContain('IndentationError');
    expect(serialized).not.toContain('return True');
    expect(serialized).not.toContain('service.py');
    expect(serialized).not.toContain('SELECT');
  });
});
