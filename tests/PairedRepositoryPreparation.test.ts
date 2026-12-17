import { afterEach, describe, expect, it, jest } from '@jest/globals';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import {
  preparePairedRepositories,
  type PairedRepositoryPreparationInput,
  type PreparedPairedRepositories
} from '../src/experiments/PairedRepositoryPreparation.js';
import { acquireRepositoryGate } from '../src/git/RepositoryQuarantine.js';

const temporaryDirectories: string[] = [];
const preparations: PreparedPairedRepositories[] = [];
const gates: Array<Awaited<ReturnType<typeof acquireRepositoryGate>>> = [];
jest.setTimeout(180_000);

const runGit = (
  repositoryPath: string,
  args: readonly string[]
): string => execFileSync('git', ['-C', repositoryPath, ...args], {
  encoding: 'utf8',
  stdio: ['ignore', 'pipe', 'pipe']
}).trim();

const createRepository = async (includeTarget = true): Promise<string> => {
  const repositoryPath = await fs.mkdtemp(path.join(os.tmpdir(), 'paired-preparation-source-'));
  temporaryDirectories.push(repositoryPath);
  runGit(repositoryPath, ['init', '--quiet']);
  runGit(repositoryPath, ['config', 'core.autocrlf', 'false']);
  runGit(repositoryPath, ['config', 'user.name', 'Paired preparation test']);
  runGit(repositoryPath, ['config', 'user.email', 'paired-preparation@example.invalid']);

  await fs.mkdir(path.join(repositoryPath, 'tests'), { recursive: true });
  await fs.mkdir(path.join(repositoryPath, 'fixtures'), { recursive: true });
  await fs.writeFile(path.join(repositoryPath, '.gitignore'), 'build/\n', 'utf8');
  if (includeTarget) {
    await fs.mkdir(path.join(repositoryPath, 'src'), { recursive: true });
    await fs.writeFile(
      path.join(repositoryPath, 'src', 'target.ts'),
      Buffer.from('export const target = "source";\r\n')
    );
  }
  await fs.writeFile(
    path.join(repositoryPath, 'tests', 'authoritative.test.ts'),
    Buffer.from('test("authoritative", () => {});\r\n')
  );
  await fs.writeFile(
    path.join(repositoryPath, 'fixtures', 'input.json'),
    Buffer.from('{"fixture":true}\r\n')
  );
  runGit(repositoryPath, ['add', '--all']);
  runGit(repositoryPath, ['commit', '--quiet', '-m', 'Initial source fixture']);

  await fs.mkdir(path.join(repositoryPath, 'build'), { recursive: true });
  await fs.writeFile(path.join(repositoryPath, 'build', 'generated.tmp'), 'generated');
  return repositoryPath;
};

const inputFor = (sourceRepository: string): PairedRepositoryPreparationInput => ({
  sourceRepository,
  category: 'REPAIR',
  issueSpec: 'Repair the fixture behavior.',
  targetFiles: ['src/target.ts'],
  testFiles: ['tests/authoritative.test.ts'],
  fixtureFiles: ['fixtures/input.json']
});

const exists = async (target: string): Promise<boolean> => {
  try {
    await fs.lstat(target);
    return true;
  } catch (error: unknown) {
    const fileError = error as NodeJS.ErrnoException;
    if (fileError.code === 'ENOENT' || fileError.code === 'ENOTDIR') return false;
    throw error;
  }
};

afterEach(async () => {
  await Promise.all(preparations.splice(0).map((prepared) => prepared.cleanup()));
  await Promise.all(gates.splice(0).map((gate) => gate.release()));
  await Promise.all(
    temporaryDirectories.splice(0).map((directory) =>
      fs.rm(directory, { recursive: true, force: true })
    )
  );
});

