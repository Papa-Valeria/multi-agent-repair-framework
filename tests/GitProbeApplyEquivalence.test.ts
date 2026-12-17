import {
    afterEach,
    describe,
    expect,
    it
} from '@jest/globals';

import {
    execFile
} from 'node:child_process';

import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';

import {
    promisify
} from 'node:util';

import {
    GitManager
} from '../src/git/GitManager.js';
import { createFullReplacementDiff } from '../src/git/UnifiedDiff.js';

import type {
    PatchScope
} from '../src/git/GitManager.js';

const execFileAsync =
    promisify(
        execFile
    );

const createdDirectories:
    string[] = [];

const TARGET_FILE =
    'src/target.ts';

const BASE_CONTENT = [
    'export function alpha(): number {',
    '  return 1;',
    '}',
    '',
    'export function beta(): number {',
    '  return 2;',
    '}',
    '',
    'export function gamma(): number {',
    '  return 3;',
    '}',
    ''
].join('\n');

const MODIFIED_CONTENT = [
    'export function alpha(): number {',
    '  return 10;',
    '}',
    '',
    'export function beta(): number {',
    '  return 2;',
    '}',
    '',
    'export function gamma(): number {',
    '  return 30;',
    '}',
    ''
].join('\n');

const scope:
    PatchScope = {
    category:
        'REPAIR',

    targetFiles: [
        TARGET_FILE
    ],

    testFiles:
        []
};

const normalizeLineEndings = (
    content: string
): string => {
    return content.replace(
        /\r\n/g,
        '\n'
    );
};

const expectFileContent = async (
    repoRoot: string,
    expectedContent: string
): Promise<void> => {
    const actualContent =
        await fs.readFile(
            path.join(
                repoRoot,
                TARGET_FILE
            ),
            'utf8'
        );

    expect(
        normalizeLineEndings(
            actualContent
        )
    ).toBe(
        normalizeLineEndings(
            expectedContent
        )
    );
};

const runGit = async (
    repoRoot: string,
    args: readonly string[]
): Promise<string> => {
    const result =
        await execFileAsync(
            'git',
            [
                ...args
            ],
            {
                cwd:
                    repoRoot
            }
        );

    return result.stdout;
};

const createRepository =
    async (initialContent = BASE_CONTENT): Promise<string> => {
        const repoRoot =
            await fs.mkdtemp(
                path.join(
                    os.tmpdir(),
                    'be-p1-16-'
                )
            );

        createdDirectories.push(
            repoRoot
        );

        await runGit(
            repoRoot,
            [
                'init'
            ]
        );

        /*
         * Il fixture deve essere indipendente dalla configurazione
         * Git globale della macchina che esegue il test.
         */
        await runGit(
            repoRoot,
            [
                'config',
                'core.autocrlf',
                'false'
            ]
        );

        await runGit(
            repoRoot,
            [
                'config',
                'user.name',
                'BE-P1-16 Test'
            ]
        );

        await runGit(
            repoRoot,
            [
                'config',
                'user.email',
                'be-p1-16@example.invalid'
            ]
        );

        const targetPath =
            path.join(
                repoRoot,
                TARGET_FILE
            );

        await fs.mkdir(
            path.dirname(
                targetPath
            ),
            {
                recursive:
                    true
            }
        );

        await fs.writeFile(
            targetPath,
            initialContent,
            'utf8'
        );

        await runGit(
            repoRoot,
            [
                'add',
                '--',
                TARGET_FILE
            ]
        );

        await runGit(
            repoRoot,
            [
                'commit',
                '-m',
                'Initial fixture'
            ]
        );

        return repoRoot;
    };

const createPatch =
    async (
        repoRoot: string
    ): Promise<string> => {
        const targetPath =
            path.join(
                repoRoot,
                TARGET_FILE
            );

        await fs.writeFile(
            targetPath,
            MODIFIED_CONTENT,
            'utf8'
        );

        const patch =
            await runGit(
                repoRoot,
                [
                    'diff',
                    '--',
                    TARGET_FILE
                ]
            );

        /*
         * Probe e apply devono partire esattamente
         * dallo stesso stato del repository.
         */
        await runGit(
            repoRoot,
            [
                'checkout',
                '--',
                TARGET_FILE
            ]
        );

        return patch;
    };

