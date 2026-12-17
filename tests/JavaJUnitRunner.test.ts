import { afterEach, beforeEach, describe, expect, it } from '@jest/globals';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { prepareJavaJUnitRun } from '../src/verification/JavaJUnitRunner.js';

const first = 'src/test/java/example/ContractTest.java';
const second = 'src/test/java/other/ContractTest.java';

function suite(name: string, state: 'pass' | 'failure' | 'error' | 'skip' | 'empty'): string {
  const outcome = state === 'failure' || state === 'error' ? `<${state} message="broken"/>`
    : state === 'skip' ? '<skipped/>' : '';
  return `<testsuite name="${name}" tests="${state === 'empty' ? 0 : 1}"
    failures="${state === 'failure' ? 1 : 0}" errors="${state === 'error' ? 1 : 0}"
    skipped="${state === 'skip' ? 1 : 0}">
    ${state === 'empty' ? '' : `<testcase classname="${name}" name="verifies">${outcome}</testcase>`}
  </testsuite>`;
}

describe('BPT Java test selection and report intake', () => {
  let sandbox: string;
  const reports: string[] = [];

  beforeEach(async () => {
    sandbox = await mkdtemp(path.join(tmpdir(), 'bpt-junit-fixture-'));
    await writeFile(path.join(sandbox, 'pom.xml'), '<project/>');
    for (const [file, packageName] of [[first, 'example'], [second, 'other']] as const) {
      const absolute = path.join(sandbox, file);
      await mkdir(path.dirname(absolute), { recursive: true });
      await writeFile(absolute, `package ${packageName}; class ContractTest {}`);
    }
  });

  afterEach(async () => {
    for (const directory of [sandbox, ...reports.splice(0)]) {
      await rm(directory, { recursive: true, force: true });
    }
  });

  async function prepare(files: readonly string[] = [first]) {
    const plan = await prepareJavaJUnitRun(sandbox, files);
    reports.push(plan.reportsDirectory);
    return plan;
  }

  it('maps Windows and Maven paths to exact, distinct selectors despite identical basenames', async () => {
    const plan = await prepare([first.replaceAll('/', '\\'), second]);
    expect(plan.mavenArgs).toEqual([
      '-Dtest=example/ContractTest.java,other/ContractTest.java',
      '-Dsurefire.failIfNoSpecifiedTests=true',
      `-Dbpt.surefireReportsDirectory=${plan.reportsDirectory}`
    ]);
  });

  it.each<[readonly string[], RegExp]>([
    [[], /at least one/],
    [[`C:/${first}`], /Invalid Java test path/],
    [['src/test/java/example/../other/ContractTest.java'], /Invalid Java test path/],
    [['src/test/java/example/*Test.java'], /Invalid Java test path/],
    [[first, first.replaceAll('/', '\\')], /Ambiguous Java test selector/],
    [[first, first.toUpperCase().replace('SRC/TEST/JAVA/', 'src/test/java/').replace('.JAVA', '.java')],
      /Ambiguous Java test selector/]
  ])('rejects invalid or ambiguous paths %j', async (files, expected) => {
    await expect(prepare(files)).rejects.toThrow(expected);
  });

  it('uses a fresh reports directory and does not read reports from another invocation', async () => {
    const old = await prepare();
    await writeFile(path.join(old.reportsDirectory, 'TEST-example.ContractTest.xml'), suite('example.ContractTest', 'pass'));
    const current = await prepare();
    expect(current.reportsDirectory).not.toBe(old.reportsDirectory);
    await expect(current.readResults()).resolves.toMatchObject({ status: 'MISSING_REPORTS' });
    await expect(old.readResults()).resolves.toMatchObject({ status: 'PASS', summary: { passedTests: 1 } });
  });

  it.each<[Parameters<typeof suite>[1], string, Record<string, number | boolean>]>([
    ['failure', 'ASSERTION_FAILURE', { failedTests: 1 }],
    ['error', 'TEST_EXECUTION_ERROR', { errorTests: 1 }],
    ['empty', 'ZERO_TESTS', { zeroTestsCollected: true }],
    ['skip', 'ZERO_TESTS', { skippedTests: 1 }]
  ])('classifies a %s report as %s', async (state, status, summary) => {
    const plan = await prepare();
    await writeFile(path.join(plan.reportsDirectory, 'TEST-example.ContractTest.xml'), suite('example.ContractTest', state));
    await expect(plan.readResults()).resolves.toMatchObject({ status, summary });
  });

  it('rejects malformed reports and incomplete selector coverage', async () => {
    const plan = await prepare([first, second]);
    const report = path.join(plan.reportsDirectory, 'TEST-example.ContractTest.xml');
    await writeFile(report, '<testsuite>');
    await expect(plan.readResults()).resolves.toMatchObject({ status: 'MALFORMED_REPORTS' });
    await writeFile(report, suite('example.ContractTest', 'pass'));
    await expect(plan.readResults()).resolves.toMatchObject({
      status: 'UNMATCHED_TESTS', executionError: expect.stringContaining('other.ContractTest')
    });
  });
});
