import { createHash } from 'node:crypto';
import { z } from 'zod';
import { normalizeFingerprintPathV1 } from '../types/experimentV5.js';

export const BUILD_MANIFEST_PREFIX = 'BUILD_FILE_MANIFEST_V1 ';

const fileSchema = z.string().min(1).refine((file) =>
    file === normalizeFingerprintPathV1(file) &&
    !file.startsWith('/') && !file.includes(':') &&
    file.split('/').every((part) => part !== '' && part !== '.' && part !== '..')
);
const filesSchema = z.array(fileSchema).refine(
    (files) => new Set(files).size === files.length
);
export const buildManifestSchema = z.object({
    files: filesSchema
}).strict();

export const buildEvidenceSchema = z.object({
    version: z.literal(1),
    coverage: z.discriminatedUnion('status', [
        z.object({ status: z.literal('NOT_AVAILABLE') }).strict(),
        z.object({
            status: z.literal('OBSERVED'),
            requiredFiles: filesSchema.refine((files) => files.length > 0),
            manifest: buildManifestSchema,
            manifestHash: z.string().regex(/^[a-f0-9]{64}$/)
        }).strict()
    ])
}).strict();

export interface BuildEvidenceV1 {
    readonly version: 1;
    readonly coverage:
        | { readonly status: 'NOT_AVAILABLE' }
        | {
            readonly status: 'OBSERVED';
            readonly requiredFiles: readonly string[];
            readonly manifest: { readonly files: readonly string[] };
            readonly manifestHash: string;
        };
}

export const buildManifestHash = (
    manifest: { readonly files: readonly string[] }
): string => createHash('sha256')
    .update(JSON.stringify({ files: manifest.files }), 'utf8')
    .digest('hex');

export const observeBuildEvidence = (
    stdout: string,
    stdoutTruncated: boolean,
    requiredFiles: readonly string[]
): BuildEvidenceV1 => {
    const lines = stdout.split(/\r?\n/).filter(
        (line) => line.startsWith(BUILD_MANIFEST_PREFIX)
    );
    if (lines.length === 0 || stdoutTruncated || requiredFiles.length === 0) {
        return { version: 1, coverage: { status: 'NOT_AVAILABLE' } };
    }
    if (lines.length !== 1) {
        throw new Error('Build manifest protocol requires exactly one report.');
    }
    const manifest = buildManifestSchema.parse(
        JSON.parse(lines[0]!.slice(BUILD_MANIFEST_PREFIX.length))
    );
    return buildEvidenceSchema.parse({
        version: 1,
        coverage: {
            status: 'OBSERVED',
            requiredFiles: [...new Set(requiredFiles.map(normalizeFingerprintPathV1))],
            manifest,
            manifestHash: buildManifestHash(manifest)
        }
    });
};
