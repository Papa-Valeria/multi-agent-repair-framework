import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { promisify } from 'node:util';
import { z } from 'zod';
import { canonicalJsonV1 } from '../../src/types/experimentV5.js';

const execute = promisify(execFile);
export const excludedFreezeFiles = [
  'docs/FINAL_WORKTREE_MANIFEST.json',
  'docs/FINAL_FREEZE_MANIFEST.json',
  'docs/FINAL_EVIDENCE_INDEX.json',
  'docs/PHASE_14_FINAL_REPORT.md',
  'docs/PHASE_14_EVIDENCE_LEDGER.json'
] as const;
const excludedDirectories = new Set(['.git', 'node_modules', 'dist', 'build', 'coverage', '.cache',
  '.copilot', '.vscode', '.idea', 'temp', 'tmp', 'logs', '__pycache__']);
export const categories = ['PRODUCTION', 'TEST', 'TEST HELPER', 'FRONTEND', 'ANALYTICS',
  'DOCUMENTATION', 'EVIDENCE', 'CONFIGURATION'] as const;
export const sha256 = (bytes: string | Buffer): string => createHash('sha256').update(bytes).digest('hex');
export function relativeFreezePath(value: string): boolean {
  return value.length > 0 && !path.posix.isAbsolute(value) && !path.win32.isAbsolute(value) &&
    !value.includes('\\') && !value.includes(':') &&
    value.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
}
const relativePath = z.string().refine(relativeFreezePath, 'A normalized repository-relative path is required.');
const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const inventoryEntrySchema = z.object({
  relativePath, sha256: digest, category: z.enum(categories)
}).strict();
export type FreezeFile = z.infer<typeof inventoryEntrySchema>;
export function includedInFreeze(name: string): boolean {
  return relativeFreezePath(name) && !name.split('/').some((part) => excludedDirectories.has(part)) &&
    !excludedFreezeFiles.some((excluded) => excluded === name) && !/\.(?:log|tsbuildinfo)$/.test(name);
}
export function freezeCategory(name: string): FreezeFile['category'] {
  if (name.startsWith('tests/helpers/')) return 'TEST HELPER';
  if (name.startsWith('tests/')) return 'TEST';
  if (name.startsWith('client/src/')) return 'FRONTEND';
  if (name.startsWith('src/analytics/') || name === 'src/types/analytics.ts') return 'ANALYTICS';
  if (name.endsWith('.md')) return 'DOCUMENTATION';
  if (name.startsWith('docs/')) return 'EVIDENCE';
  return name.startsWith('src/') ? 'PRODUCTION' : 'CONFIGURATION';
}
export function canonicalInventory(entries: readonly FreezeFile[]): string {
  const parsed = entries.map((entry) => inventoryEntrySchema.parse(entry));
  if (new Set(parsed.map((entry) => entry.relativePath)).size !== parsed.length) {
    throw new Error('Duplicate worktree inventory path.');
  }
  parsed.sort((left, right) => left.relativePath < right.relativePath ? -1 : left.relativePath > right.relativePath ? 1 : 0);
  return canonicalJsonV1(parsed);
}
export const inventoryHash = (entries: readonly FreezeFile[]): string => sha256(canonicalInventory(entries));
export async function researchInventory(root: string, names?: readonly string[]): Promise<FreezeFile[]> {
  const selected = names ?? (await execute('git', ['--no-pager', 'ls-files', '--cached', '--others', '--exclude-standard', '-z'],
    { cwd: root, maxBuffer: 8 * 1024 * 1024 })).stdout.split('\0').filter(Boolean);
  const realRoot = await fs.realpath(root);
  const result: FreezeFile[] = [];
  for (const relative of [...new Set(selected)].sort()) {
    if (!relativeFreezePath(relative)) throw new Error('Invalid inventory path.');
    if (!includedInFreeze(relative)) continue;
    const file = path.join(root, ...relative.split('/'));
    const actual = await fs.realpath(file);
    if (!actual.startsWith(realRoot + path.sep) || !(await fs.lstat(file)).isFile()) {
      throw new Error('Freeze inventory requires regular files within the repository.');
    }
    result.push({ relativePath: relative, sha256: sha256(await fs.readFile(file)), category: freezeCategory(relative) });
  }
  return result;
}
export function assertExportSafe(value: unknown): void {
  const text = canonicalJsonV1(value);
  if (/[A-Za-z]:[\\/]+Users[\\/]+|\/(?:Users|home)\/[^/\s"]+|\/tmp\/|-----BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY-----|\bsk-[A-Za-z0-9]{20,}|\bBearer\s+[A-Za-z0-9._~-]{16,}|[a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:[^/@\s]+@/i.test(text)) {
    throw new Error('Export contains a credential-shaped value or private absolute path.');
  }
}
const runSchema = z.object({
  name: z.enum(['RUN_A', 'RUN_B', 'RUN_C']), command: z.string().min(1), status: z.literal('PASS'),
  suites: z.number().int().positive(), tests: z.number().int().positive(),
  failedSuites: z.literal(0), failures: z.literal(0), skipped: z.literal(0), pending: z.literal(0),
  todo: z.literal(0), openHandles: z.literal(0), lifecycleErrors: z.literal(0), runtimeSeconds: z.number().positive(),
  seed: z.number().int().optional()
}).strict();
export const finalFreezeSchema = z.object({
  freezeVersion: z.literal(1), createdAt: z.string().datetime(),
  headCommit: z.string().regex(/^[a-f0-9]{40}$/), branch: z.string().min(1),
  worktreeState: z.enum(['DIRTY', 'CLEAN']), fileManifestHash: digest, packageLockHash: digest,
  environment: z.object({ os: z.string().min(1), release: z.string().min(1), platform: z.string().min(1),
    arch: z.string().min(1), node: z.string().min(1), npm: z.string().min(1), typescript: z.string().min(1),
    jest: z.string().min(1), vite: z.string().min(1), git: z.string().min(1), python: z.string().min(1),
    semgrep: z.string().min(1) }).strict(),
  schemaVersion: z.literal(5),
  observationVersion: z.object({ current: z.literal(1), absent: z.literal('FROZEN_PRE_AMENDMENT_V5') }).strict(),
  testCampaign: z.array(runSchema).length(3).refine((runs) =>
    runs.map((run) => run.name).join(',') === 'RUN_A,RUN_B,RUN_C' && runs[2]?.seed === 20261117,
  'Three ordered full runs and the frozen randomized seed are required.'),
  buildCampaign: z.array(z.object({ command: z.enum(['npm run build', 'npm run build:client']),
    status: z.literal('PASS'), exitCode: z.literal(0) }).strict()).length(2)
    .refine((builds) => new Set(builds.map((build) => build.command)).size === 2),
  qualification: z.array(z.object({ id: z.string().regex(/^Q(?:0[1-9]|10)$/), status: z.literal('PASS') }).strict()).length(10)
    .refine((items) => new Set(items.map((item) => item.id)).size === 10),
  phases: z.array(z.object({ phase: z.number().int().min(1).max(14), status: z.literal('COMPLETE') }).strict()).length(14)
    .refine((items) => new Set(items.map((item) => item.phase)).size === 14),
  pairing: z.object({ status: z.literal('PASS'), convention: z.literal('PHASE_13_INTENTIONAL_SHARED_IDENTITY'),
    deltaDirection: z.literal('MULTI_AGENT_MINUS_BASELINE'), singletonUnpaired: z.literal(true),
    legacyKind: z.literal('LEGACY_HEURISTIC'), inferentialStatistics: z.literal(false), causalClaim: z.literal(false) }).strict(),
  knownLimitations: z.array(z.string().min(1)).min(9),
  evidenceFiles: z.array(relativePath).min(7)
}).strict();
export type FinalFreeze = z.infer<typeof finalFreezeSchema>;
export function validateFinalFreeze(value: unknown): FinalFreeze {
  const parsed = finalFreezeSchema.parse(value);
  assertExportSafe(parsed);
  return parsed;
}
export async function verifyEvidenceIndex(root: string, items: readonly { relativePath: string; sha256: string }[]): Promise<void> {
  if (new Set(items.map((item) => item.relativePath)).size !== items.length) throw new Error('Duplicate evidence path.');
  for (const item of items) {
    relativePath.parse(item.relativePath);
    digest.parse(item.sha256);
    if (item.relativePath === 'docs/FINAL_EVIDENCE_INDEX.json') throw new Error('Recursive evidence-index self hash.');
    const file = path.join(root, ...item.relativePath.split('/'));
    if (sha256(await fs.readFile(file)) !== item.sha256) throw new Error(`Evidence drift: ${item.relativePath}`);
  }
}
