import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { z } from 'zod';
import type { FunctionalTestOracleConfig } from '../types/domain.js';
import { JestResultParser } from '../verification/JestResultParser.js';
import { DEFAULT_SEMGREP_PROFILE, JAVA_SEMGREP_PROFILE, TYPESCRIPT_SEMGREP_PROFILE } from '../verification/SemgrepProfile.js';
import { JAVA_ENV_ALLOW_LIST, resolveJavaToolchain, runJavaOracle } from '../verification/JavaJUnitRunner.js';
import { TestHarness } from '../verification/TestHarness.js';
import type { BuildOracleConfig } from './BuildOracleConfig.js';

export const runtimeProfileSchema = z.enum(['PYTHON_PYTEST', 'JAVA_JUNIT']);
export const experimentalRuntimeProfileSchema = runtimeProfileSchema;
export type ExperimentalRuntimeProfile = z.infer<typeof runtimeProfileSchema>;

export const runtimeAdapterProfileSchema = z.enum(['PYTHON_PYTEST', 'TYPESCRIPT_JEST', 'JAVA_JUNIT']);
export type RuntimeProfile = z.infer<typeof runtimeAdapterProfileSchema>;

export function resolveRuntimeProfile(profile: RuntimeProfile) {
    if (profile === 'JAVA_JUNIT') {
        return {
            testHarness: new TestHarness(undefined, runJavaOracle),
            semgrepProfile: JAVA_SEMGREP_PROFILE,
            javaBuildLauncher: (root: string, timeoutMs: number) => runJavaOracle(root, undefined, timeoutMs)
        };
    }
    return {
        testHarness: profile === 'TYPESCRIPT_JEST' ? new TestHarness(new JestResultParser()) : new TestHarness(),
        semgrepProfile: profile === 'TYPESCRIPT_JEST' ? TYPESCRIPT_SEMGREP_PROFILE : DEFAULT_SEMGREP_PROFILE
    };
}

export async function createJavaOracleConfigs(
    testFiles: readonly string[]
): Promise<{ buildOracleConfig: BuildOracleConfig; functionalTestOracleConfig: FunctionalTestOracleConfig }> {
    const { executable } = await resolveJavaToolchain();
    const common = { command: executable, cwd: '.', timeoutMs: 120_000, envAllowList: JAVA_ENV_ALLOW_LIST };
    return {
        buildOracleConfig: { ...common, args: ['compile'] },
        functionalTestOracleConfig: {
            ...common, args: ['test'], oracleFiles: [...testFiles],
            expectedExitPolicy: { passExitCodes: [0], failExitCodes: [1], executionErrorExitCodes: [] },
            allowImplicitDiscovery: false
        }
    };
}

export async function createTypeScriptOracleConfigs(
    repository: string,
    testFiles: readonly string[]
): Promise<{ buildOracleConfig: BuildOracleConfig; functionalTestOracleConfig: FunctionalTestOracleConfig }> {
    const tsc = path.join(repository, 'node_modules', 'typescript', 'bin', 'tsc');
    const jest = path.join(repository, 'node_modules', 'jest', 'bin', 'jest.js');
    for (const entry of [tsc, jest]) {
        if (!(await fs.stat(entry)).isFile()) throw new Error(`Local runtime entrypoint is not a file: ${entry}`);
    }
    const envAllowList = ['PATH', 'PATHEXT', 'SYSTEMROOT', 'WINDIR', 'TEMP', 'TMP'];
    return {
        buildOracleConfig: {
            command: process.execPath, args: [tsc, '--noEmit', '--pretty', 'false'],
            cwd: '.', timeoutMs: 30_000, envAllowList
        },
        functionalTestOracleConfig: {
            command: process.execPath,
            args: [jest, '--runInBand', '--json', '--watch=false', '--runTestsByPath'],
            cwd: '.', timeoutMs: 30_000, envAllowList, oracleFiles: [...testFiles],
            expectedExitPolicy: { passExitCodes: [0], failExitCodes: [1], executionErrorExitCodes: [] },
            allowImplicitDiscovery: false
        }
    };
}
