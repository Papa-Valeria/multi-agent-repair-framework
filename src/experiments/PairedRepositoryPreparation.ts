import { execFile } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  lstat,
  mkdir,
  mkdtemp,
  readFile,
  readlink,
  realpath,
  rmdir,
  rm,
  writeFile
} from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { createFixtureIdentity } from './FixtureIdentity.js';
import { GitManager } from '../git/GitManager.js';
import { acquireRepositoryGate } from '../git/RepositoryQuarantine.js';
import { resolveRepositoryPath } from '../security/RepositoryPathPolicy.js';
import type { ExperimentCategory } from '../types/analytics.js';

const execFileAsync = promisify(execFile);
const MAX_GIT_OUTPUT_BYTES = 64 * 1024 * 1024;
const SOURCE_CONFIG_KEYS = [
  'core.autocrlf',
  'core.eol',
  'core.symlinks',
  'core.filemode',
  'core.attributesFile'
] as const;

export interface PairedRepositoryPreparationInput {
  readonly sourceRepository: string;
  readonly category: ExperimentCategory;
  readonly issueSpec: string;
  readonly targetFiles: readonly string[];
  readonly testFiles: readonly string[];
  readonly fixtureFiles: readonly string[];
}

export interface RepositoryFileSnapshot {
  readonly path: string;
  readonly kind: 'FILE' | 'SYMLINK';
  readonly byteLength: number;
  readonly sha256: string;
}

export interface PreparedRepositoryCopy {
  readonly repositoryPath: string;
  readonly gitDirectory: string;
  readonly head: string;
}

export interface PairedRepositorySnapshot {
  readonly initialHead: string;
  readonly fixtureIdentity: string;
  readonly trackedFiles: readonly RepositoryFileSnapshot[];
}

export interface PreparedPairedRepositories {
  readonly sourceRepository: string;
  readonly snapshot: PairedRepositorySnapshot;
  readonly baseline: PreparedRepositoryCopy;
  readonly multiAgent: PreparedRepositoryCopy;
  cleanup(): Promise<void>;
}

interface TrackedEntry {
  readonly path: string;
  readonly mode: string;
}

interface ReadRepositoryFile {
  readonly kind: RepositoryFileSnapshot['kind'];
  readonly bytes: Buffer;
}

const runGit = async (
  repositoryPath: string,
  args: readonly string[],
  env: NodeJS.ProcessEnv = process.env
): Promise<string> => {
  const { stdout } = await execFileAsync(
    'git',
    ['-C', repositoryPath, ...args],
    {
      encoding: 'utf8',
      env,
      maxBuffer: MAX_GIT_OUTPUT_BYTES,
      windowsHide: true
    }
  );
  return stdout;
};

const runGitClone = async (
  sourceRepository: string,
  destination: string,
  env: NodeJS.ProcessEnv
): Promise<void> => {
  await execFileAsync(
    'git',
    ['clone', '--quiet', '--no-hardlinks', '--no-checkout', sourceRepository, destination],
    {
      cwd: path.dirname(destination),
      encoding: 'utf8',
      env,
      maxBuffer: MAX_GIT_OUTPUT_BYTES,
      windowsHide: true
    }
  );
};

const listTrackedEntries = async (
  repositoryPath: string,
  env: NodeJS.ProcessEnv = process.env
): Promise<readonly TrackedEntry[]> => {
  const output = await runGit(repositoryPath, ['ls-files', '--stage', '-z'], env);
  const entries = output
    .split('\0')
    .filter((entry) => entry.length > 0)
    .map((entry) => {
      const tabIndex = entry.indexOf('\t');
      if (tabIndex < 0) {
        throw new Error('Git returned an invalid tracked-file entry.');
      }

      const metadata = entry.slice(0, tabIndex).split(' ');
      const filePath = entry.slice(tabIndex + 1);
      const [mode, , stage] = metadata;
      if (metadata.length !== 3 || mode === undefined || filePath.length === 0 || stage !== '0') {
        throw new Error('The source repository contains an unsupported Git index entry.');
      }
      if (mode === '160000') {
        throw new Error('Paired preparation does not support Git submodules.');
      }

      return Object.freeze({ path: filePath, mode });
    })
    .sort((left, right) => left.path.localeCompare(right.path));

  return Object.freeze(entries);
};

