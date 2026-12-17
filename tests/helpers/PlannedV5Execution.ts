import { jest } from '@jest/globals';
import { execFile } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { CoderAgent } from '../../src/agents/CoderAgent.js';
import { ReviewerAgent } from '../../src/agents/ReviewerAgent.js';
import { GitManager } from '../../src/git/GitManager.js';
import { RefinementFSM } from '../../src/orchestration/RefinementFSM.js';
import { fastify } from '../../src/server/app.js';
import { TelemetryStorage, type StoredRunV5SaveContext } from '../../src/telemetry/TelemetryStorage.js';
import type { ExperimentMode } from '../../src/types/analytics.js';
import type { WorkbenchSessionState } from '../../src/types/domain.js';
import { BUILD_MANIFEST_PREFIX } from '../../src/verification/BuildEvidence.js';
import { BuildSyntaxOracle } from '../../src/verification/BuildSyntaxOracle.js';
import { SemgrepEngine } from '../../src/verification/SemgrepEngine.js';
import { TestHarness } from '../../src/verification/TestHarness.js';

export { fastify };

const exec = promisify(execFile);
export const originalSource = 'module.exports = () => false;\n';
export const verifiedSource = 'module.exports = () => true;\n';
export const targetFile = 'src/target.js';

export const repairPatch = (replacement = 'true') => [
    '--- a/src/target.js',
    '+++ b/src/target.js',
    '@@ -1 +1 @@',
    '-module.exports = () => false;',
    `+module.exports = () => ${replacement};`
].join('\n');

export const createPatch = [
    'diff --git a/src/generated.js b/src/generated.js',
    'new file mode 100644',
    '--- /dev/null',
    '+++ b/src/generated.js',
    '@@ -0,0 +1 @@',
    '+module.exports = () => true;'
].join('\n');

export const reviewerResponse = JSON.stringify({
    rootCauseSummary: 'The production function still returns a false value.',
    targetRemediations: [{
        file: targetFile,
        lineRange: { start: 1, end: 1 },
        rootCause: 'The implementation returns the wrong boolean.',
        mandatoryCorrection: 'Return the boolean true from the production function.'
    }]
});

interface Options {
    readonly category?: 'REPAIR' | 'CREATE';
    readonly mode?: ExperimentMode;
    readonly completions?: readonly (string | Error)[];
    readonly tokensAvailable?: boolean;
    readonly maxIterations?: number;
    readonly maxTechnicalAttempts?: number;
}

