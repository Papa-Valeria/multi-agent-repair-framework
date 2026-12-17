import {
  afterEach,
  describe,
  expect,
  it,
  jest
} from '@jest/globals';
import { execFile } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { GitManager, type PatchScope } from '../src/git/GitManager.js';
import { parseFileDiffs, validatePatchStructure } from '../src/git/UnifiedDiff.js';
import type { CoderAgent } from '../src/agents/CoderAgent.js';
import type { ReviewerAgent } from '../src/agents/ReviewerAgent.js';
import type { ContextBuilder, InitialContextParams } from '../src/orchestration/ContextBuilder.js';
import { RefinementFSM } from '../src/orchestration/RefinementFSM.js';
import { TelemetryTracker } from '../src/telemetry/TelemetryTracker.js';
import type { OracleResult } from '../src/types/domain.js';
import { PATCH_HASH_V1 } from '../src/types/experimentV5.js';
import type { BuildSyntaxOracle } from '../src/verification/BuildSyntaxOracle.js';
import type { SemgrepEngine } from '../src/verification/SemgrepEngine.js';
import type { TestHarness } from '../src/verification/TestHarness.js';

const execFileAsync = promisify(execFile);
const temporaryDirectories: string[] = [];

const runGit = async (
  repositoryRoot: string,
  args: readonly string[]
): Promise<void> => {
  await execFileAsync('git', [...args], { cwd: repositoryRoot });
};

const createRepository = async (): Promise<string> => {
  const repositoryRoot = await fs.mkdtemp(
    path.join(os.tmpdir(), 'create-scope-runtime-')
  );
  temporaryDirectories.push(repositoryRoot);
  await runGit(repositoryRoot, ['init', '-q']);
  await runGit(repositoryRoot, ['config', 'core.autocrlf', 'false']);
  await runGit(repositoryRoot, ['config', 'user.name', 'Create Scope Test']);
  await runGit(repositoryRoot, ['config', 'user.email', 'create-scope@example.invalid']);
  await fs.mkdir(path.join(repositoryRoot, 'src'), { recursive: true });
  await fs.writeFile(
    path.join(repositoryRoot, 'src', 'allowed.ts'),
    'export const original = true;\n',
    'utf8'
  );
  await runGit(repositoryRoot, ['add', '--', 'src/allowed.ts']);
  await runGit(repositoryRoot, ['commit', '-m', 'Initial fixture']);
  return repositoryRoot;
};

const createScope = (
  targetFiles: readonly string[],
  testFiles: readonly string[] = []
): PatchScope => ({
  category: 'CREATE',
  targetFiles,
  testFiles
});

const createPatch = (
  filePath: string,
  addedLines: readonly string[] = ['export const created = true;'],
  options: {
    readonly gitHeaderPath?: string;
    readonly gitHeaderLine?: string;
    readonly declaredCount?: number;
  } = {}
): string => {
  const normalizedPath = filePath.replaceAll('\\', '/');
  const gitHeaderPath =
    options.gitHeaderPath?.replaceAll('\\', '/') ?? normalizedPath;
  return [
    options.gitHeaderLine ?? `diff --git a/${gitHeaderPath} b/${gitHeaderPath}`,
    'new file mode 100644',
    '--- /dev/null',
    `+++ b/${normalizedPath}`,
    `@@ -0,0 +1,${options.declaredCount ?? addedLines.length} @@`,
    ...addedLines.map((line) => `+${line}`)
  ].join('\n');
};

const pathExists = async (target: string): Promise<boolean> => {
  try {
    await fs.lstat(target);
    return true;
  } catch (error: unknown) {
    const fileError = error as NodeJS.ErrnoException;
    if (fileError.code === 'ENOENT' || fileError.code === 'ENOTDIR') {
      return false;
    }
    throw error;
  }
};

const normalizeContent = (content: string): string =>
  content.replace(/\r\n/g, '\n').trimEnd();

afterEach(async () => {
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      fs.rm(directory, { recursive: true, force: true })
    )
  );
});

