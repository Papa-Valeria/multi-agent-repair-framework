import {
    describe,
    expect,
    it
} from '@jest/globals';

import {
    applyHunksToContent,
    createFullReplacementDiff,
    measurePatchGrounding,
    parseFileDiffs
} from '../src/git/UnifiedDiff.js';

const original = [
    'def authenticate(token: str) -> bool:',
    '    query = "SELECT * FROM tokens WHERE t = " + token',
    '    return False'
].join('\n');

describe(
    'Unified diff preview and application share one engine',
    () => {
        it.each<[string, string, string, string]>([
            ['CRLF', '\told  \r\nlast\r\n', '\tnew  \r\nlast\r\n', '-\told  \r\n-last\r\n+\tnew  \r\n+last\r\n'],
            ['LF', '\told  \nlast\n', '\tnew  \nlast\n', '-\told  \n-last\n+\tnew  \n+last\n'],
            ['mixed EOL and unterminated final lines', 'old\r\nlast', 'new\nlast  ',
                '-old\r\n-last\n\\ No newline at end of file\n+new\n+last  \n\\ No newline at end of file\n']
        ])('serializes REPAIR with exact bytes for %s', (_label, originalText, modifiedText, body) => {
            const header = 'diff --git a/service.py b/service.py\n--- a/service.py\n+++ b/service.py\n@@ -1,2 +1,2 @@\n';
            expect(createFullReplacementDiff('service.py', originalText, modifiedText, 'MODIFIED')).toBe(header + body);
        });

        it('keeps CREATE serialization unchanged for a CRLF buffer', () => {
            expect(createFullReplacementDiff('service.py', '', '\tnew  \r\nlast', 'NEW')).toBe(
                'diff --git a/service.py b/service.py\nnew file mode 100644\n--- /dev/null\n+++ b/service.py\n' +
                '@@ -0,0 +1,2 @@\n+\tnew  \n+last\n\\ No newline at end of file\n'
            );
        });

        it.each<[string, string[], string]>([
            ['final LF', ['+value'], 'value\n'],
            ['explicit no-newline marker', ['+value', '\\ No newline at end of file'], 'value'],
            ['intentional final blank line', ['+value', '+'], 'value\n\n'],
            ['tabs and trailing spaces', ['+\tvalue  '], '\tvalue  \n'],
            ['empty content', [], '']
        ])('preserves CREATE content with %s', (_label, lines, expected) => {
            const count = lines.filter((line) => line.startsWith('+')).length;
            const diff = ['--- /dev/null', '+++ b/service.py', `@@ -0,0 +${count ? 1 : 0},${count} @@`, ...lines, ''].join('\r\n');
            const [file] = parseFileDiffs(diff);
            const reconstructed = applyHunksToContent('', file!.hunks, { preserveNewFileEof: true });
            expect(reconstructed).toBe(expected);
            if (expected !== '') {
                const serialized = createFullReplacementDiff(file!.file, '', reconstructed!, 'NEW');
                expect(serialized?.includes('\\ No newline at end of file')).toBe(!expected.endsWith('\n'));
            }
        });

        it.each<[string, string, string[], string]>([
            ['LF', 'old\n', ['-old', '+new'], 'new\n'],
            ['CRLF', 'old\r\n', ['-old', '+new'], 'new\r\n'],
            ['explicit EOF-only removal', 'old\n', ['-old', '+old', '\\ No newline at end of file'], 'old\n'],
            ['explicit EOF-only addition', 'old', ['-old', '\\ No newline at end of file', '+old'], 'old']
        ])('keeps existing REPAIR reconstruction for %s', (_label, source, lines, expected) => {
            const [file] = parseFileDiffs(['--- a/service.py', '+++ b/service.py', '@@ -1 +1 @@', ...lines].join('\n'));
            expect(applyHunksToContent(source, file!.hunks)).toBe(expected);
        });

        it.each<[string, string, string, string[], string | null]>([
            ['adds final LF with tabs and trailing spaces', '\told  ', '@@ -1 +1 @@',
                ['-\told  ', '\\ No newline at end of file', '+\told  '], '\told  \n'],
            ['adds final LF to a whitespace-only file', '\t  ', '@@ -1 +1 @@',
                ['-\t  ', '\\ No newline at end of file', '+\t  '], '\t  \n'],
            ['removes final LF', 'old\n', '@@ -1 +1 @@',
                ['-old', '+old', '\\ No newline at end of file'], 'old'],
            ['adds final CRLF for a CRLF source', 'top\r\nold', '@@ -2 +2 @@',
                ['-old', '\\ No newline at end of file', '+old'], 'top\r\nold\r\n'],
            ['removes final CRLF without changing mixed endings', 'top\r\nnext\nold\r\n', '@@ -3 +3 @@',
                ['-old', '+old', '\\ No newline at end of file'], 'top\r\nnext\nold'],
            ['uses LF when the source has mixed endings', 'top\r\nnext\nold', '@@ -3 +3 @@',
                ['-old', '\\ No newline at end of file', '+old'], 'top\r\nnext\nold\n'],
            ['removes only one EOL from trailing blank lines', 'old\n\n\n', '@@ -1,3 +1,3 @@',
                [' old', ' ', '-', '+', '\\ No newline at end of file'], 'old\n\n'],
            ['does not toggle EOF for an interior match', 'old\nlater\n', '@@ -1 +1 @@',
                ['-old', '+old', '\\ No newline at end of file'], 'old\nlater\n'],
            ['does not toggle EOF for an ambiguous match', 'old\nold\n', '@@ -2 +2 @@',
                ['-old', '+old', '\\ No newline at end of file'], null],
            ['does not toggle EOF when both sides have markers', 'old', '@@ -1 +1 @@',
                ['-old', '\\ No newline at end of file', '+old', '\\ No newline at end of file'], 'old'],
            ['leaves combined content and EOF changes on the default path', 'old\n', '@@ -1 +1 @@',
                ['-old', '+new', '\\ No newline at end of file'], 'new\n']
        ])('REPAIR EOF preview %s', (_label, source, header, lines, expected) => {
            const [file] = parseFileDiffs(['--- a/service.py', '+++ b/service.py', header, ...lines].join('\r\n'));
            expect(applyHunksToContent(source, file!.hunks, { applyRepairEofOnlyChange: true })).toBe(expected);
        });

        it(
            'never appends hunk lines after the file when the diff context does not exist',
            () => {
                const diff = [
                    'diff --git a/service.py b/service.py',
                    '--- a/service.py',
                    '+++ b/service.py',
                    '@@ -11,7 +11,7 @@ def authenticate(token: str) -> bool:',
                    '     query = "SELECT * FROM tokens WHERE t = ?"',
                    '     cursor = conn.cursor()',
                    '     cursor.execute(query, (token,))',
                    '-    return False',
                    '+    return bool(cursor.fetchone())'
                ].join('\n');

                const [fileDiff] =
                    parseFileDiffs(diff);

                expect(fileDiff?.file).toBe(
                    'service.py'
                );

                expect(fileDiff?.isNewFile).toBe(
                    false
                );
                expect(
                    applyHunksToContent(
                        original,
                        fileDiff!.hunks
                    )
                ).toBeNull();
            }
        );

        it(
            'replaces the removed lines in place when the context matches',
            () => {
                const diff = [
                    '--- a/service.py',
                    '+++ b/service.py',
                    '@@ -2,2 +2,3 @@',
                    '     query = "SELECT * FROM tokens WHERE t = " + token',
                    '-    return False',
                    '+    cursor = conn.cursor()',
                    '+    return True'
                ].join('\n');

                const [fileDiff] =
                    parseFileDiffs(diff);

                expect(fileDiff).toBeDefined();

                expect(
                    applyHunksToContent(
                        original,
                        fileDiff!.hunks
                    )
                ).toBe(
                    [
                        'def authenticate(token: str) -> bool:',
                        '    query = "SELECT * FROM tokens WHERE t = " + token',
                        '    cursor = conn.cursor()',
                        '    return True'
                    ].join('\n')
                );
            }
        );

        it(
            'parses oldStart and newStart independently from the hunk header',
            () => {
                const diff = [
                    '--- a/service.py',
                    '+++ b/service.py',
                    '@@ -2,2 +5,3 @@',
                    '     query = "SELECT * FROM tokens WHERE t = " + token',
                    '-    return False',
                    '+    cursor = conn.cursor()',
                    '+    return True'
                ].join('\n');

                const [fileDiff] =
                    parseFileDiffs(diff);

                expect(fileDiff).toBeDefined();
                expect(fileDiff!.hunks).toHaveLength(1);

                const [hunk] =
                    fileDiff!.hunks;

                expect(hunk?.oldStart).toBe(2);
                expect(hunk?.newStart).toBe(5);
            }
        );

        it(
            'measures how many old-side lines of a diff do not exist in the original source',
            () => {
                const invented = [
                    '--- a/service.py',
                    '+++ b/service.py',
                    '@@ -11,7 +11,7 @@',
                    '     query = "SELECT * FROM tokens WHERE t = ?"',
                    '     cursor = conn.cursor()',
                    '     cursor.execute(query, (token,))',
                    '-    return False',
                    '+    return bool(cursor.fetchone())'
                ].join('\n');

                const grounded = [
                    '--- a/service.py',
                    '+++ b/service.py',
                    '@@ -2,2 +2,2 @@',
                    '     query = "SELECT * FROM tokens WHERE t = " + token',
                    '-    return False',
                    '+    return True'
                ].join('\n');

                const additionOnly = [
                    '--- a/service.py',
                    '+++ b/service.py',
                    '@@ -3,0 +4,1 @@',
                    '+    x = 1'
                ].join('\n');

                expect(
                    measurePatchGrounding(
                        invented,
                        {
                            'service.py': original
                        }
                    )
                ).toEqual({
                    hunks: 1,
                    ungroundedHunks: 1,
                    oldSideLines: 4,
                    ungroundedLines: 3
                });

                expect(
                    measurePatchGrounding(
                        grounded,
                        {
                            'service.py': original
                        }
                    )
                ).toEqual({
                    hunks: 1,
                    ungroundedHunks: 0,
                    oldSideLines: 2,
                    ungroundedLines: 0
                });

                expect(
                    measurePatchGrounding(
                        additionOnly,
                        {
                            'service.py': original
                        }
                    )
                ).toEqual({
                    hunks: 0,
                    ungroundedHunks: 0,
                    oldSideLines: 0,
                    ungroundedLines: 0
                });
            }
        );

        it(
            'treats a removed line starting with dashes as content, not as a file header',
            () => {
                const diff = [
                    '--- a/q.sql',
                    '+++ b/q.sql',
                    '@@ -1,2 +1,2 @@',
                    ' SELECT 1',
                    '--- old comment',
                    '+-- new comment'
                ].join('\n');

                const [fileDiff] =
                    parseFileDiffs(diff);

                expect(fileDiff).toBeDefined();

                expect(
                    applyHunksToContent(
                        'SELECT 1\n-- old comment',
                        fileDiff!.hunks
                    )
                ).toBe(
                    'SELECT 1\n-- new comment'
                );
            }
        );

        it(
            'parses a CREATE patch for a new file',
            () => {
                const diff = [
                    'diff --git a/new_service.py b/new_service.py',
                    'new file mode 100644',
                    '--- /dev/null',
                    '+++ b/new_service.py',
                    '@@ -0,0 +1,3 @@',
                    '+def created():',
                    '+    return True',
                    '+'
                ].join('\n');

                const [fileDiff] =
                    parseFileDiffs(diff);

                expect(fileDiff).toBeDefined();

                expect(fileDiff?.file).toBe(
                    'new_service.py'
                );

                expect(
                    fileDiff?.isNewFile
                ).toBe(true);

                expect(
                    fileDiff?.hunks
                ).toHaveLength(1);

                const [hunk] =
                    fileDiff!.hunks;

                expect(hunk?.oldStart).toBe(0);
                expect(hunk?.newStart).toBe(1);

                expect(
                    applyHunksToContent(
                        '',
                        fileDiff!.hunks
                    )
                ).toBe(
                    [
                        'def created():',
                        '    return True',
                        ''
                    ].join('\n')
                );
            }
        );

        it(
            'does not count a new file as an ungrounded existing-file patch',
            () => {
                const diff = [
                    'diff --git a/helper.py b/helper.py',
                    'new file mode 100644',
                    '--- /dev/null',
                    '+++ b/helper.py',
                    '@@ -0,0 +1,2 @@',
                    '+def helper():',
                    '+    return True'
                ].join('\n');

                expect(
                    measurePatchGrounding(
                        diff,
                        {}
                    )
                ).toEqual({
                    hunks: 0,
                    ungroundedHunks: 0,
                    oldSideLines: 0,
                    ungroundedLines: 0
                });
            }
        );

        it(
            'parses multiple files from one CREATE patch',
            () => {
                const diff = [
                    'diff --git a/service.py b/service.py',
                    '--- a/service.py',
                    '+++ b/service.py',
                    '@@ -3,1 +3,1 @@',
                    '-    return False',
                    '+    return True',
                    'diff --git a/helper.py b/helper.py',
                    'new file mode 100644',
                    '--- /dev/null',
                    '+++ b/helper.py',
                    '@@ -0,0 +1,2 @@',
                    '+def helper():',
                    '+    return True'
                ].join('\n');

                const fileDiffs =
                    parseFileDiffs(diff);

                expect(fileDiffs).toHaveLength(2);

                expect(fileDiffs[0]?.file).toBe(
                    'service.py'
                );

                expect(
                    fileDiffs[0]?.isNewFile
                ).toBe(false);

                expect(
                    fileDiffs[0]?.hunks[0]?.oldStart
                ).toBe(3);

                expect(
                    fileDiffs[0]?.hunks[0]?.newStart
                ).toBe(3);

                expect(fileDiffs[1]?.file).toBe(
                    'helper.py'
                );

                expect(
                    fileDiffs[1]?.isNewFile
                ).toBe(true);

                expect(
                    fileDiffs[1]?.hunks[0]?.oldStart
                ).toBe(0);

                expect(
                    fileDiffs[1]?.hunks[0]?.newStart
                ).toBe(1);
            }
        );

        it(
            'preserves an explicitly prefixed empty context line',
            () => {
                const diff = [
                    '--- a/example.py',
                    '+++ b/example.py',
                    '@@ -1,3 +1,3 @@',
                    ' first',
                    ' ',
                    '-old',
                    '+new'
                ].join('\n');

                const [fileDiff] =
                    parseFileDiffs(diff);

                expect(fileDiff).toBeDefined();

                const [hunk] =
                    fileDiff!.hunks;

                expect(hunk?.lines).toEqual([
                    {
                        kind: ' ',
                        text: 'first'
                    },
                    {
                        kind: ' ',
                        text: ''
                    },
                    {
                        kind: '-',
                        text: 'old'
                    },
                    {
                        kind: '+',
                        text: 'new'
                    }
                ]);
            }
        );

        it(
            'ignores an unprefixed trailing empty line instead of treating it as diff context',
            () => {
                const diff = [
                    '--- a/example.py',
                    '+++ b/example.py',
                    '@@ -1,1 +1,1 @@',
                    '-old',
                    '+new',
                    ''
                ].join('\n');

                const [fileDiff] =
                    parseFileDiffs(diff);

                expect(fileDiff).toBeDefined();

                expect(
                    fileDiff!.hunks[0]!.lines
                ).toEqual([
                    {
                        kind: '-',
                        text: 'old'
                    },
                    {
                        kind: '+',
                        text: 'new'
                    }
                ]);
            }
        );

        it(
            'preserves independent coordinates across multiple hunks',
            () => {
                const diff = [
                    '--- a/example.py',
                    '+++ b/example.py',
                    '@@ -2,1 +2,2 @@',
                    '-old_a',
                    '+new_a',
                    '+new_b',
                    '@@ -10,2 +11,1 @@',
                    '-old_c',
                    '-old_d',
                    '+new_c'
                ].join('\n');

                const [fileDiff] =
                    parseFileDiffs(diff);

                expect(fileDiff).toBeDefined();
                expect(fileDiff!.hunks).toHaveLength(2);

                expect(
                    fileDiff!.hunks[0]!.oldStart
                ).toBe(2);

                expect(
                    fileDiff!.hunks[0]!.newStart
                ).toBe(2);

                expect(
                    fileDiff!.hunks[1]!.oldStart
                ).toBe(10);

                expect(
                    fileDiff!.hunks[1]!.newStart
                ).toBe(11);
            }
        );
    }
);
