import { describe, expect, it } from '@jest/globals';
import {
    BUILD_MANIFEST_PREFIX,
    buildEvidenceSchema,
    buildManifestHash,
    observeBuildEvidence
} from '../src/verification/BuildEvidence.js';
import { BuildSyntaxOracle } from '../src/verification/BuildSyntaxOracle.js';

describe('Phase8C Build evidence protocol', () => {
    it('does not use exit status, target names or arbitrary output as coverage proof', () => {
        expect(observeBuildEvidence('build success: src/example.ts', false, ['src/example.ts']))
            .toEqual({ version: 1, coverage: { status: 'NOT_AVAILABLE' } });
    });

    it.each([
        { files: [], complete: false },
        { files: ['src/other.ts'], complete: false },
        { files: ['src/example.ts'], complete: true }
    ])('preserves observed file set $files without inventing completeness', ({ files, complete }) => {
        const manifest = { files };
        const evidence = observeBuildEvidence(
            BUILD_MANIFEST_PREFIX + JSON.stringify(manifest), false, ['src/example.ts']
        );
        expect(evidence.coverage.status).toBe('OBSERVED');
        if (evidence.coverage.status !== 'OBSERVED') throw new Error('Expected observed report.');
        expect(evidence.coverage.manifest).toEqual(manifest);
        expect(evidence.coverage.manifestHash).toBe(buildManifestHash(manifest));
        expect(evidence.coverage.requiredFiles.every(
            (file) => evidence.coverage.status === 'OBSERVED' &&
                evidence.coverage.manifest.files.includes(file)
        )).toBe(complete);
    });

    it('does not trust truncated stdout as a complete tool report', () => {
        expect(observeBuildEvidence(
            BUILD_MANIFEST_PREFIX + '{"files":["src/example.ts"]}', true, ['src/example.ts']
        )).toEqual({ version: 1, coverage: { status: 'NOT_AVAILABLE' } });
    });

    it.each([
        '{"files":["src/example.ts","src/example.ts"]}',
        '{"files":["../outside.ts"]}',
        '{"files":["src\\\\example.ts"]}',
        '{"files":[],"complete":true}',
        'not json'
    ])('rejects malformed or noncanonical manifest %s', (json) => {
        expect(() => observeBuildEvidence(
            BUILD_MANIFEST_PREFIX + json, false, ['src/example.ts']
        )).toThrow();
    });

    it('rejects multiple reports rather than selecting a convenient manifest', () => {
        expect(() => observeBuildEvidence(
            `${BUILD_MANIFEST_PREFIX}{"files":[]}\n${BUILD_MANIFEST_PREFIX}{"files":[]}`,
            false, ['src/example.ts']
        )).toThrow('exactly one report');
    });

    it.each([
        { version: 1, coverage: { status: 'NOT_AVAILABLE', coveredFiles: [] } },
        { version: 1, coverage: { status: 'OBSERVED' } },
        { version: 2, coverage: { status: 'NOT_AVAILABLE' } }
    ])('rejects ambiguous evidence %#', (evidence) => {
        expect(buildEvidenceSchema.safeParse(evidence).success).toBe(false);
    });

    it('preserves real command output when the declared protocol fails', async () => {
        const stdout = BUILD_MANIFEST_PREFIX + '{"files":[],"complete":true}';
        const result = await new BuildSyntaxOracle(process.cwd()).evaluate({
            required: true,
            requiredFiles: ['src/example.ts'],
            config: {
                command: process.execPath,
                args: ['-e', `console.log(${JSON.stringify(stdout)})`],
                timeoutMs: 5_000,
                envAllowList: []
            }
        });
        expect(result).toMatchObject({
            status: 'EXECUTION_ERROR',
            evidence: {
                exitCode: 0,
                stdout: stdout + '\n',
                stdoutTruncated: false,
                executionError: expect.stringContaining('Build manifest protocol')
            }
        });
    });
});