describe('paired repository preparation', () => {
  it('creates independent byte-identical copies and only cleans up its owned copies', async () => {
    const sourceRepository = await createRepository();
    const initialHead = runGit(sourceRepository, ['rev-parse', 'HEAD']);
    const sourceTarget = await fs.readFile(path.join(sourceRepository, 'src', 'target.ts'));
    const sourceTest = await fs.readFile(path.join(sourceRepository, 'tests', 'authoritative.test.ts'));
    const prepared = await preparePairedRepositories(inputFor(sourceRepository));
    preparations.push(prepared);

    expect(prepared.snapshot.initialHead).toBe(initialHead);
    expect(prepared.snapshot.fixtureIdentity).toMatch(/^[a-f0-9]{64}$/);
    expect(prepared.baseline.head).toBe(initialHead);
    expect(prepared.multiAgent.head).toBe(initialHead);
    expect(prepared.baseline.repositoryPath).not.toBe(prepared.multiAgent.repositoryPath);
    expect(prepared.baseline.gitDirectory).not.toBe(prepared.multiAgent.gitDirectory);
    expect(runGit(prepared.baseline.repositoryPath, ['remote'])).toBe('');
    expect(runGit(prepared.multiAgent.repositoryPath, ['remote'])).toBe('');
    expect(await fs.readFile(path.join(prepared.baseline.repositoryPath, 'src', 'target.ts'))).toEqual(sourceTarget);
    expect(await fs.readFile(path.join(prepared.multiAgent.repositoryPath, 'src', 'target.ts'))).toEqual(sourceTarget);
    expect(await fs.readFile(path.join(prepared.baseline.repositoryPath, 'tests', 'authoritative.test.ts'))).toEqual(sourceTest);
    expect(await fs.readFile(path.join(prepared.multiAgent.repositoryPath, 'tests', 'authoritative.test.ts'))).toEqual(sourceTest);
    expect(await exists(path.join(prepared.baseline.repositoryPath, 'build', 'generated.tmp'))).toBe(false);
    expect(await exists(path.join(prepared.multiAgent.repositoryPath, 'build', 'generated.tmp'))).toBe(false);
    expect(runGit(sourceRepository, ['rev-parse', 'HEAD'])).toBe(initialHead);
    expect(runGit(sourceRepository, ['status', '--porcelain'])).toBe('');

    const ownedRoot = path.dirname(prepared.baseline.repositoryPath);
    const unrelatedFile = path.join(ownedRoot, 'leave-this-file-alone');
    await fs.writeFile(unrelatedFile, 'preserve');
    await expect(prepared.cleanup()).rejects.toBeDefined();
    expect(await fs.readFile(unrelatedFile, 'utf8')).toBe('preserve');
    expect(await exists(prepared.baseline.repositoryPath)).toBe(false);
    expect(await exists(prepared.multiAgent.repositoryPath)).toBe(false);
    await fs.rm(unrelatedFile);
    await prepared.cleanup();
    expect(await exists(sourceRepository)).toBe(true);
  }, 90_000);

  it('allows an absent CREATE target and preserves its absence in both copies', async () => {
    const sourceRepository = await createRepository(false);
    const prepared = await preparePairedRepositories({
      ...inputFor(sourceRepository),
      category: 'CREATE',
      targetFiles: ['src/new-target.ts']
    });
    preparations.push(prepared);

    expect(prepared.baseline.head).toBe(prepared.snapshot.initialHead);
    expect(prepared.multiAgent.head).toBe(prepared.snapshot.initialHead);
    expect(await exists(path.join(prepared.baseline.repositoryPath, 'src', 'new-target.ts'))).toBe(false);
    expect(await exists(path.join(prepared.multiAgent.repositoryPath, 'src', 'new-target.ts'))).toBe(false);
  }, 90_000);

  it('rejects a dirty source and releases the gate without changing the source', async () => {
    const sourceRepository = await createRepository();
    const dirtyFile = path.join(sourceRepository, 'untracked.txt');
    await fs.writeFile(dirtyFile, 'user data');

    await expect(preparePairedRepositories(inputFor(sourceRepository))).rejects.toThrow(/clean/i);
    expect(await fs.readFile(dirtyFile, 'utf8')).toBe('user data');

    const gate = await acquireRepositoryGate(sourceRepository, 'INIT');
    gates.push(gate);
    expect(await fs.readFile(dirtyFile, 'utf8')).toBe('user data');
  }, 90_000);

  it('rejects an already quarantined source', async () => {
    const sourceRepository = await createRepository();
    const gate = await acquireRepositoryGate(sourceRepository, 'EXECUTE');
    gates.push(gate);
    await gate.quarantine();

    await expect(preparePairedRepositories(inputFor(sourceRepository))).rejects.toMatchObject({
      statusCode: 409
    });
  }, 90_000);
});