export async function createPlannedExecution(options: Options = {}) {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), 'phase8-closure-'));
    const repository = path.join(root, 'repository');
    const artifacts = path.join(root, 'artifacts');
    const category = options.category ?? 'REPAIR';
    const selectedTarget = category === 'CREATE' ? 'src/generated.js' : targetFile;
    await fs.mkdir(path.join(repository, 'src'), { recursive: true });
    await fs.mkdir(path.join(repository, 'tests'));
    await fs.mkdir(artifacts);
    if (category === 'REPAIR') {
        await fs.writeFile(path.join(repository, targetFile), originalSource);
    }
    const testSource = [
        `const target = require("../${selectedTarget}");`,
        'const passed = target() === true;',
        'console.log(passed ? "1 passed in 0.01s" : "1 failed in 0.01s");',
        'process.exit(passed ? 0 : 1);'
    ].join('\n');
    await fs.writeFile(path.join(repository, 'tests', 'test_target.js'), testSource);
    const git = (...args: string[]) => exec('git', args, { cwd: repository });
    await git('init');
    await git('config', 'user.name', 'Phase 8 Integration');
    await git('config', 'user.email', 'phase8@example.invalid');
    await git('config', 'core.autocrlf', 'false');
    await git('add', '.');
    await git('commit', '-m', 'Initial integration fixture');

    const storage = new TelemetryStorage(artifacts);
    const saveRun = TelemetryStorage.prototype.saveRun;
    const updateRun = TelemetryStorage.prototype.updateRun;
    const inputs: { session: WorkbenchSessionState; context: StoredRunV5SaveContext }[] = [];
    const save = jest.spyOn(TelemetryStorage.prototype, 'saveRun')
        .mockImplementation(async (session, context) => {
            inputs.push({ session, context });
            return saveRun.call(storage, session, context);
        });
    const update = jest.spyOn(TelemetryStorage.prototype, 'updateRun')
        .mockImplementation((id, session, human) => updateRun.call(storage, id, session, human));
    const legacy = jest.spyOn(TelemetryStorage.prototype, 'saveLegacyRun');
    const remaining = [...(options.completions ?? [
        category === 'CREATE' ? createPatch : repairPatch()
    ])];
    const network = jest.spyOn(globalThis, 'fetch').mockImplementation(async (_input, init) => {
        if (init?.method !== 'POST') {
            return Response.json({ data: [{ id: 'closure-model' }] });
        }
        const content = remaining.shift();
        if (content === undefined) {
            throw new Error('Unconfigured model completion in the integration fixture.');
        }
        if (content instanceof Error) throw content;
        return Response.json({
            choices: [{ message: { content } }],
            ...(options.tokensAvailable === false ? {} : {
                usage: { prompt_tokens: 0, completion_tokens: 0 }
            })
        });
    });
    const coder = jest.spyOn(CoderAgent.prototype, 'generatePatch');
    const reviewer = jest.spyOn(ReviewerAgent.prototype, 'review');
    const normalize = jest.spyOn(GitManager.prototype, 'normalizeRejectedPatch');
    const applicability = jest.spyOn(GitManager.prototype, 'evaluateApplicability');
    const gate = jest.spyOn(GitManager.prototype, 'evaluateApplicabilityWithStructure');
    const apply = jest.spyOn(GitManager.prototype, 'applyPatch');
    const rollback = jest.spyOn(GitManager.prototype, 'rollback');
    const build = jest.spyOn(BuildSyntaxOracle.prototype, 'evaluate');
    const semgrep = jest.spyOn(SemgrepEngine.prototype, 'evaluate').mockResolvedValue({
        oracle: 'SEMGREP',
        status: 'PASS',
        required: true,
        durationMs: 0,
        summary: 'Controlled Semgrep result; execution observed with duration zero.',
        evidence: { findings: [], scannedFiles: [selectedTarget] }
    });
    const test = jest.spyOn(TestHarness.prototype, 'evaluate');
    const records = jest.spyOn(RefinementFSM.prototype, 'getV5RuntimeRecords');
    const replication = jest.spyOn(RefinementFSM.prototype, 'getReplicationIdentity');
    const compiler = [
        'const fs = require("node:fs");',
        'const files = process.argv.slice(1);',
        'for (const file of files) new Function(fs.readFileSync(file, "utf8"));',
        `console.log(${JSON.stringify(BUILD_MANIFEST_PREFIX)} + JSON.stringify({files}));`
    ].join('\n');
    const payload = {
        repoPath: repository,
        issueSpec: 'Return true from the production function.',
        targetFiles: [selectedTarget],
        testFiles: ['tests/test_target.js'],
        category,
        executionMode: options.mode ?? 'BASELINE',
        modelConfig: {
            apiBaseUrl: 'http://127.0.0.1:11434/v1',
            modelIdentifier: 'closure-model',
            seed: 1, temperature: 0, topP: 1, inferenceTimeoutMs: 5_000
        },
        buildOracleConfig: {
            command: process.execPath,
            args: ['-e', compiler, selectedTarget],
            timeoutMs: 5_000, envAllowList: []
        },
        functionalTestOracleConfig: {
            command: process.execPath,
            args: [],
            cwd: '.',
            timeoutMs: 5_000,
            oracleFiles: ['tests/test_target.js'],
            envAllowList: [],
            expectedExitPolicy: {
                passExitCodes: [0], failExitCodes: [1], executionErrorExitCodes: []
            },
            allowImplicitDiscovery: false
        },
        experimentLimits: {
            maxIterations: options.maxIterations ?? 1,
            maxTechnicalAttempts: options.maxTechnicalAttempts ?? 1
        }
    };
    const calls = () => [
        network, coder, reviewer, normalize, applicability, gate, apply,
        rollback, build, semgrep, test, records, replication
    ].map((spy) => spy.mock.calls.length);
    return {
        root, repository, artifacts, storage, payload, inputs, remaining,
        save, update, legacy, coder, reviewer, normalize, applicability, gate, apply,
        rollback, build, semgrep, test, records, replication, calls, git,
        execute: (taskId = 'closure-task') => fastify.inject({
            method: 'POST', url: `/api/tasks/${taskId}/execute`, payload
        }),
        persist: (
            session: WorkbenchSessionState,
            context: StoredRunV5SaveContext,
            destination = storage
        ) => saveRun.call(destination, session, context),
        finalize: (
            runId: string,
            session: WorkbenchSessionState,
            destination = storage,
            human?: Parameters<typeof updateRun>[2]
        ) => updateRun.call(destination, runId, session, human),
        cleanup: async () => {
            jest.restoreAllMocks();
            await fs.rm(root, { recursive: true, force: true });
        }
    };
}

export type PlannedExecution = Awaited<ReturnType<typeof createPlannedExecution>>;