const normalizePathKey = (filePath: string): string =>
  process.platform === 'win32' ? filePath.toLowerCase() : filePath;

const resolveTrackedFixturePath = async (
  repositoryPath: string,
  filePath: string,
  trackedPaths: ReadonlyMap<string, string>,
  allowMissing: boolean
): Promise<{ relativePath: string; absolutePath: string; tracked: boolean }> => {
  const resolved = await resolveRepositoryPath({
    repositoryRoot: repositoryPath,
    relativePath: filePath,
    allowMissing
  });
  const trackedPath = trackedPaths.get(normalizePathKey(resolved.relativePath));
  if (trackedPath === undefined && !allowMissing) {
    throw new Error(`Fixture file is not tracked by Git: ${resolved.relativePath}`);
  }
  return {
    relativePath: trackedPath ?? resolved.relativePath,
    absolutePath: resolved.absolutePath,
    tracked: trackedPath !== undefined
  };
};

const readRepositoryFile = async (
  repositoryPath: string,
  relativePath: string
): Promise<ReadRepositoryFile> => {
  const resolved = await resolveRepositoryPath({
    repositoryRoot: repositoryPath,
    relativePath
  });
  const metadata = await lstat(resolved.absolutePath);

  if (metadata.isSymbolicLink()) {
    return {
      kind: 'SYMLINK',
      bytes: Buffer.from(await readlink(resolved.absolutePath), 'utf8')
    };
  }
  if (!metadata.isFile()) {
    throw new Error(`Tracked repository entry is not a regular file: ${relativePath}`);
  }
  return {
    kind: 'FILE',
    bytes: await readFile(resolved.absolutePath)
  };
};

const snapshotFile = (
  filePath: string,
  file: ReadRepositoryFile
): RepositoryFileSnapshot => Object.freeze({
  path: filePath,
  kind: file.kind,
  byteLength: file.bytes.byteLength,
  sha256: createHash('sha256').update(file.bytes).digest('hex')
});

const captureTrackedSnapshot = async (
  repositoryPath: string,
  entries: readonly TrackedEntry[]
): Promise<readonly RepositoryFileSnapshot[]> => {
  const snapshot: RepositoryFileSnapshot[] = [];
  for (const entry of entries) {
    snapshot.push(snapshotFile(entry.path, await readRepositoryFile(repositoryPath, entry.path)));
  }
  return Object.freeze(snapshot);
};

const assertCopyMatchesSnapshot = async (
  sourceRepository: string,
  copyRepository: string,
  sourceEntries: readonly TrackedEntry[],
  expectedSnapshot: readonly RepositoryFileSnapshot[],
  env: NodeJS.ProcessEnv
): Promise<void> => {
  const copyEntries = await listTrackedEntries(copyRepository, env);
  if (JSON.stringify(copyEntries) !== JSON.stringify(sourceEntries)) {
    throw new Error('Prepared repository does not have the same tracked paths and modes as its source.');
  }

  for (let index = 0; index < sourceEntries.length; index += 1) {
    const sourceEntry = sourceEntries[index];
    const expected = expectedSnapshot[index];
    if (sourceEntry === undefined || expected === undefined) {
      throw new Error('The source snapshot is incomplete.');
    }

    const [sourceFile, copyFile] = await Promise.all([
      readRepositoryFile(sourceRepository, sourceEntry.path),
      readRepositoryFile(copyRepository, sourceEntry.path)
    ]);
    const actual = snapshotFile(sourceEntry.path, copyFile);
    if (
      sourceFile.kind !== copyFile.kind ||
      !sourceFile.bytes.equals(copyFile.bytes) ||
      JSON.stringify(actual) !== JSON.stringify(expected)
    ) {
      throw new Error(`Prepared repository file differs from its source: ${sourceEntry.path}`);
    }
  }
};

