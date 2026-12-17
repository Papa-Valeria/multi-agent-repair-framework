import childProcess from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { mkdir, open, realpath, stat, unlink } from 'node:fs/promises';
import { homedir } from 'node:os';
import * as path from 'node:path';
import { promisify } from 'node:util';
import type { OracleResult } from '../types/domain.js';

const exec = promisify(childProcess.execFile);
const cleanupMarker = 'UNCONFIRMED_PROCESS_CLEANUP:';
export const rollbackNotAttempted = 'UNCONFIRMED_PROCESS_CLEANUP: rollback not attempted; repository quarantined.';

export function hasUnconfirmedCleanup(result: OracleResult): boolean {
    if (result.status !== 'EXECUTION_ERROR') return false;
    switch (result.oracle) {
        case 'BUILD_SYNTAX':
            return result.evidence.timedOut &&
                result.evidence.executionError?.startsWith(cleanupMarker) === true;
        case 'SEMGREP':
            return /^Semgrep ha superato il timeout configurato di \d+ ms\. UNCONFIRMED_PROCESS_CLEANUP:/
                .test(result.evidence.executionError ?? '');
        case 'FUNCTIONAL_TEST':
            return result.evidence.report.timedOut &&
                result.evidence.report.oracleFailureReason?.includes(cleanupMarker) === true;
        default:
            return false;
    }
}

type Operation = 'INIT' | 'EXECUTE' | 'APPROVE' | 'REJECT';

export class RepositoryGateError extends Error {
    constructor(message: string, readonly statusCode: 409 | 503, options?: ErrorOptions) {
        super(message, options);
    }
}

const windowsIdentityCommand = Buffer.from(`
$ErrorActionPreference = 'Stop'
Add-Type -TypeDefinition @'
using System;
using System.ComponentModel;
using System.Runtime.InteropServices;
using Microsoft.Win32.SafeHandles;

public static class RepositoryDirectoryIdentity {
    [StructLayout(LayoutKind.Sequential)]
    private struct FileIdInfo {
        public ulong VolumeSerialNumber;
        [MarshalAs(UnmanagedType.ByValArray, SizeConst = 16)]
        public byte[] FileId;
    }

    [DllImport("kernel32.dll", CharSet = CharSet.Unicode, ExactSpelling = true, SetLastError = true)]
    private static extern SafeFileHandle CreateFileW(string path, uint access, uint share, IntPtr security,
        uint creation, uint flags, IntPtr template);

    [DllImport("kernel32.dll", ExactSpelling = true, SetLastError = true)]
    [return: MarshalAs(UnmanagedType.Bool)]
    private static extern bool GetFileInformationByHandleEx(SafeFileHandle handle, int infoClass,
        out FileIdInfo info, uint size);

    public static string Read(string path) {
        using (var handle = CreateFileW(path, 0, 7, IntPtr.Zero, 3, 0x02000000, IntPtr.Zero)) {
            if (handle.IsInvalid)
                throw new Win32Exception(Marshal.GetLastWin32Error(), "CreateFileW failed");
            FileIdInfo info;
            if (!GetFileInformationByHandleEx(handle, 18, out info, (uint)Marshal.SizeOf(typeof(FileIdInfo))))
                throw new Win32Exception(Marshal.GetLastWin32Error(), "GetFileInformationByHandleEx(FileIdInfo) failed");
            return info.VolumeSerialNumber.ToString("x16") + "-" +
                BitConverter.ToString(info.FileId).Replace("-", "").ToLowerInvariant();
        }
    }
}
'@
foreach ($directory in (ConvertFrom-Json -InputObject $env:REPAIR_RESEARCH_IDENTITY_PATHS)) {
    [Console]::WriteLine([RepositoryDirectoryIdentity]::Read($directory))
}
`, 'utf16le').toString('base64');

