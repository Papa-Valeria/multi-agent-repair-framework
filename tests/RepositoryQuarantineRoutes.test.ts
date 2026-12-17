import { expect, it, jest } from '@jest/globals';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import * as path from 'node:path';
import { acquireRepositoryGate } from '../src/git/RepositoryQuarantine.js';
import {
  createPlannedExecution,
  fastify,
  originalSource,
  targetFile
} from './helpers/PlannedV5Execution.js';

it('blocks all write routes for a marked worktree, including after backend recreation', async () => {
  const execution = await createPlannedExecution();
  let marker: Awaited<ReturnType<typeof acquireRepositoryGate>> | undefined;
  try {
    const taskId = 'quarantine-route-session';
    const liveRun = await execution.execute(taskId);
    expect(liveRun.statusCode).toBe(200);
    expect(liveRun.json()).toMatchObject({
      autonomousStatus: 'CONVERGED',
      finalizationStatus: 'NOT_FINALIZED',
      candidateVerified: true
    });

    const snapshot = async () => ({
      head: (await execution.git('rev-parse', 'HEAD')).stdout.trim(),
      status: (await execution.git('status', '--porcelain=v1', '--untracked-files=all')).stdout,
      diff: (await execution.git('diff', '--binary', 'HEAD')).stdout,
      target: await readFile(path.join(execution.repository, targetFile), 'utf8')
    });
    const before = await snapshot();
    expect(before.status).toBe('');

    marker = await acquireRepositoryGate(execution.repository, 'EXECUTE');
    await marker.quarantine();
    const markerPath = marker.markerPath;
    const markerContents = await readFile(markerPath, 'utf8');
    expect(JSON.parse(markerContents)).toMatchObject({ state: 'QUARANTINED' });

    const initPayload = {
      taskId: 'quarantine-route-init',
      repoPath: execution.repository,
      issueSpec: 'Initialize a disposable fixture.',
      targetFileName: 'src/initialized.js',
      targetFileContent: 'module.exports = true;\n',
      testFileName: 'tests/initialized.test.js',
      testFileContent: '// disposable test fixture\n'
    };
    const blockedRequests = [
      { url: '/api/tasks/init', payload: initPayload },
      { url: '/api/tasks/quarantine-route-execute/execute', payload: execution.payload },
      { url: `/api/tasks/${taskId}/approve`, payload: { repoPath: execution.repository } },
      { url: `/api/tasks/${taskId}/reject`, payload: { repoPath: execution.repository } }
    ];

    const expectBlocked = async (backend: typeof fastify, request: typeof blockedRequests[number]) => {
      const response = await backend.inject({ method: 'POST', ...request });
      expect({ route: request.url, status: response.statusCode, body: response.json() }).toMatchObject({
        route: request.url,
        status: 409,
        body: { error: `Repository writes blocked by ${markerPath}.` }
      });
      expect(await snapshot()).toEqual(before);
      expect(await readFile(markerPath, 'utf8')).toBe(markerContents);
    };

    for (const request of blockedRequests) await expectBlocked(fastify, request);

    const other = path.join(execution.root, 'unmarked-repository');
    await mkdir(other);
    const gitOther = (...args: string[]) => execFileSync('git', args, { cwd: other, encoding: 'utf8' }).trim();
    gitOther('init', '--quiet');
    gitOther('config', 'user.name', 'Quarantine route test');
    gitOther('config', 'user.email', 'quarantine-route@example.invalid');
    gitOther('config', 'commit.gpgsign', 'false');
    gitOther('commit', '--allow-empty', '--quiet', '-m', 'Initial fixture');
    const otherHead = gitOther('rev-parse', 'HEAD');
    const initialized = await fastify.inject({
      method: 'POST', url: '/api/tasks/init', payload: { ...initPayload, repoPath: other }
    });
    expect(initialized.statusCode).toBe(200);
    expect(initialized.json()).toMatchObject({ success: true, taskId: initPayload.taskId });
    expect(gitOther('rev-parse', 'HEAD')).not.toBe(otherHead);
    expect(await readFile(path.join(other, initPayload.targetFileName), 'utf8')).toBe(initPayload.targetFileContent);
    expect(await readFile(markerPath, 'utf8')).toBe(markerContents);

    jest.resetModules();
    const { fastify: freshBackend } = await import('../src/server/app.js');
    try {
      expect(freshBackend).not.toBe(fastify);
      await expectBlocked(freshBackend, { url: '/api/tasks/init', payload: initPayload });
    } finally {
      await freshBackend.close();
    }

    await marker.release();
    marker = undefined;
    await writeFile(path.join(execution.repository, targetFile), '// disposable local change\n');
    const rejected = await fastify.inject({
      method: 'POST', url: `/api/tasks/${taskId}/reject`, payload: { repoPath: execution.repository }
    });
    expect(rejected.statusCode).toBe(200);
    expect(rejected.json()).toMatchObject({
      success: true, alreadyRejected: false, rollbackResult: { status: 'SUCCESS' }
    });
    expect(await snapshot()).toEqual({ ...before, target: originalSource });
  } finally {
    try {
      await marker?.release();
    } finally {
      try {
        await fastify.close();
      } finally {
        await execution.cleanup();
      }
    }
  }
}, 240_000);