const readFixtureSources = async (
  repositoryPath: string,
  files: readonly string[],
  trackedPaths: ReadonlyMap<string, string>,
  allowMissing: boolean
): Promise<Readonly<Record<string, string>>> => {
  const entries: [string, string][] = [];
  for (const file of files) {
    const resolved = await resolveTrackedFixturePath(
      repositoryPath,
      file,
      trackedPaths,
      allowMissing
    );
    if (!resolved.tracked && !allowMissing) {
      throw new Error(`Fixture file is not tracked by Git: ${resolved.relativePath}`);
    }
    if (!resolved.tracked && allowMissing) {
      if (await cleanupExists(resolved.absolutePath)) {
        throw new Error(`CREATE target must be tracked or absent: ${resolved.relativePath}`);
      }
      entries.push([resolved.relativePath, '']);
      continue;
    }
    const content = await readRepositoryFile(repositoryPath, resolved.relativePath);
    if (content.kind !== 'FILE') {
      throw new Error(`Fixture source must be a regular file: ${resolved.relativePath}`);
    }
    entries.push([resolved.relativePath, content.bytes.toString('utf8').replace(/\r\n/g, '\n')]);
  }
  return Object.freeze(Object.fromEntries(entries));
};

const readEffectiveConfig = async (
  repositoryPath: string,
  key: string
): Promise<string | undefined> => {
  try {
    return (await runGit(repositoryPath, ['config', '--get', key])).trim();
  } catch (error: unknown) {
    if (typeof error === 'object' && error !== null && 'code' in error && error.code === 1) {
      return undefined;
    }
    throw error;
  }
};

const initializeCopy = async (
  sourceRepository: string,
  copyRepository: string,
  initialHead: string,
  hooksPath: string,
  env: NodeJS.ProcessEnv
): Promise<void> => {
  await runGitClone(sourceRepository, copyRepository, env);

  for (const key of SOURCE_CONFIG_KEYS) {
    const value = await readEffectiveConfig(sourceRepository, key);
    if (value !== undefined) {
      await runGit(copyRepository, ['config', '--local', key, value], env);
    }
  }
  await runGit(copyRepository, ['config', '--local', 'core.hooksPath', hooksPath], env);
  await runGit(copyRepository, ['fetch', '--quiet', '--no-tags', sourceRepository, 'HEAD'], env);
  const fetchedHead = (await runGit(copyRepository, ['rev-parse', 'FETCH_HEAD'], env)).trim();
  if (fetchedHead !== initialHead) {
    throw new Error('The source HEAD changed while paired repositories were being prepared.');
  }
  await runGit(copyRepository, ['checkout', '--quiet', '--detach', initialHead], env);
  await runGit(copyRepository, ['remote', 'remove', 'origin'], env);
  const head = (await runGit(copyRepository, ['rev-parse', 'HEAD'], env)).trim();
  if (head !== initialHead) {
    throw new Error('Prepared repository HEAD does not match the source snapshot.');
  }
  const remotes = (await runGit(copyRepository, ['remote'], env)).trim();
  if (remotes.length > 0) {
    throw new Error('Prepared repository retained a source remote.');
  }
  const status = (await runGit(copyRepository, ['status', '--porcelain', '--untracked-files=all'], env)).trim();
  if (status.length > 0) {
    throw new Error('Prepared repository is not clean after checkout.');
  }
};

const cleanupExists = async (target: string): Promise<boolean> => {
  try {
    await lstat(target);
    return true;
  } catch (error: unknown) {
    const fileError = error as NodeJS.ErrnoException;
    if (fileError.code === 'ENOENT' || fileError.code === 'ENOTDIR') return false;
    throw error;
  }
};

