import { afterAll, afterEach, beforeAll, describe, expect, it, jest } from '@jest/globals';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { resolveRuntimeProfile, runtimeProfileSchema } from '../src/inference/RuntimeProfile.js';
import { hasUnconfirmedCleanup } from '../src/git/RepositoryQuarantine.js';
import { BuildSyntaxOracle } from '../src/verification/BuildSyntaxOracle.js';
import { CANONICAL_JAVA_POM, validateJavaSandbox } from '../src/verification/JavaJUnitRunner.js';
import { ProcessRunner } from '../src/verification/ProcessRunner.js';
import { createPlannedExecution, fastify } from './helpers/PlannedV5Execution.js';

const target = 'src/main/java/example/Value.java';
const test = 'src/test/java/example/ValueTest.java';
const source = (value: number) => `package example; class Value { static int get() { return ${value}; } }`;
const create = `--- /dev/null\n+++ b/${target}\n@@ -0,0 +1 @@\n+${source(1)}`;
const repair = (value: number) =>
    `--- a/${target}\n+++ b/${target}\n@@ -1 +1 @@\n-${source(0)}\n+${source(value)}`;
const processEvidence = {
    exitCode: 0, timedOut: false, stdout: 'Maven', stderr: '',
    stdoutTruncated: false, stderrTruncated: false, durationMs: 1
};

async function prepare(category: 'CREATE' | 'REPAIR', patch: string) {
    const fixture = await createPlannedExecution({ category, completions: [patch] });
    const cwd = await fs.realpath(fixture.repository);
    for (const file of [target, test]) await fs.mkdir(path.dirname(path.join(cwd, file)), { recursive: true });
    if (category === 'REPAIR') await fs.writeFile(path.join(cwd, target), `${source(0)}\n`);
    await fs.writeFile(path.join(cwd, test), 'package example; class ValueTest {}\n');
    await fs.writeFile(path.join(cwd, 'pom.xml'), CANONICAL_JAVA_POM);
    await fixture.git('add', '.');
    await fixture.git('commit', '-m', 'Add canonical Java fixture');
    const root = await fs.realpath(fixture.root);
    const jdk = path.join(root, 'jdk');
    const maven = path.join(root, 'maven');
    await fs.mkdir(path.join(jdk, 'bin'), { recursive: true });
    await fs.mkdir(path.join(maven, 'lib'), { recursive: true });
    await fs.mkdir(path.join(maven, 'boot'), { recursive: true });
    await fs.writeFile(path.join(jdk, 'release'), 'JAVA_VERSION="21.0.13.1"\n');
    const executable = path.join(jdk, 'bin', process.platform === 'win32' ? 'java.exe' : 'java');
    await fs.writeFile(executable, '');
    await fs.writeFile(path.join(maven, 'lib', 'maven-core-3.9.16.jar'), '');
    await fs.writeFile(path.join(maven, 'boot', 'plexus-classworlds-2.11.0.jar'), '');
    const { JAVA_HOME, MAVEN_HOME } = process.env;
    process.env.JAVA_HOME = jdk;
    process.env.MAVEN_HOME = maven;
    const { buildOracleConfig: _build, functionalTestOracleConfig: _test, ...rest } = fixture.payload;
    return {
        fixture, cwd, executable,
        payload: { ...rest, runtimeProfile: 'JAVA_JUNIT', targetFiles: [target], testFiles: [test] },
        async cleanup() {
            if (JAVA_HOME === undefined) delete process.env.JAVA_HOME;
            else process.env.JAVA_HOME = JAVA_HOME;
            if (MAVEN_HOME === undefined) delete process.env.MAVEN_HOME;
            else process.env.MAVEN_HOME = MAVEN_HOME;
            await fixture.cleanup();
        }
    };
}

