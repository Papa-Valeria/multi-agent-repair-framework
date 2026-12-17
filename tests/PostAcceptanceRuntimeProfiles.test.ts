import { afterAll, afterEach, beforeAll, describe, expect, it, jest } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import {
    createTypeScriptOracleConfigs, experimentalRuntimeProfileSchema, resolveRuntimeProfile,
    runtimeAdapterProfileSchema, runtimeProfileSchema
} from '../src/inference/RuntimeProfile.js';
import { TelemetryStorage } from '../src/telemetry/TelemetryStorage.js';
import { BuildSyntaxOracle } from '../src/verification/BuildSyntaxOracle.js';
import { JestResultParser } from '../src/verification/JestResultParser.js';
import { DEFAULT_SEMGREP_PROFILE } from '../src/verification/SemgrepProfile.js';
import {
    createPlannedExecution,
    fastify,
    type PlannedExecution
} from './helpers/PlannedV5Execution.js';
import type { StoredRunV5 } from '../src/types/experimentV5.js';

const frameworkModules = path.join(process.cwd(), 'node_modules');
const original = 'export const value = () => 0;\n';
const pythonFixtureRepairPatch = [
    '--- a/src/target.js', '+++ b/src/target.js', '@@ -1 +1 @@',
    '-module.exports = () => false;', '+module.exports = () => true;'
].join('\n');
const pythonFixtureUnresolvedPatch = [
    '--- a/src/target.js', '+++ b/src/target.js', '@@ -1 +1 @@',
    '-module.exports = () => false;', '+module.exports = () => null;'
].join('\n');

async function prepareTypeScript(repository: string): Promise<void> {
    await fs.mkdir(path.join(repository, 'src'), { recursive: true });
    await fs.mkdir(path.join(repository, 'tests'), { recursive: true });
    await fs.mkdir(path.join(repository, 'node_modules'), { recursive: true });
    for (const name of ['typescript', 'jest', 'ts-jest']) {
        await fs.symlink(path.join(frameworkModules, name), path.join(repository, 'node_modules', name), 'junction');
    }
    await fs.writeFile(path.join(repository, '.gitignore'), 'node_modules/\n');
    await fs.writeFile(path.join(repository, 'package.json'), '{"private":true}\n');
    await fs.writeFile(path.join(repository, 'tsconfig.json'), JSON.stringify({
        compilerOptions: { target: 'ES2022', module: 'CommonJS', strict: true, skipLibCheck: true },
        include: ['src/**/*.ts']
    }));
    await fs.writeFile(path.join(repository, 'jest.config.cjs'), `module.exports = ${JSON.stringify({
        testEnvironment: 'node',
        transform: { '^.+\\.tsx?$': [path.join(repository, 'node_modules', 'ts-jest'), {
            tsconfig: { module: 'CommonJS', target: 'ES2022' }
        }] }
    })};\n`);
    await fs.writeFile(path.join(repository, 'src', 'target.ts'), original);
    await fs.writeFile(path.join(repository, 'tests', 'target.test.js'),
        'const {value} = require("../src/target.ts"); test("value contract", () => expect(value()).toBe(1));\n');
}