const listTemporaryPatchFiles =
    async (
        repoRoot: string
    ): Promise<string[]> => {
        const entries =
            await fs.readdir(
                repoRoot
            );

        return entries.filter(
            (entry) =>
                entry.startsWith(
                    '.tmp_'
                ) &&
                entry.endsWith(
                    '.patch'
                )
        );
    };

afterEach(
    async () => {
        for (
            const directory of
            createdDirectories.splice(0)
        ) {
            await fs.rm(
                directory,
                {
                    recursive:
                        true,

                    force:
                        true
                }
            );
        }
    }
);

describe('canonical Human Override patch application', () => {
    it.each([
        ['add LF', 'last \t', 'last \t\n', ''],
        ['remove LF', 'last \t\n', 'last \t', ''],
        ['add CRLF', 'last \t', 'last \t\r\n', 'first\r\n'],
        ['remove CRLF with mixed endings', 'last \t\r\n', 'last \t', 'first\r\nmiddle\n']
    ])('probes and applies an EOF-only change: %s', async (_label, oldTail, newTail, prefix) => {
        const original = prefix + oldTail;
        const repoRoot = await createRepository(original);
        const manager = new GitManager(repoRoot);
        const target = path.join(repoRoot, TARGET_FILE);
        const patch = createFullReplacementDiff(TARGET_FILE, original, prefix + newTail, 'MODIFIED')!;

        expect(await manager.evaluateApplicability(patch, scope, true)).toMatchObject({ status: 'FAIL' });
        await expect(manager.applyPatch(patch, scope, 'GIT')).rejects.toThrow('NO_OP_CHANGE_GROUP');
        expect(await manager.evaluateApplicability(patch, scope, true, 'CANONICAL')).toMatchObject({
            status: 'PASS', evidence: { applyMode: 'GIT' }
        });
        expect(await fs.readFile(target)).toEqual(Buffer.from(original));
        await expect(manager.applyPatch(patch, scope, 'GIT', 'CANONICAL')).resolves.toBe('GIT');
        expect(await fs.readFile(target)).toEqual(Buffer.from(prefix + newTail));
        expect(await listTemporaryPatchFiles(repoRoot)).toEqual([]);
    });

    it('rejects false EOF-only changes before probe and apply can mutate the fixture', async () => {
        const original = 'same\nsame\nlast \t\r\n';
        const repoRoot = await createRepository(original);
        const manager = new GitManager(repoRoot);
        const marker = '\\ No newline at end of file';
        const patch = (start: number, body: string, count = 1, file = TARGET_FILE) =>
            `--- a/${file}\n+++ b/${file}\n@@ -${start},${count} +${start},${count} @@\n${body}\n`;
        const cases = [
            [patch(3, '-last \t\r\n+last \t\r'), scope, 'NO_OP_CHANGE_GROUP'],
            [patch(3, `-last \t\n${marker}\n+last \t\n${marker}`), scope, 'NO_OP_CHANGE_GROUP'],
            [patch(3, `-last \t\r\n+last \t\n${marker}\n${marker}`), scope, 'NO_OP_CHANGE_GROUP'],
            [patch(2, `-same\n-last \t\r\n+same\n${marker}\n+last \t`, 2), scope, 'NO_OP_CHANGE_GROUP'],
            [patch(1, `-same\n+same\n${marker}`), scope, 'fine file'],
            [patch(3, `-last \t\n+last \t\n${marker}`), scope, 'fine file'],
            [patch(3, `-last \t\n${marker}\n+last \t\r`), scope, 'fine file'],
            [patch(3, `-last \t\r\n+last \t\n${marker}`, 2), scope, 'HUNK_COUNT_MISMATCH'],
            [patch(3, `-last \t\r\n+last \t\n${marker}`, 1, '../outside'), scope, 'fuori dal repository'],
            [patch(3, `-last \t\r\n+last \t\n${marker}`), { ...scope, testFiles: [TARGET_FILE] }, TARGET_FILE]
        ] as const;

        for (const [diff, patchScope, reason] of cases) {
            const probe = await manager.evaluateApplicability(diff, patchScope, true, 'CANONICAL');
            expect(probe).toMatchObject({ status: 'FAIL', evidence: { applyMode: 'NOT_APPLICABLE' } });
            expect(probe.summary).toContain(reason);
            await expect(manager.applyPatch(diff, patchScope, 'GIT', 'CANONICAL')).rejects.toThrow(reason);
        }
        expect(await fs.readFile(path.join(repoRoot, TARGET_FILE))).toEqual(Buffer.from(original));
        expect(await runGit(repoRoot, ['status', '--porcelain'])).toBe('');
    });

    it.each([
        ['LF with terminal spaces and tabs', '\told  \nlast\n', '\tnew  \nlast \t\n'],
        ['CRLF', '\told \r\nlast\r\n', '\tnew \r\nlast \t\r\n'],
        ['mixed EOL', 'old\r\nmiddle\nlast\r\n', 'new\r\nmiddle\nlast \t\r\n'],
        ['explicit EOF markers', 'old\nlast \t', 'new\nlast \t']
    ])('probes and applies exact bytes: %s', async (_label, original, edited) => {
        const repoRoot = await createRepository(original);
        const manager = new GitManager(repoRoot);
        const target = path.join(repoRoot, TARGET_FILE);
        const head = await manager.getHead();
        const patch = createFullReplacementDiff(TARGET_FILE, original, edited, 'MODIFIED')!;

        const probe = await manager.evaluateApplicability(patch, scope, true, 'CANONICAL');
        expect(probe).toMatchObject({ status: 'PASS', evidence: { applyMode: 'GIT' } });
        expect(await fs.readFile(target)).toEqual(Buffer.from(original));
        expect(await runGit(repoRoot, ['status', '--porcelain'])).toBe('');
        await expect(manager.applyPatch(patch, scope, 'GIT', 'CANONICAL')).resolves.toBe('GIT');
        expect(await fs.readFile(target)).toEqual(Buffer.from(edited));
        expect(await listTemporaryPatchFiles(repoRoot)).toEqual([]);
        expect(await manager.rollback(head)).toMatchObject({ status: 'SUCCESS' });
        expect(await manager.getHead()).toBe(head);
        expect(await fs.readFile(target)).toEqual(Buffer.from(original));
        expect(await runGit(repoRoot, ['status', '--porcelain'])).toBe('');
    });

    it('applies CREATE with final LF without touching the protected test', async () => {
        const repoRoot = await createRepository();
        const manager = new GitManager(repoRoot);
        const target = 'src/new.ts';
        const createScope: PatchScope = { category: 'CREATE', targetFiles: [target], testFiles: [TARGET_FILE] };
        const content = 'export const value = 1; \t\n';
        const patch = createFullReplacementDiff(target, '', content, 'NEW')!;

        expect(await manager.evaluateApplicability(patch, createScope, true, 'CANONICAL')).toMatchObject({
            status: 'PASS', evidence: { applyMode: 'GIT' }
        });
        await manager.applyPatch(patch, createScope, 'GIT', 'CANONICAL');
        expect(await fs.readFile(path.join(repoRoot, target))).toEqual(Buffer.from(content));
        expect(await fs.readFile(path.join(repoRoot, TARGET_FILE))).toEqual(Buffer.from(BASE_CONTENT));
        const probeAgain = await manager.evaluateApplicability(patch, createScope, true, 'CANONICAL');
        expect(probeAgain).toMatchObject({ status: 'FAIL' });
        await expect(manager.applyPatch(patch, createScope, 'GIT', 'CANONICAL')).rejects.toThrow('già esistente');
    });

    it('rejects whitespace-mismatched old content without compatibility or FUZZY fallback', async () => {
        const original = 'old  value\n';
        const repoRoot = await createRepository(original);
        await runGit(repoRoot, ['config', 'apply.ignoreWhitespace', 'change']);
        const manager = new GitManager(repoRoot);
        const patch = createFullReplacementDiff(TARGET_FILE, 'old value\n', 'new value\n', 'MODIFIED')!;

        const probe = await manager.evaluateApplicability(patch, scope, true, 'CANONICAL');
        expect(probe).toMatchObject({ status: 'FAIL', evidence: { applyMode: 'NOT_APPLICABLE' } });
        await expect(manager.applyPatch(patch, scope, 'GIT', 'CANONICAL')).rejects.toThrow('Git ha rifiutato');
        await expect(manager.applyPatch(patch, scope, 'FUZZY', 'CANONICAL')).rejects.toThrow('richiede applicabilità Git');
        expect(await fs.readFile(path.join(repoRoot, TARGET_FILE))).toEqual(Buffer.from(original));
        expect(await runGit(repoRoot, ['status', '--porcelain'])).toBe('');

        const compatible = await manager.evaluateApplicability(patch, scope, true);
        expect(compatible).toMatchObject({ status: 'PASS', evidence: { applyMode: 'GIT' } });
        await expect(manager.applyPatch(patch, scope, 'GIT')).resolves.toBe('GIT');
        expect(await fs.readFile(path.join(repoRoot, TARGET_FILE))).toEqual(Buffer.from('new value\n'));
    });

    it('rejects a patch that includes a protected test, even alongside an allowed edit', async () => {
        const repoRoot = await createRepository();
        const manager = new GitManager(repoRoot);
        const protectedFile = 'protected.test.ts';
        const protectedPath = path.join(repoRoot, protectedFile);
        await fs.writeFile(protectedPath, 'authoritative\n');
        const patch = createFullReplacementDiff(TARGET_FILE, BASE_CONTENT, MODIFIED_CONTENT, 'MODIFIED')! +
            createFullReplacementDiff(protectedFile, 'authoritative\n', 'changed\n', 'MODIFIED')!;
        const protectedScope = { ...scope, testFiles: [protectedFile] };

        const probe = await manager.evaluateApplicability(patch, protectedScope, true, 'CANONICAL');
        expect(probe).toMatchObject({ status: 'FAIL', evidence: { applyMode: 'NOT_APPLICABLE' } });
        expect(probe.summary).toContain(protectedFile);
        await expect(manager.applyPatch(patch, protectedScope, 'GIT', 'CANONICAL')).rejects.toThrow(protectedFile);
        expect(await fs.readFile(path.join(repoRoot, TARGET_FILE))).toEqual(Buffer.from(BASE_CONTENT));
        expect(await fs.readFile(protectedPath)).toEqual(Buffer.from('authoritative\n'));
    });
});