export async function preparePairedRepositories(
  input: PairedRepositoryPreparationInput
): Promise<PreparedPairedRepositories> {
  if (input.targetFiles.length === 0 || input.testFiles.length === 0) {
    throw new Error('Paired preparation requires at least one target and one authoritative test file.');
  }

  const gate = await acquireRepositoryGate(input.sourceRepository, 'EXECUTE');
  let ownerRoot: string | undefined;
  let gateReleaseAttempted = false;
  let quarantineChecksRequired = false;
  const ownedCopies = new Set<string>();
  const ownedHelpers = new Set<string>();
  const releaseGate = async (): Promise<void> => {
    gateReleaseAttempted = true;
    await gate.release();
  };
  const cleanupOwned = async (): Promise<void> => {
    const cleanupGates: Awaited<ReturnType<typeof acquireRepositoryGate>>[] = [];
    if (quarantineChecksRequired) {
      try {
        for (const copy of ownedCopies) {
          if (await cleanupExists(copy)) {
            cleanupGates.push(await acquireRepositoryGate(copy, 'EXECUTE'));
          }
        }
      } catch (error: unknown) {
        const releaseErrors: unknown[] = [];
        for (const cleanupGate of cleanupGates.reverse()) {
          try {
            await cleanupGate.release();
          } catch (releaseError: unknown) {
            releaseErrors.push(releaseError);
          }
        }
        if (releaseErrors.length > 0) {
          throw new AggregateError(
            [error, ...releaseErrors],
            'Quarantine prevented cleanup and owned-copy gate release was incomplete.'
          );
        }
        throw error;
      }
    }

    const cleanupErrors: unknown[] = [];
    try {
      for (const copy of [...ownedCopies].reverse()) {
        try {
          if (await cleanupExists(copy)) await rm(copy, { recursive: true, force: false });
          ownedCopies.delete(copy);
        } catch (error: unknown) {
          cleanupErrors.push(error);
        }
      }

      for (const helper of [...ownedHelpers].reverse()) {
        try {
          if (await cleanupExists(helper)) {
            const metadata = await lstat(helper);
            if (metadata.isDirectory()) await rmdir(helper);
            else await rm(helper, { force: false });
          }
          ownedHelpers.delete(helper);
        } catch (error: unknown) {
          cleanupErrors.push(error);
        }
      }
      if (ownerRoot !== undefined && await cleanupExists(ownerRoot)) {
        try {
          await rmdir(ownerRoot);
          ownerRoot = undefined;
        } catch (error: unknown) {
          cleanupErrors.push(error);
        }
      }
    } finally {
      for (const cleanupGate of cleanupGates.reverse()) {
        try {
          await cleanupGate.release();
        } catch (error: unknown) {
          cleanupErrors.push(error);
        }
      }
    }

    if (cleanupErrors.length > 0) {
      throw new AggregateError(cleanupErrors, 'Owned paired repositories could not be fully cleaned up.');
    }
  };

  try {
    const sourceRepository = gate.repositoryRoot;
    const sourceGit = new GitManager(sourceRepository);
    await sourceGit.assertWorkingTreeClean();
    const initialHead = await sourceGit.getHead();
    const sourceEntries = await listTrackedEntries(sourceRepository);
    const trackedPaths = new Map(
      sourceEntries.map((entry) => [normalizePathKey(entry.path), entry.path] as const)
    );

    const targetSources = await readFixtureSources(
      sourceRepository,
      input.targetFiles,
      trackedPaths,
      input.category === 'CREATE'
    );
    const testSources = await readFixtureSources(
      sourceRepository,
      input.testFiles,
      trackedPaths,
      false
    );
    for (const fixtureFile of input.fixtureFiles) {
      await resolveTrackedFixturePath(sourceRepository, fixtureFile, trackedPaths, false);
    }
    const fixtureIdentity = createFixtureIdentity({
      category: input.category,
      issueSpec: input.issueSpec,
      targetSources,
      testSources
    });
    const sourceSnapshot = await captureTrackedSnapshot(sourceRepository, sourceEntries);

    ownerRoot = await mkdtemp(path.join(await realpath(tmpdir()), 'paired-repositories-'));
    const emptyGlobalConfig = path.join(ownerRoot, 'empty-global-git-config');
    const hooksPath = path.join(ownerRoot, 'empty-hooks');
    await writeFile(emptyGlobalConfig, '');
    ownedHelpers.add(emptyGlobalConfig);
    await mkdir(hooksPath);
    ownedHelpers.add(hooksPath);
    const cloneEnvironment: NodeJS.ProcessEnv = {
      ...process.env,
      GIT_CONFIG_GLOBAL: emptyGlobalConfig,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_TERMINAL_PROMPT: '0'
    };

    const baselinePath = path.join(ownerRoot, 'baseline');
    await mkdir(baselinePath);
    ownedCopies.add(baselinePath);
    await initializeCopy(sourceRepository, baselinePath, initialHead, hooksPath, cloneEnvironment);

    const multiAgentPath = path.join(ownerRoot, 'multi-agent');
    await mkdir(multiAgentPath);
    ownedCopies.add(multiAgentPath);
    await initializeCopy(sourceRepository, multiAgentPath, initialHead, hooksPath, cloneEnvironment);

    await assertCopyMatchesSnapshot(
      sourceRepository,
      baselinePath,
      sourceEntries,
      sourceSnapshot,
      cloneEnvironment
    );
    await assertCopyMatchesSnapshot(
      sourceRepository,
      multiAgentPath,
      sourceEntries,
      sourceSnapshot,
      cloneEnvironment
    );
    await assertCopyMatchesSnapshot(
      baselinePath,
      multiAgentPath,
      sourceEntries,
      sourceSnapshot,
      cloneEnvironment
    );

    const sourceHeadAfterCopy = await sourceGit.getHead();
    const sourceStatusAfterCopy = await sourceGit.getWorkingTreeStatus();
    const sourceSnapshotAfterCopy = await captureTrackedSnapshot(sourceRepository, sourceEntries);
    if (
      sourceHeadAfterCopy !== initialHead ||
      sourceStatusAfterCopy.length > 0 ||
      JSON.stringify(sourceSnapshotAfterCopy) !== JSON.stringify(sourceSnapshot)
    ) {
      throw new Error('The source repository changed during paired preparation.');
    }

    const getCopy = async (repositoryPath: string): Promise<PreparedRepositoryCopy> => {
      const head = (await runGit(repositoryPath, ['rev-parse', 'HEAD'], cloneEnvironment)).trim();
      const gitDirectory = (await runGit(repositoryPath, ['rev-parse', '--absolute-git-dir'], cloneEnvironment)).trim();
      return Object.freeze({ repositoryPath, gitDirectory, head });
    };
    const [baseline, multiAgent] = await Promise.all([
      getCopy(baselinePath),
      getCopy(multiAgentPath)
    ]);
    const sourceGitDirectory = (
      await runGit(sourceRepository, ['rev-parse', '--absolute-git-dir'])
    ).trim();
    if (
      path.resolve(baseline.gitDirectory) === path.resolve(multiAgent.gitDirectory) ||
      path.resolve(baseline.gitDirectory) === path.resolve(sourceGitDirectory) ||
      path.resolve(multiAgent.gitDirectory) === path.resolve(sourceGitDirectory)
    ) {
      throw new Error('Prepared repositories do not have independent Git metadata.');
    }

    quarantineChecksRequired = true;
    const prepared = Object.freeze({
      sourceRepository,
      snapshot: Object.freeze({
        initialHead,
        fixtureIdentity,
        trackedFiles: sourceSnapshot
      }),
      baseline,
      multiAgent,
      cleanup: cleanupOwned
    });
    await releaseGate();
    return prepared;
  } catch (error: unknown) {
    const cleanupErrors: unknown[] = [];
    try {
      await cleanupOwned();
    } catch (cleanupError: unknown) {
      cleanupErrors.push(cleanupError);
    }
    if (!gateReleaseAttempted) {
      try {
        await releaseGate();
      } catch (releaseError: unknown) {
        cleanupErrors.push(releaseError);
      }
    }
    if (cleanupErrors.length > 0) {
      throw new AggregateError(
        [error, ...cleanupErrors],
        'Paired preparation failed and cleanup was incomplete.'
      );
    }
    throw error;
  }
}
