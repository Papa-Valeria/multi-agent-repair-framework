import { z } from 'zod';
import type { ParsedTestSummary, TestResultParser } from './TestResultParser.js';

const count = z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER);
const resultSchema = z.object({
    numTotalTests: count,
    numPassedTests: count,
    numFailedTests: count,
    numPendingTests: count,
    numTodoTests: count,
    success: z.boolean(),
    testResults: z.array(z.object({
        status: z.enum(['passed', 'failed', 'focused', 'skipped']),
        message: z.string(),
        assertionResults: z.array(z.object({
            fullName: z.string(),
            status: z.enum(['passed', 'failed', 'pending', 'todo', 'disabled']),
            failureMessages: z.array(z.string())
        }))
    }))
});

export class JestResultParser implements TestResultParser {
    public readonly output = 'STDOUT';

    public parse(output: string): ParsedTestSummary | null {
        let value: unknown;
        try {
            value = JSON.parse(output);
        } catch {
            return null;
        }
        const parsed = resultSchema.safeParse(value);
        if (!parsed.success) return null;
        const result = parsed.data;
        const assertions = result.testResults.flatMap((suite) => suite.assertionResults);
        const skippedTests = result.numPendingTests + result.numTodoTests;
        if (!Number.isSafeInteger(skippedTests) ||
            result.numPassedTests + result.numFailedTests + skippedTests !== result.numTotalTests ||
            assertions.length !== result.numTotalTests ||
            assertions.filter((test) => test.status === 'passed').length !== result.numPassedTests ||
            assertions.filter((test) => test.status === 'failed').length !== result.numFailedTests ||
            assertions.filter((test) => test.status === 'pending' || test.status === 'disabled' || test.status === 'todo').length !== skippedTests ||
            result.testResults.some((suite) => suite.status === 'passed' &&
                suite.assertionResults.some((test) => test.status === 'failed'))) return null;
        const runnerErrors = result.testResults.filter((suite) =>
            suite.status === 'failed' && !suite.assertionResults.some((test) => test.status === 'failed'));
        const executionError = runnerErrors.length > 0
            ? runnerErrors.map((suite) => suite.message).join('\n') || 'Jest failed before executing assertions.'
            : !result.success && result.numFailedTests === 0 && skippedTests === 0 && result.numTotalTests > 0
                ? 'Jest reported an unsuccessful execution without assertion failures.'
                : undefined;
        return {
            totalTests: result.numTotalTests,
            passedTests: result.numPassedTests,
            failedTests: result.numFailedTests,
            skippedTests,
            // Jest has no pytest xfail/xpass categories; runner errors are not test counts.
            xfailedTests: 0,
            xpassedTests: 0,
            errorTests: 0,
            zeroTestsCollected: result.numTotalTests === 0,
            ...(executionError ? { executionError } : {}),
            failureDetails: result.testResults.flatMap((suite) => suite.assertionResults
                .filter((test) => test.status === 'failed')
                .map((test) => ({
                    testName: test.fullName,
                    assertionMessage: test.failureMessages.join('\n'),
                    stackTrace: test.failureMessages.join('\n')
                })))
        };
    }
}