async function windowsFileIdentities(directories: readonly string[]): Promise<(directory: string) => string> {
    const uniqueDirectories = [...new Set(directories)];
    for (const directory of uniqueDirectories) {
        if (!(await stat(directory, { bigint: true })).isDirectory()) {
            throw new Error('Cannot establish a stable directory identity.');
        }
    }
    const systemRoot = process.env.SystemRoot;
    if (!systemRoot || !/^[A-Za-z]:\\/.test(systemRoot)) {
        throw new Error('Cannot locate Windows PowerShell for directory identity.');
    }
    const systemDirectory = path.join(systemRoot, 'System32');
    const powershell = path.join(systemDirectory, 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    // Keep paths out of PowerShell source.
    const stdout = await new Promise<string>((resolve, reject) => {
        childProcess.execFile(powershell, [
            '-NoLogo', '-NoProfile', '-NonInteractive', '-EncodedCommand', windowsIdentityCommand
        ], {
            cwd: systemDirectory,
            env: {
                ...process.env,
                REPAIR_RESEARCH_IDENTITY_PATHS: JSON.stringify(uniqueDirectories.map((directory) => path.toNamespacedPath(directory)))
            },
            encoding: 'utf8',
            timeout: 10_000,
            maxBuffer: 8_192,
            windowsHide: true
        }, (error, output) => {
            if (error) reject(error);
            else resolve(output);
        });
    });
    const identities = stdout.replace(/\r?\n$/, '').split(/\r?\n/);
    if (identities.length !== uniqueDirectories.length ||
        identities.some((identity) => !/^(?!0{16}-)[0-9a-f]{16}-(?!0{32}$)[0-9a-f]{32}$/.test(identity))) {
        throw new Error('Cannot establish a stable Windows directory identity.');
    }
    return (directory) => {
        const identity = identities[uniqueDirectories.indexOf(directory)];
        if (identity === undefined) throw new Error('Cannot establish a stable Windows directory identity.');
        return identity;
    };
}

async function fileIdentity(directory: string): Promise<string> {
    if (process.platform === 'win32') {
        return (await windowsFileIdentities([directory]))(directory);
    }
    const info = await stat(directory, { bigint: true });
    if (!info.isDirectory() || info.dev === 0n || info.ino === 0n) {
        throw new Error('Cannot establish a stable directory identity.');
    }
    return `${info.dev.toString(16)}-${info.ino.toString(16)}`;
}

function* directoryAncestors(directory: string): Iterable<string> {
    for (let ancestor = directory; ; ancestor = path.dirname(ancestor)) {
        yield ancestor;
        if (path.dirname(ancestor) === ancestor) break;
    }
}

async function canonicalDirectory(directory: string): Promise<string> {
    const canonical = await realpath(directory);
    if (!path.isAbsolute(canonical) || (process.platform === 'win32' && !/^[A-Za-z]:\\/.test(canonical))) {
        throw new Error('Cannot establish a local canonical directory.');
    }
    return canonical;
}

export async function matchesRepositoryPath(requested: string, expected: string): Promise<boolean> {
    const requestedIdentity = await fileIdentity(await canonicalDirectory(path.resolve(requested)));
    return requestedIdentity === await fileIdentity(await canonicalDirectory(expected));
}

function hasErrorCode(error: unknown, code: number | string): boolean {
    return typeof error === 'object' && error !== null && 'code' in error && error.code === code;
}

async function readHead(root: string, operation: Operation): Promise<string | null> {
    try {
        const { stdout } = await exec('git', ['rev-parse', '--verify', '--quiet', 'HEAD'], { cwd: root });
        const value = stdout.trim();
        if (!/^(?:[0-9a-f]{40}|[0-9a-f]{64})$/.test(value)) throw new Error('Invalid Git HEAD.');
        return value;
    } catch (error: unknown) {
        if (operation !== 'INIT' || !hasErrorCode(error, 1)) throw error;
        const { stdout } = await exec('git', ['symbolic-ref', '--quiet', 'HEAD'], { cwd: root });
        const ref = stdout.trim();
        if (!ref.startsWith('refs/heads/')) throw error;
        try {
            await exec('git', ['show-ref', '--verify', '--quiet', ref], { cwd: root });
        } catch (refError: unknown) {
            if (hasErrorCode(refError, 1)) return null;
            throw refError;
        }
        throw error;
    }
}

/**
 * Manual recovery: with the backend stopped, locate the marker under
 * ~/.repair-research/repository-quarantine. Verify suspect processes have
 * exited, inspect the worktree and commit state against the recorded HEADs,
 * and restore the intended state before removing the marker. Never remove
 * it based on elapsed time or clean Git status alone.
 */
export async function acquireRepositoryGate(
    repository: string,
    operation: Operation,
    rollbackHead?: string
): Promise<{ repositoryRoot: string; markerPath: string; release: () => Promise<void>; quarantine: () => Promise<void> }> {
    try {
        const requested = await canonicalDirectory(repository);
        const topLevel = await exec('git', ['rev-parse', '--show-toplevel'], { cwd: requested });
        const root = await canonicalDirectory(topLevel.stdout.replace(/\r?\n$/, ''));
        const windowsHome = process.platform === 'win32' ? await canonicalDirectory(homedir()) : undefined;
        const initialBatch = windowsHome === undefined ? undefined :
            await windowsFileIdentities([root, requested, ...directoryAncestors(windowsHome)]);
        const identity = initialBatch ? initialBatch(root) : await fileIdentity(root);
        if (identity !== (initialBatch ? initialBatch(requested) : await fileIdentity(requested))) {
            throw new Error('Repository path must identify the Git working-tree root.');
        }

        let markerDirectory = windowsHome ?? await canonicalDirectory(homedir());
        let batch = initialBatch;
        for (const component of ['.repair-research', 'repository-quarantine']) {
            const ancestors = [...directoryAncestors(markerDirectory)];
            for (const ancestor of ancestors) {
                if ((batch ? batch(ancestor) : await fileIdentity(ancestor)) === identity) {
                    throw new Error('Quarantine storage must be outside the Git working tree.');
                }
            }
            const directory = path.join(markerDirectory, component);
            await mkdir(directory, { recursive: true, mode: 0o700 });
            markerDirectory = await canonicalDirectory(directory);
            if (path.dirname(markerDirectory) !== await canonicalDirectory(path.dirname(directory))) {
                throw new Error('Quarantine storage cannot be redirected.');
            }
            if (batch) {
                batch = await windowsFileIdentities(component === '.repair-research'
                    ? [...directoryAncestors(markerDirectory)] : [markerDirectory]);
            }
        }
        if ((batch ? batch(markerDirectory) : await fileIdentity(markerDirectory)) === identity) {
            throw new Error('Quarantine storage must be outside the Git working tree.');
        }

        const markerPath = path.join(markerDirectory, `${identity}.json`);
        let marker;
        try {
            marker = await open(markerPath, 'wx', 0o600);
        } catch (error: unknown) {
            if (hasErrorCode(error, 'EEXIST')) {
                throw new RepositoryGateError(`Repository writes blocked by ${markerPath}.`, 409, { cause: error });
            }
            throw error;
        }

        const writeMarker = await (async () => {
            try {
                const head = await readHead(root, operation);
                const record = {
                    operationId: randomUUID(),
                    operation,
                    repository: root,
                    identity,
                    initialHead: head,
                    rollbackHead: rollbackHead ?? (operation === 'EXECUTE' ? head : null),
                    timestamp: new Date().toISOString()
                };
                const serialize = (state: 'IN_PROGRESS' | 'QUARANTINED') => JSON.stringify({ ...record, state });
                await marker.writeFile(serialize('IN_PROGRESS'), 'utf8');
                await marker.sync();
                return async () => {
                    const file = await open(markerPath, 'r+');
                    try {
                        const content = serialize('QUARANTINED');
                        await file.writeFile(content, 'utf8');
                        await file.truncate(Buffer.byteLength(content));
                        await file.sync();
                    } finally {
                        await file.close();
                    }
                };
            } finally {
                await marker.close();
            }
        })();
        return {
            repositoryRoot: root,
            markerPath,
            release: () => unlink(markerPath),
            quarantine: writeMarker
        };
    } catch (error: unknown) {
        if (error instanceof RepositoryGateError) throw error;
        const detail = error instanceof Error ? error.message : String(error);
        throw new RepositoryGateError(`Repository writes denied: ${detail}`, 503, { cause: error });
    }
}
