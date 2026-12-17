import { describe, expect, it, jest } from '@jest/globals';
import childProcess from 'node:child_process';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readFile, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { acquireRepositoryGate } from '../src/git/RepositoryQuarantine.js';

describe('repository quarantine gate', () => {
  it('blocks aliases and leftover markers without blocking a different worktree', async () => {
    const parent = await mkdtemp(path.join(tmpdir(), 'repository-quarantine-'));
    const repo = path.join(parent, 'repo');
    const other = path.join(parent, 'other');
    const alias = path.join(parent, 'alias');
    let gate: Awaited<ReturnType<typeof acquireRepositoryGate>> | undefined;
    let unrelatedGate: Awaited<ReturnType<typeof acquireRepositoryGate>> | undefined;
    try {
      for (const cwd of [repo, other]) {
        await mkdir(cwd);
        execFileSync('git', ['init', '--quiet'], { cwd });
      }
      await symlink(repo, alias, process.platform === 'win32' ? 'junction' : 'dir');
      execFileSync('git', [
        '-c', 'user.name=Test', '-c', 'user.email=test@example.invalid',
        '-c', 'commit.gpgsign=false', 'commit', '--allow-empty', '--quiet', '-m', 'fixture'
      ], { cwd: repo });
      const initialHead = execFileSync('git', ['rev-parse', 'HEAD'], { cwd: repo, encoding: 'utf8' }).trim();

      const query = jest.spyOn(childProcess, 'execFile');
      try {
        gate = await acquireRepositoryGate(repo, 'EXECUTE');
        if (process.platform === 'win32') {
          const calls = query.mock.calls.filter(([command]) =>
            path.basename(command).toLowerCase() === 'powershell.exe');
          expect(calls).toHaveLength(3);
        }
      } finally {
        query.mockRestore();
      }
      expect(JSON.parse(await readFile(gate.markerPath, 'utf8'))).toMatchObject({
        operation: 'EXECUTE',
        operationId: expect.any(String),
        repository: await realpath(repo),
        initialHead,
        rollbackHead: initialHead,
        state: 'IN_PROGRESS'
      });
      await expect(acquireRepositoryGate(alias, 'APPROVE', initialHead)).rejects.toMatchObject({ statusCode: 409 });
      unrelatedGate = await acquireRepositoryGate(other, 'INIT');
      expect(unrelatedGate.markerPath).not.toBe(gate.markerPath);
      if (process.platform === 'win32') {
        expect(path.basename(gate.markerPath)).toMatch(/^[0-9a-f]{16}-[0-9a-f]{32}\.json$/);
      }
      await gate.quarantine();
      expect(JSON.parse(await readFile(gate.markerPath, 'utf8')).state).toBe('QUARANTINED');
      await expect(acquireRepositoryGate(repo, 'REJECT', initialHead)).rejects.toMatchObject({ statusCode: 409 });
      await writeFile(gate.markerPath, '{"state":');
      await expect(acquireRepositoryGate(repo, 'INIT')).rejects.toMatchObject({ statusCode: 409 });
      await unrelatedGate.release();
      unrelatedGate = undefined;
      unrelatedGate = await acquireRepositoryGate(other, 'INIT');
    } finally {
      await Promise.all([gate?.release(), unrelatedGate?.release()]);
      await rm(parent, { recursive: true, force: true });
    }
  }, 90_000);

  const itOnWindows = process.platform === 'win32' ? it : it.skip;
  itOnWindows.each(['invalid volume serial', 'missing identity', 'malformed identity'])(
    'denies the gate when a Windows batch contains a %s',
    async (failure) => {
      const repo = await mkdtemp(path.join(tmpdir(), 'repository-quarantine-invalid-'));
      const query = jest.spyOn(childProcess, 'execFile').mockImplementationOnce((...args) => {
        const callback = args[args.length - 1];
        if (typeof callback !== 'function') throw new Error('Expected an identity query callback.');
        const options = args[2];
        const batch = options && typeof options === 'object' && !Array.isArray(options) && 'env' in options
          ? options.env?.REPAIR_RESEARCH_IDENTITY_PATHS
          : undefined;
        if (typeof batch !== 'string') throw new Error('Expected an identity batch.');
        const directories: string[] = JSON.parse(batch);
        const identities = directories.map(() => '0000000000000001-00000000000000000000000000000001');
        if (failure === 'missing identity') identities.pop();
        else identities[identities.length - 1] = failure === 'invalid volume serial'
          ? '0000000000000000-00000000000000000000000000000001'
          : 'malformed';
        callback(null, identities.join('\r\n') + '\r\n', '');
        return new childProcess.ChildProcess();
      });
      try {
        execFileSync('git', ['init', '--quiet'], { cwd: repo });
        await expect(acquireRepositoryGate(repo, 'INIT')).rejects.toMatchObject({
          statusCode: 503,
          message: expect.stringContaining('Cannot establish a stable Windows directory identity.')
        });
        expect(query).toHaveBeenCalledTimes(1);
      } finally {
        query.mockRestore();
        await rm(repo, { recursive: true, force: true });
      }
    }
  );
});