describe('CREATE scope runtime', () => {
  it('creates an authorized new file through Git and hashes RAW/APPLIED consistently', async () => {
    const repositoryRoot = await createRepository();
    const manager = new GitManager(repositoryRoot);
    const target = 'src/generated.ts';
    const patch = createPatch(target);
    const validation = validatePatchStructure(patch);
    const applicability = await manager.evaluateApplicabilityWithStructure(
      patch,
      createScope([target.replaceAll('/', '\\')]),
      true
    );

    expect(validation.valid).toBe(true);
    expect(parseFileDiffs(patch)[0]).toMatchObject({
      file: target,
      isNewFile: true
    });
    expect(applicability.structuralViolations).toEqual([]);
    expect(applicability.result.status).toBe('PASS');
    expect(applicability.result.evidence.applyMode).toBe('GIT');
    expect(applicability.result.evidence.patchHash).toBe(PATCH_HASH_V1(patch));

    await manager.applyPatch(
      patch,
      createScope([target.replaceAll('/', '\\')]),
      'GIT'
    );

    expect(
      normalizeContent(await fs.readFile(path.join(repositoryRoot, target), 'utf8'))
    ).toBe('export const created = true;');
    expect(PATCH_HASH_V1(patch)).toMatch(/^[a-f0-9]{64}$/);
  });

  it('creates nested directories only as needed for a valid Git CREATE', async () => {
    const repositoryRoot = await createRepository();
    const manager = new GitManager(repositoryRoot);
    const target = 'src/generated/deep/module.ts';
    const patch = createPatch(target);

    const applicability = await manager.evaluateApplicability(
      patch,
      createScope([target]),
      true
    );

    expect(applicability.status).toBe('PASS');
    expect(applicability.evidence.applyMode).toBe('GIT');
    await manager.applyPatch(patch, createScope([target]), 'GIT');
    expect(
      normalizeContent(await fs.readFile(path.join(repositoryRoot, target), 'utf8'))
    ).toBe('export const created = true;');
  });

  it('supports an authorized nested CREATE through the existing Fuzzy backend', async () => {
    const repositoryRoot = await createRepository();
    const manager = new GitManager(repositoryRoot);
    const target = 'src/fuzzy/new-module.ts';
    const patch = createPatch(target);

    await expect(
      manager.applyPatch(patch, createScope([target]), 'FUZZY')
    ).resolves.toBe('FUZZY');
    expect(
      await fs.readFile(path.join(repositoryRoot, target), 'utf8')
    ).toBe('export const created = true;');
  });

  it('preserves actual path segments named a and b instead of treating them as diff prefixes', async () => {
    const repositoryRoot = await createRepository();
    const gitManager = new GitManager(repositoryRoot);
    const fuzzyManager = new GitManager(repositoryRoot);
    const gitTarget = 'a/generated.ts';
    const fuzzyTarget = 'b/generated.ts';

    await expect(
      gitManager.applyPatch(
        createPatch(gitTarget),
        createScope([gitTarget]),
        'GIT'
      )
    ).resolves.toBe('GIT');
    await expect(
      fuzzyManager.applyPatch(
        createPatch(fuzzyTarget),
        createScope([fuzzyTarget]),
        'FUZZY'
      )
    ).resolves.toBe('FUZZY');
    expect(await pathExists(path.join(repositoryRoot, gitTarget))).toBe(true);
    expect(await pathExists(path.join(repositoryRoot, fuzzyTarget))).toBe(true);
    expect(await pathExists(path.join(repositoryRoot, 'generated.ts'))).toBe(false);
  });

  it('rejects CREATE outside the exact target allow-list without side effects', async () => {
    const repositoryRoot = await createRepository();
    const manager = new GitManager(repositoryRoot);
    const allowed = 'src/allowed-new.ts';
    const surprise = 'src/surprise.ts';
    const patch = createPatch(surprise);
    const applicability = await manager.evaluateApplicability(
      patch,
      createScope([allowed]),
      true
    );

    expect(applicability.status).toBe('FAIL');
    expect(applicability.evidence.applyMode).toBe('NOT_APPLICABLE');
    await expect(
      manager.applyPatch(patch, createScope([allowed]), 'GIT')
    ).rejects.toThrow('CREATE non può modificare o creare file non dichiarati come target');
    expect(await pathExists(path.join(repositoryRoot, surprise))).toBe(false);
    expect(await fs.readFile(path.join(repositoryRoot, 'src/allowed.ts'), 'utf8'))
      .toBe('export const original = true;\n');
  });

  it.each([
    ['parent traversal', '../outside.ts'],
    ['nested traversal', 'src/../../outside.ts'],
    ['absolute path', path.join(os.tmpdir(), 'outside-create-scope.ts')]
  ])('rejects %s and leaves the target absent', async (_label, target) => {
    const repositoryRoot = await createRepository();
    const manager = new GitManager(repositoryRoot);
    const patch = createPatch(target);
    const applicability = await manager.evaluateApplicability(
      patch,
      createScope([target]),
      true
    );

    expect(applicability.status).toBe('FAIL');
    expect(applicability.evidence.applyMode).toBe('NOT_APPLICABLE');
    expect(await pathExists(path.resolve(repositoryRoot, target))).toBe(false);
  });

  it('rejects a discordant Git header instead of applying the new-file header target', async () => {
    const repositoryRoot = await createRepository();
    const manager = new GitManager(repositoryRoot);
    const target = 'src/allowed-new.ts';
    const patch = createPatch(target, ['export const created = true;'], {
      gitHeaderPath: 'src/other.ts'
    });
    const applicability = await manager.evaluateApplicability(
      patch,
      createScope([target]),
      true
    );

    expect(applicability.status).toBe('FAIL');
    expect(applicability.evidence.applyMode).toBe('NOT_APPLICABLE');
    expect(await pathExists(path.join(repositoryRoot, target))).toBe(false);
    expect(await pathExists(path.join(repositoryRoot, 'src/other.ts'))).toBe(false);
  });

  it('accepts Git-quoted metadata paths when they identify the authorized CREATE target', async () => {
    const repositoryRoot = await createRepository();
    const manager = new GitManager(repositoryRoot);
    const target = 'src/generated file.ts';
    const patch = createPatch(target, ['export const created = true;'], {
      gitHeaderLine:
        'diff --git "a/src/generated file.ts" "b/src/generated file.ts"'
    });

    const applicability = await manager.evaluateApplicability(
      patch,
      createScope([target]),
      true
    );
    expect(applicability.status).toBe('PASS');
    expect(applicability.evidence.applyMode).toBe('GIT');
    await manager.applyPatch(patch, createScope([target]), 'GIT');
    expect(await pathExists(path.join(repositoryRoot, target))).toBe(true);
  });

  it('decodes Git octal-quoted UTF-8 paths before matching CREATE scope', async () => {
    const repositoryRoot = await createRepository();
    const manager = new GitManager(repositoryRoot);
    const target = 'src/café.ts';
    const patch = createPatch(target, ['export const created = true;'], {
      gitHeaderLine:
        'diff --git "a/src/caf\\303\\251.ts" "b/src/caf\\303\\251.ts"'
    });

    const applicability = await manager.evaluateApplicability(
      patch,
      createScope([target]),
      true
    );
    expect(applicability.status).toBe('PASS');
    await manager.applyPatch(patch, createScope([target]), 'GIT');
    expect(await pathExists(path.join(repositoryRoot, target))).toBe(true);
  });

  it('rejects an out-of-scope CREATE in a mixed multi-file patch', async () => {
    const repositoryRoot = await createRepository();
    const manager = new GitManager(repositoryRoot);
    const allowed = 'src/allowed.ts';
    const patch = [
      'diff --git a/src/allowed.ts b/src/allowed.ts',
      '--- a/src/allowed.ts',
      '+++ b/src/allowed.ts',
      '@@ -1 +1 @@',
      '-export const original = true;',
      '+export const original = false;',
      createPatch('src/surprise.ts')
    ].join('\n');
    const applicability = await manager.evaluateApplicability(
      patch,
      createScope([allowed]),
      true
    );

    expect(applicability.status).toBe('FAIL');
    await expect(
      manager.applyPatch(patch, createScope([allowed]), 'GIT')
    ).rejects.toThrow();
    expect(await fs.readFile(path.join(repositoryRoot, allowed), 'utf8'))
      .toBe('export const original = true;\n');
    expect(await pathExists(path.join(repositoryRoot, 'src/surprise.ts'))).toBe(false);
  });

  it('rejects malformed CREATE structure before applicability can pass or a file can be applied', async () => {
    const repositoryRoot = await createRepository();
    const manager = new GitManager(repositoryRoot);
    const target = 'src/malformed.ts';
    const patch = createPatch(target, ['export const value = 1;', 'export const next = 2;'], {
      declaredCount: 3
    });

    const evaluated = await manager.evaluateApplicabilityWithStructure(
      patch,
      createScope([target]),
      true
    );

    expect(evaluated.structuralViolations.map((violation) => violation.code))
      .toContain('HUNK_COUNT_MISMATCH');
    expect(evaluated.result.status).toBe('FAIL');
    await expect(
      manager.applyPatch(patch, createScope([target]), 'GIT')
    ).rejects.toThrow('validazione strutturale');
    expect(await pathExists(path.join(repositoryRoot, target))).toBe(false);
  });

  it('normalizes CREATE hunk counts, rechecks applicability, and applies the normalized patch', async () => {
    const repositoryRoot = await createRepository();
    const manager = new GitManager(repositoryRoot);
    const target = 'src/normalized.ts';
    const rawPatch = createPatch(
      target,
      ['export const first = 1;', 'export const second = 2;'],
      { declaredCount: 3 }
    );
    const rawEvaluation = await manager.evaluateApplicability(
      rawPatch,
      createScope([target]),
      true
    );

    expect(rawEvaluation.status).toBe('FAIL');
    const normalized = await manager.normalizeRejectedPatch(
      rawPatch,
      createScope([target])
    );
    expect(normalized).not.toBeNull();
    expect(normalized).not.toBe(rawPatch);

    const normalizedEvaluation = await manager.evaluateApplicabilityWithStructure(
      normalized!,
      createScope([target]),
      true
    );
    expect(normalizedEvaluation.result.status).toBe('PASS');
    expect(normalizedEvaluation.result.evidence.applyMode).toBe('GIT');
    expect(PATCH_HASH_V1(normalized!)).not.toBe(PATCH_HASH_V1(rawPatch));
    await manager.applyPatch(normalized!, createScope([target]), 'GIT');
    expect(
      normalizeContent(await fs.readFile(path.join(repositoryRoot, target), 'utf8'))
    ).toBe('export const first = 1;\nexport const second = 2;');
  });

  it('rejects CREATE through an external symlink for Git and leaves the external path untouched', async () => {
    const repositoryRoot = await createRepository();
    const outsideDirectory = await fs.mkdtemp(
      path.join(os.tmpdir(), 'create-scope-outside-')
    );
    temporaryDirectories.push(outsideDirectory);
    await fs.symlink(
      outsideDirectory,
      path.join(repositoryRoot, 'external-link'),
      process.platform === 'win32' ? 'junction' : 'dir'
    );

    const manager = new GitManager(repositoryRoot);
    const target = 'external-link/new.ts';
    const patch = createPatch(target);
    const applicability = await manager.evaluateApplicability(
      patch,
      createScope([target]),
      true
    );

    expect(applicability.status).toBe('FAIL');
    await expect(
      manager.applyPatch(patch, createScope([target]), 'GIT')
    ).rejects.toThrow();
    expect(await pathExists(path.join(outsideDirectory, 'new.ts'))).toBe(false);
  });

  it('does not overwrite an existing file mislabeled as a new-file patch', async () => {
    const repositoryRoot = await createRepository();
    const manager = new GitManager(repositoryRoot);
    const target = 'src/allowed.ts';
    const patch = createPatch(target, ['export const replaced = false;']);
    const applicability = await manager.evaluateApplicability(
      patch,
      createScope([target]),
      true
    );

    expect(applicability.status).toBe('FAIL');
    expect(await fs.readFile(path.join(repositoryRoot, target), 'utf8'))
      .toBe('export const original = true;\n');
  });

  it('leaves no created file when Fuzzy application fails', async () => {
    const repositoryRoot = await createRepository();
    const target = 'src/failure.ts';
    const manager = new GitManager(repositoryRoot, async () => {
      throw new Error('controlled write failure');
    });
    const patch = createPatch(target);

    await expect(
      manager.applyPatch(patch, createScope([target]), 'FUZZY')
    ).rejects.toThrow('La patch risultava applicabile in modalità FUZZY');
    expect(await pathExists(path.join(repositoryRoot, target))).toBe(false);
  });

  it('rolls back a successfully created untracked file to the initial clean state', async () => {
    const repositoryRoot = await createRepository();
    const manager = new GitManager(repositoryRoot);
    const initialHead = await manager.getHead();
    const target = 'src/rollback-created.ts';
    const patch = createPatch(target);

    await manager.applyPatch(patch, createScope([target]), 'GIT');
    expect(await pathExists(path.join(repositoryRoot, target))).toBe(true);

    const rollback = await manager.rollback(initialHead);
    expect(rollback.status).toBe('SUCCESS');
    expect(await pathExists(path.join(repositoryRoot, target))).toBe(false);
    expect(await manager.getWorkingTreeStatus()).toBe('');
  });

  it('rolls back a created file after the real FSM observes a verification failure', async () => {
    const repositoryRoot = await createRepository();
    const manager = new GitManager(repositoryRoot);
    const target = 'src/verification-failure.ts';
    const patch = createPatch(target);
    const params: InitialContextParams = {
      issueSpec: 'Create a generated source file.',
      targetFiles: [target],
      testFiles: [],
      category: 'CREATE'
    };
    const generatePatch = jest.fn(async () => patch);
    const coder = {
      generatePatch
    } as unknown as CoderAgent;
    const buildSyntaxOracle = {
      evaluate: async (): Promise<OracleResult<'BUILD_SYNTAX'>> => ({
        oracle: 'BUILD_SYNTAX',
        status: 'FAIL',
        required: true,
        durationMs: 1,
        summary: 'Controlled build failure.',
        evidence: {
          command: 'tsc',
          args: [],
          cwd: repositoryRoot,
          timeoutMs: 5_000,
          envAllowList: [],
          exitCode: 1,
          timedOut: false,
          stdout: '',
          stderr: 'controlled',
          stdoutTruncated: false,
          stderrTruncated: false
        }
      })
    } as unknown as BuildSyntaxOracle;
    const fsm = new RefinementFSM(
      'create-verification-rollback',
      manager,
      {} as SemgrepEngine,
      {} as TestHarness,
      buildSyntaxOracle,
      coder,
      {} as ReviewerAgent,
      {
        buildInitialPayload: async () => 'create payload'
      } as unknown as ContextBuilder,
      new TelemetryTracker(),
      { maxIterations: 1, maxTechnicalAttempts: 1 }
    );

    const result = await fsm.runLoop(params);
    const provenance = fsm.getPatchProvenances()[0];

    expect(generatePatch).toHaveBeenCalledTimes(1);
    expect(provenance).toMatchObject({
      rawPatch: patch,
      appliedPatch: patch,
      appliedPatchHash: PATCH_HASH_V1(patch),
      finalAutonomousVerifiedPatchHash: null
    });
    expect(result.iterations[0]?.technicalAttempts).toBe(1);
    expect(result.rollbackResult?.status).toBe('SUCCESS');
    expect(await pathExists(path.join(repositoryRoot, target))).toBe(false);
    expect(await manager.getWorkingTreeStatus()).toBe('');
  });
});
