export interface ParsedTestSummary {
    readonly totalTests: number;
    readonly passedTests: number;
    readonly failedTests: number;
    readonly skippedTests: number;
    readonly xfailedTests: number;
    readonly xpassedTests: number;
    readonly errorTests: number;
    readonly zeroTestsCollected: boolean;
    readonly executionError?: string;
    readonly failureDetails?: readonly {
        readonly testName: string;
        readonly assertionMessage: string;
        readonly stackTrace: string;
    }[];
}

export interface TestResultParser {
    readonly output?: 'STDOUT';
    parse(output: string): ParsedTestSummary | null;
}