describe('JAVA_JUNIT backend', () => {
    beforeAll(async () => { await fastify.ready(); });
    afterAll(async () => { await fastify.close(); });
    afterEach(() => { jest.restoreAllMocks(); });

    it.each(['CREATE', 'REPAIR'] as const)('runs %s through the FSM and reuses Java oracles for Human Override', async (category) => {
        const context = await prepare(category, category === 'CREATE' ? create : repair(2));
        const { fixture, cwd, executable, payload } = context;
        const reports: string[] = [];
        try {
            const execute = jest.spyOn(ProcessRunner, 'execute').mockImplementation(async (command, args, options) => {
                expect(command).toBe(executable);
                expect(options.cwd).not.toBe(cwd);
                expect(await fs.readFile(path.join(options.cwd, 'pom.xml'), 'utf8')).toBe(CANONICAL_JAVA_POM);
                if (args.at(-1) === 'test') {
                    expect(args.find((arg) => arg.startsWith('-Dtest='))).toBe('-Dtest=%regex[^example[/\\\\]ValueTest\\.class$]');
                    expect(args).toContain('-Dmaven.test.failure.ignore=true');
                    const dir = args.find((arg) => arg.startsWith('-Dbpt.surefireReportsDirectory='))?.split('=')[1];
                    if (!dir) throw new Error('Expected isolated reports directory.');
                    reports.push(dir);
                    const fails = !(await fs.readFile(path.join(cwd, target), 'utf8')).includes('return 1;');
                    await fs.mkdir(dir);
                    await fs.writeFile(path.join(dir, 'TEST-example.ValueTest.xml'),
                        `<testsuite name="example.ValueTest" tests="1" failures="${Number(fails)}" errors="0" skipped="0">` +
                        `<testcase name="value" classname="example.ValueTest">${fails ? '<failure/>' : ''}</testcase></testsuite>`);
                } else expect(args.at(-1)).toBe('compile');
                return processEvidence;
            });
            expect(runtimeProfileSchema.parse(payload.runtimeProfile)).toBe('JAVA_JUNIT');
            expect(resolveRuntimeProfile('JAVA_JUNIT').semgrepProfile.configs).toEqual(['p/java']);
            expect(resolveRuntimeProfile('PYTHON_PYTEST').javaBuildLauncher).toBeUndefined();
            expect(resolveRuntimeProfile('TYPESCRIPT_JEST').javaBuildLauncher).toBeUndefined();

            const route = `/api/tasks/java-junit-${category.toLowerCase()}`;
            const rejected = await fastify.inject({
                method: 'POST', url: `${route}/execute`, payload: { ...payload, buildOracleConfig: {} }
            });
            expect(rejected.statusCode).toBe(400);
            expect(execute).not.toHaveBeenCalled();

            const head = (await fixture.git('rev-parse', 'HEAD')).stdout;
            const ran = await fastify.inject({ method: 'POST', url: `${route}/execute`, payload });
            expect(ran.statusCode).toBe(200);
            expect((await fixture.git('rev-parse', 'HEAD')).stdout).toBe(head);
            expect((await fixture.git('status', '--porcelain')).stdout).toBe('');
            const runId: unknown = ran.json().runId;
            if (typeof runId !== 'string') throw new Error(`Missing stored run: ${ran.body}`);
            const run = await fixture.storage.getRun(runId);
            if (run?.schemaVersion !== 5) throw new Error('Expected V5 persistence.');
            expect(run.session.iterations.at(-1)?.verification.testReport.oracleStatus)
                .toBe(category === 'CREATE' ? 'PASS' : 'FAIL');

            if (category === 'REPAIR') {
                const approved = await fastify.inject({
                    method: 'POST', url: `${route}/approve`, payload: { repoPath: cwd, overrideDiff: `${repair(1)}\n` }
                });
                expect(approved.statusCode).toBe(200);
                expect(fixture.test.mock.calls[1]?.[0].config).toEqual(fixture.test.mock.calls[0]?.[0].config);
                expect(reports).toHaveLength(2);
                expect(new Set(reports).size).toBe(2);
            }
        } finally {
            await context.cleanup();
        }
    }, 120_000);

    it('rejects Maven config overrides and preserves Windows cleanup evidence in both oracles', async () => {
        const context = await prepare('REPAIR', repair(1));
        const { cwd, executable } = context;
        const workspaces: string[] = [];
        try {
            await fs.mkdir(path.join(cwd, '.mvn'));
            await expect(validateJavaSandbox(cwd, [target], [test])).rejects.toThrow('Maven configuration');
            await fs.rmdir(path.join(cwd, '.mvn'));
            const execute = jest.spyOn(ProcessRunner, 'execute').mockImplementation(async (_command, _args, options) => {
                workspaces.push(options.cwd);
                return {
                    ...processEvidence, exitCode: null, timedOut: true,
                    executionError: 'UNCONFIRMED_PROCESS_CLEANUP: Windows timeout'
                };
            });
            const profile = resolveRuntimeProfile('JAVA_JUNIT');
            const config = { command: executable, cwd, args: [], timeoutMs: 1_000, envAllowList: [] };
            const build = await new BuildSyntaxOracle(cwd, profile.javaBuildLauncher).evaluate({
                config: { ...config, cwd: '.' }, required: true
            });
            const functional = await profile.testHarness.evaluate({
                config: {
                    ...config, oracleFiles: [test], allowImplicitDiscovery: false,
                    expectedExitPolicy: { passExitCodes: [0], failExitCodes: [1], executionErrorExitCodes: [] }
                },
                required: true
            });
            expect(hasUnconfirmedCleanup(build)).toBe(true);
            expect(hasUnconfirmedCleanup(functional)).toBe(true);
            expect(execute).toHaveBeenCalledTimes(2);
        } finally {
            for (const workspace of workspaces) await fs.rm(workspace, { recursive: true });
            await context.cleanup();
        }
    });
});