describe(
    'BE-P1-16 - Git probe/apply equivalence',
    () => {
        it(
            'applica realmente una patch certificata GIT sullo stesso repository state',
            async () => {
                const repoRoot =
                    await createRepository();

                const manager =
                    new GitManager(
                        repoRoot
                    );

                const patch =
                    await createPatch(
                        repoRoot
                    );

                expect(
                    patch.trim().length
                ).toBeGreaterThan(
                    0
                );

                await expectFileContent(
                    repoRoot,
                    BASE_CONTENT
                );

                expect(
                    await manager
                        .isWorkingTreeClean()
                ).toBe(
                    true
                );

                const applicability =
                    await manager
                        .evaluateApplicability(
                            patch,
                            scope,
                            true
                        );

                expect(
                    applicability.status
                ).toBe(
                    'PASS'
                );

                expect(
                    applicability.evidence
                        .applyMode
                ).toBe(
                    'GIT'
                );

                expect(
                    applicability.evidence
                        .patchHash
                ).toBe(
                    manager.computePatchHash(
                        patch
                    )
                );

                /*
                 * Il probe deve essere osservazionalmente
                 * privo di effetti sul repository.
                 */
                await expectFileContent(
                    repoRoot,
                    BASE_CONTENT
                );

                expect(
                    await manager
                        .isWorkingTreeClean()
                ).toBe(
                    true
                );

                /*
                 * Narrowing reale TypeScript.
                 */
                if (
                    applicability.evidence
                        .applyMode !== 'GIT'
                ) {
                    throw new Error(
                        'Il probe doveva certificare GIT.'
                    );
                }

                const actualMode =
                    await manager.applyPatch(
                        patch,
                        scope,
                        applicability.evidence
                            .applyMode
                    );

                expect(
                    actualMode
                ).toBe(
                    'GIT'
                );

                await expectFileContent(
                    repoRoot,
                    MODIFIED_CONTENT
                );

                expect(
                    await manager
                        .isWorkingTreeClean()
                ).toBe(
                    false
                );
            }
        );

        it(
            'mantiene equivalenza probe/apply con modifiche in zone diverse del file',
            async () => {
                const repoRoot =
                    await createRepository();

                const manager =
                    new GitManager(
                        repoRoot
                    );

                const patch =
                    await createPatch(
                        repoRoot
                    );

                expect(
                    patch
                ).toContain(
                    'return 10;'
                );

                expect(
                    patch
                ).toContain(
                    'return 30;'
                );

                const applicability =
                    await manager
                        .evaluateApplicability(
                            patch,
                            scope,
                            true
                        );

                expect(
                    applicability.status
                ).toBe(
                    'PASS'
                );

                expect(
                    applicability.evidence
                        .applyMode
                ).toBe(
                    'GIT'
                );

                if (
                    applicability.evidence
                        .applyMode !== 'GIT'
                ) {
                    throw new Error(
                        'La patch doveva essere certificata GIT.'
                    );
                }

                const actualMode =
                    await manager.applyPatch(
                        patch,
                        scope,
                        applicability.evidence
                            .applyMode
                    );

                expect(
                    actualMode
                ).toBe(
                    'GIT'
                );

                await expectFileContent(
                    repoRoot,
                    MODIFIED_CONTENT
                );
            }
        );

        it(
            'il probe GIT non modifica HEAD né working tree',
            async () => {
                const repoRoot =
                    await createRepository();

                const manager =
                    new GitManager(
                        repoRoot
                    );

                const initialHead =
                    await manager.getHead();

                const patch =
                    await createPatch(
                        repoRoot
                    );

                expect(
                    await manager
                        .isWorkingTreeClean()
                ).toBe(
                    true
                );

                const applicability =
                    await manager
                        .evaluateApplicability(
                            patch,
                            scope,
                            true
                        );

                expect(
                    applicability.status
                ).toBe(
                    'PASS'
                );

                expect(
                    applicability.evidence
                        .applyMode
                ).toBe(
                    'GIT'
                );

                expect(
                    await manager.getHead()
                ).toBe(
                    initialHead
                );

                expect(
                    await manager
                        .isWorkingTreeClean()
                ).toBe(
                    true
                );

                await expectFileContent(
                    repoRoot,
                    BASE_CONTENT
                );
            }
        );

        it(
            'rimuove il file patch temporaneo dopo il probe',
            async () => {
                const repoRoot =
                    await createRepository();

                const manager =
                    new GitManager(
                        repoRoot
                    );

                const patch =
                    await createPatch(
                        repoRoot
                    );

                expect(
                    await listTemporaryPatchFiles(
                        repoRoot
                    )
                ).toEqual(
                    []
                );

                const applicability =
                    await manager
                        .evaluateApplicability(
                            patch,
                            scope,
                            true
                        );

                expect(
                    applicability.status
                ).toBe(
                    'PASS'
                );

                expect(
                    applicability.evidence
                        .applyMode
                ).toBe(
                    'GIT'
                );

                expect(
                    await listTemporaryPatchFiles(
                        repoRoot
                    )
                ).toEqual(
                    []
                );
            }
        );

        it(
            'rimuove il file patch temporaneo dopo l apply',
            async () => {
                const repoRoot =
                    await createRepository();

                const manager =
                    new GitManager(
                        repoRoot
                    );

                const patch =
                    await createPatch(
                        repoRoot
                    );

                const applicability =
                    await manager
                        .evaluateApplicability(
                            patch,
                            scope,
                            true
                        );

                expect(
                    applicability.evidence
                        .applyMode
                ).toBe(
                    'GIT'
                );

                if (
                    applicability.evidence
                        .applyMode !== 'GIT'
                ) {
                    throw new Error(
                        'La patch doveva essere certificata GIT.'
                    );
                }

                await manager.applyPatch(
                    patch,
                    scope,
                    applicability.evidence
                        .applyMode
                );

                expect(
                    await listTemporaryPatchFiles(
                        repoRoot
                    )
                ).toEqual(
                    []
                );

                await expectFileContent(
                    repoRoot,
                    MODIFIED_CONTENT
                );
            }
        );

        it(
            'non ricertifica GIT la stessa patch dopo che lo stato del repository è cambiato',
            async () => {
                const repoRoot =
                    await createRepository();

                const manager =
                    new GitManager(
                        repoRoot
                    );

                const patch =
                    await createPatch(
                        repoRoot
                    );

                const firstProbe =
                    await manager
                        .evaluateApplicability(
                            patch,
                            scope,
                            true
                        );

                expect(
                    firstProbe.status
                ).toBe(
                    'PASS'
                );

                expect(
                    firstProbe.evidence
                        .applyMode
                ).toBe(
                    'GIT'
                );

                if (
                    firstProbe.evidence
                        .applyMode !== 'GIT'
                ) {
                    throw new Error(
                        'Il primo probe doveva certificare GIT.'
                    );
                }

                await manager.applyPatch(
                    patch,
                    scope,
                    firstProbe.evidence
                        .applyMode
                );

                await expectFileContent(
                    repoRoot,
                    MODIFIED_CONTENT
                );

                /*
                 * Il repository non è più nello stato
                 * certificato dal primo probe.
                 */
                const secondProbe =
                    await manager
                        .evaluateApplicability(
                            patch,
                            scope,
                            true
                        );

                expect(
                    secondProbe.evidence
                        .applyMode
                ).not.toBe(
                    'GIT'
                );
            }
        );

        it(
            'rollback ripristina HEAD, working tree e contenuto dopo apply',
            async () => {
                const repoRoot =
                    await createRepository();

                const manager =
                    new GitManager(
                        repoRoot
                    );

                const initialHead =
                    await manager.getHead();

                const patch =
                    await createPatch(
                        repoRoot
                    );

                const applicability =
                    await manager
                        .evaluateApplicability(
                            patch,
                            scope,
                            true
                        );

                expect(
                    applicability.status
                ).toBe(
                    'PASS'
                );

                expect(
                    applicability.evidence
                        .applyMode
                ).toBe(
                    'GIT'
                );

                if (
                    applicability.evidence
                        .applyMode !== 'GIT'
                ) {
                    throw new Error(
                        'La patch doveva essere certificata GIT.'
                    );
                }

                await manager.applyPatch(
                    patch,
                    scope,
                    applicability.evidence
                        .applyMode
                );

                await expectFileContent(
                    repoRoot,
                    MODIFIED_CONTENT
                );

                expect(
                    await manager
                        .isWorkingTreeClean()
                ).toBe(
                    false
                );

                const rollback =
                    await manager.rollback(
                        initialHead
                    );

                expect(
                    rollback.status
                ).toBe(
                    'SUCCESS'
                );

                expect(
                    rollback.finalHead
                ).toBe(
                    initialHead
                );

                expect(
                    rollback.repositoryClean
                ).toBe(
                    true
                );

                expect(
                    rollback.workingTreeStatus
                ).toBe(
                    ''
                );

                await expectFileContent(
                    repoRoot,
                    BASE_CONTENT
                );

                expect(
                    await manager
                        .isWorkingTreeClean()
                ).toBe(
                    true
                );
            },
            30_000
        );
    }
);