describe('Runtime profile commands and real Oracle reports', () => {
    let repository: string;
    beforeAll(async () => {
        repository = await fs.mkdtemp(path.join(os.tmpdir(), 'post-acceptance-runtime-'));
        await prepareTypeScript(repository);
    });
    afterAll(async () => { await fs.rm(repository, { recursive: true, force: true }); });
    afterEach(() => { jest.restoreAllMocks(); });

    it('preserves Python/pytest execution and its existing Semgrep profile', async () => {
        const runtime = resolveRuntimeProfile('PYTHON_PYTEST');
        expect(runtime.semgrepProfile).toBe(DEFAULT_SEMGREP_PROFILE);
        await fs.writeFile(path.join(repository, 'test_contract.py'), 'def test_contract():\n    assert 1 == 1\n');
        const result = await runtime.testHarness.evaluate({
            required: true,
            config: {
                command: 'python', args: ['-B', '-m', 'pytest', '--maxfail=5', '-q'],
                cwd: repository, timeoutMs: 30000,
                oracleFiles: ['test_contract.py'],
                envAllowList: ['PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP'],
                expectedExitPolicy: { passExitCodes: [0], failExitCodes: [1], executionErrorExitCodes: [2, 3, 4, 5] },
                allowImplicitDiscovery: false
            }
        });
        expect(result.status).toBe('PASS');
        expect(result.evidence.report.passedTests).toBe(1);
    }, 60000);

    it('runs real local tsc with PASS and type-error FAIL, without shell shims', async () => {
        const config = await createTypeScriptOracleConfigs(repository, ['tests/target.test.js']);
        expect(config.buildOracleConfig.command).toBe(process.execPath);
        expect(config.buildOracleConfig.args).toContain('--noEmit');
        const oracle = new BuildSyntaxOracle(repository);
        expect((await oracle.evaluate({ config: config.buildOracleConfig, required: true })).status).toBe('PASS');
        try {
            await fs.writeFile(path.join(repository, 'src', 'target.ts'), 'export const value: number = "wrong";\n');
            const failed = await oracle.evaluate({ config: config.buildOracleConfig, required: true });
            expect(failed.status).toBe('FAIL');
            expect(failed.evidence.stdout).toContain('TS2322');
        } finally {
            await fs.writeFile(path.join(repository, 'src', 'target.ts'), original);
        }
    }, 60000);

    it('maps real Jest assertion failure and PASS, retaining counts and assertion details', async () => {
        const { functionalTestOracleConfig } = await createTypeScriptOracleConfigs(repository, ['tests/target.test.js']);
        const config = { ...functionalTestOracleConfig, cwd: repository };
        const runtime = resolveRuntimeProfile('TYPESCRIPT_JEST');
        const failure = await runtime.testHarness.evaluate({ config, required: true });
        expect(failure.status).toBe('FAIL');
        expect(failure.evidence.report).toMatchObject({
            exitCode: 1, totalTests: 1, failedTests: 1, passedTests: 0, skippedTests: 0, suitePassed: false
        });
        expect(failure.evidence.report.failureDetails.some((detail) => detail.testName === 'value contract')).toBe(true);
        const testFile = path.join(repository, 'tests', 'target.test.js');
        const testSource = await fs.readFile(testFile, 'utf8');
        try {
            await fs.writeFile(path.join(repository, 'src', 'target.ts'), 'export const value = () => 1;\n');
            const pass = await runtime.testHarness.evaluate({ config, required: true });
            expect(pass.status).toBe('PASS');
            expect(pass.evidence.report).toMatchObject({ totalTests: 1, passedTests: 1, passRate: 1, suitePassed: true });
            expect(pass.evidence.report.executionDurationMs).toBeGreaterThan(0);
            expect(pass.evidence.report.durationMs).toBe(pass.evidence.report.executionDurationMs);
            expect(pass.evidence.report.stdout).toContain('"numTotalTests":1');
            await fs.writeFile(testFile, testSource + 'test.skip("skipped contract", () => {}); test.todo("future contract");\n');
            const skipped = await runtime.testHarness.evaluate({ config, required: true });
            expect(skipped.status).toBe('FAIL');
            expect(skipped.evidence.report).toMatchObject({ totalTests: 3, passedTests: 1, skippedTests: 2 });
        } finally {
            await fs.writeFile(path.join(repository, 'src', 'target.ts'), original);
            await fs.writeFile(testFile, testSource);
        }
    }, 90000);

    it('maps a real Jest configuration error to EXECUTION_ERROR, not assertion FAIL', async () => {
        const filename = path.join(repository, 'jest.config.cjs');
        const previous = await fs.readFile(filename, 'utf8');
        try {
            await fs.writeFile(filename, 'module.exports = {testEnvironment: "missing-post-acceptance-environment"};\n');
            const configs = await createTypeScriptOracleConfigs(repository, ['tests/target.test.js']);
            const result = await resolveRuntimeProfile('TYPESCRIPT_JEST').testHarness.evaluate({
                required: true, config: { ...configs.functionalTestOracleConfig, cwd: repository }
            });
            expect(result.status).toBe('EXECUTION_ERROR');
            expect(result.evidence.report.oracleFailed).toBe(true);
            expect(result.evidence.report.suitePassed).toBe(false);
            expect(result.evidence.report.stderr).toContain('Validation Error');
        } finally {
            await fs.writeFile(filename, previous);
        }
    }, 60000);

    it('rejects malformed or contradictory JSON and recognizes runtime-suite errors without inventing test counts', () => {
        const parser = new JestResultParser();
        expect(parser.parse('not JSON')).toBeNull();
        expect(parser.parse('{}')).toBeNull();
        const result = {
            numTotalTests: 1, numPassedTests: 1, numFailedTests: 0, numPendingTests: 0, numTodoTests: 0,
            success: false, testResults: [
                { status: 'passed', message: '', assertionResults: [{ fullName: 'observed pass', status: 'passed', failureMessages: [] }] },
                { status: 'failed', message: 'bootstrap error', assertionResults: [] }
            ]
        };
        expect(parser.parse(JSON.stringify(result))).toMatchObject({ errorTests: 0, executionError: 'bootstrap error' });
        expect(parser.parse(JSON.stringify({ ...result, numTotalTests: 2 }))).toBeNull();
        expect(parser.parse(JSON.stringify({ ...result, success: true, testResults: [] }))).toBeNull();
        expect(runtimeProfileSchema.safeParse('JAVASCRIPT_VITEST').success).toBe(false);
        expect(runtimeProfileSchema.safeParse('TYPESCRIPT_JEST').success).toBe(false);
        expect(runtimeAdapterProfileSchema.safeParse('TYPESCRIPT_JEST').success).toBe(true);
        expect(experimentalRuntimeProfileSchema.safeParse('PYTHON_PYTEST').success).toBe(true);
        expect(experimentalRuntimeProfileSchema.safeParse('JAVA_JUNIT').success).toBe(true);
        expect(experimentalRuntimeProfileSchema.safeParse('TYPESCRIPT_JEST').success).toBe(false);
    });
});

describe('Experimental runtime validation and resilient history', () => {
    let execution: PlannedExecution;
    let autonomousRun: StoredRunV5;
    beforeAll(async () => {
        await fastify.ready();
        execution = await createPlannedExecution({ completions: [pythonFixtureUnresolvedPatch] });
        execution.semgrep.mockResolvedValue({
            oracle: 'SEMGREP', status: 'PASS', required: true, durationMs: 0,
            summary: 'Controlled Semgrep boundary for the Python/pytest runtime fixture.',
            evidence: { findings: [], scannedFiles: ['src/target.js'] }
        });
    }, 60000);
    afterAll(async () => {
        await execution.cleanup();
        await fastify.close();
    });

    it('rejects TypeScript/Jest as an experimental execution runtime before running tools', async () => {
        const response = await fastify.inject({
            method: 'POST', url: '/api/tasks/post-acceptance-ts/execute',
            payload: { ...execution.payload, runtimeProfile: 'TYPESCRIPT_JEST' }
        });
        expect(response.statusCode).toBe(400);
        expect(response.json()).toMatchObject({
            error: 'runtimeProfile must be PYTHON_PYTEST or JAVA_JUNIT.'
        });
        expect(execution.calls().every((count) => count === 0)).toBe(true);
    });

    it('preserves Python/pytest execution and HUMAN finalization without changing the autonomous outcome', async () => {
        const response = await execution.execute('post-acceptance-python');
        expect(response.statusCode).toBe(200);
        const runId: unknown = response.json().runId;
        if (typeof runId !== 'string') throw new Error(`Missing persisted run: ${response.body}`);
        const run = await execution.storage.getRun(runId);
        if (!run || run.schemaVersion !== 5) throw new Error('Missing actual V5 run.');
        autonomousRun = run;
        expect(run.session.autonomousStatus).toBe('UNRESOLVED');
        expect(run.session.iterations.at(-1)?.verification.testReport.failedTests).toBe(1);
        expect(run.experimentProfile.semgrepProfile.configs).toContain('p/owasp-top-ten');
        const approved = await fastify.inject({
            method: 'POST', url: '/api/tasks/post-acceptance-python/approve',
            payload: { repoPath: execution.repository, overrideDiff: `${pythonFixtureRepairPatch}\n` }
        });
        expect(approved.statusCode).toBe(200);
        const finalized = await execution.storage.getRun(runId);
        if (!finalized || finalized.schemaVersion !== 5) throw new Error('Missing finalized V5.');
        expect(finalized.session.autonomousStatus).toBe(run.session.autonomousStatus);
        expect(finalized.session.autonomousRunSucceeded).toBe(false);
        expect(finalized.session.isHumanAugmented).toBe(true);
        expect(finalized.humanFinalization?.verification.find((oracle) =>
            oracle.oracle === 'FUNCTIONAL_TEST')?.status).toBe('PASS');
        expect(execution.test.mock.calls).toHaveLength(2);
        const first = execution.test.mock.calls[0]?.[0].config;
        const second = execution.test.mock.calls[1]?.[0].config;
        expect(second).toEqual(first);
        expect(first?.oracleFiles).toContain('tests/test_target.js');
    }, 120000);

    it('keeps actual V5 plus valid legacy available and exposes the bad legacy explicitly without rewriting files', async () => {
        const legacyId = randomUUID();
        const modelConfig = autonomousRun.experimentProfile.modelConfig;
        const legacy = {
            schemaVersion: 1,
            metadata: { ...autonomousRun.metadata, runId: legacyId, modelName: modelConfig.modelName },
            modelConfig,
            targetSources: { 'src/target.js': 'module.exports = () => false;\n' },
            session: { ...autonomousRun.session, runId: legacyId }
        };
        await fs.writeFile(path.join(execution.artifacts, 'valid-legacy.json'), JSON.stringify(legacy));
        await fs.writeFile(path.join(execution.artifacts, 'bad-legacy.json'), JSON.stringify({
            ...legacy, metadata: { ...legacy.metadata, runId: randomUUID() },
            session: { ...legacy.session, status: 'APPROVED' }
        }));
        const files = await fs.readdir(execution.artifacts);
        const before = await Promise.all(files.map((file) => fs.readFile(path.join(execution.artifacts, file))));
        const listRuns = TelemetryStorage.prototype.listRuns;
        const aggregate = TelemetryStorage.prototype.getAggregatedMetrics;
        jest.spyOn(TelemetryStorage.prototype, 'listRuns').mockImplementation((filters, onError) =>
            listRuns.call(execution.storage, filters, onError));
        jest.spyOn(TelemetryStorage.prototype, 'getAggregatedMetrics').mockImplementation((filters, onError) =>
            aggregate.call(execution.storage, filters, onError));
        const response = await fastify.inject({ method: 'GET', url: '/api/analytics/history?diagnostics=true' });
        expect(response.statusCode).toBe(200);
        expect(response.headers['x-artifact-error-count']).toBe('1');
        expect(response.json().runs).toHaveLength(2);
        expect(response.json().errors).toEqual([{ file: 'bad-legacy.json', message: expect.stringContaining('APPROVED') }]);
        const compatible = await fastify.inject({ method: 'GET', url: '/api/analytics/history' });
        expect(compatible.statusCode).toBe(200);
        expect(compatible.json()).toHaveLength(2);
        const summary = await fastify.inject({ method: 'GET', url: '/api/analytics/summary' });
        expect(summary.statusCode).toBe(200);
        expect(summary.json().totalRuns).toBe(2);
        expect(await Promise.all(files.map((file) => fs.readFile(path.join(execution.artifacts, file))))).toEqual(before);
    });
});
