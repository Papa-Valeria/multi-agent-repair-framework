import { lstat, mkdtemp, readFile, readdir, realpath, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import * as path from 'node:path';
import { parseJUnitReport, type JUnitReport } from './JUnitResultParser.js';
import type { ParsedTestSummary } from './TestResultParser.js';
import { ProcessRunner, type ProcessResult } from './ProcessRunner.js';

export const CANONICAL_JAVA_POM = `<project xmlns="http://maven.apache.org/POM/4.0.0">
  <modelVersion>4.0.0</modelVersion>
  <groupId>local.repairresearch</groupId>
  <artifactId>java-junit-sandbox</artifactId>
  <version>1.0.0</version>
  <properties>
    <project.build.sourceEncoding>UTF-8</project.build.sourceEncoding>
    <maven.compiler.release>21</maven.compiler.release>
  </properties>
  <dependencies>
    <dependency>
      <groupId>org.junit.jupiter</groupId>
      <artifactId>junit-jupiter</artifactId>
      <version>5.11.4</version>
      <scope>test</scope>
    </dependency>
  </dependencies>
  <build>
    <sourceDirectory>\${repairresearch.sourceDirectory}</sourceDirectory>
    <testSourceDirectory>\${repairresearch.testSourceDirectory}</testSourceDirectory>
    <plugins>
      <plugin>
        <groupId>org.apache.maven.plugins</groupId>
        <artifactId>maven-resources-plugin</artifactId>
        <version>3.3.1</version>
      </plugin>
      <plugin>
        <groupId>org.apache.maven.plugins</groupId>
        <artifactId>maven-compiler-plugin</artifactId>
        <version>3.13.0</version>
        <configuration><fork>false</fork><proc>none</proc></configuration>
      </plugin>
      <plugin>
        <groupId>org.apache.maven.plugins</groupId>
        <artifactId>maven-surefire-plugin</artifactId>
        <version>3.5.2</version>
        <configuration>
          <forkCount>0</forkCount>
          <reportsDirectory>\${bpt.surefireReportsDirectory}</reportsDirectory>
        </configuration>
      </plugin>
    </plugins>
  </build>
</project>
`;

export async function validateJavaSandbox(
  root: string,
  targets: readonly string[],
  tests: readonly string[] | undefined
): Promise<void> {
  const pom = path.join(root, 'pom.xml');
  if (!(await lstat(pom)).isFile() ||
      (await readFile(pom, 'utf8')).replace(/\r\n/g, '\n') !== CANONICAL_JAVA_POM) {
    throw new Error('JAVA_JUNIT requires the canonical Repair Research Maven POM.');
  }
  try {
    await lstat(path.join(root, '.mvn'));
    throw new Error('Repository Maven configuration is not allowed for JAVA_JUNIT.');
  } catch (error) {
    if (!(typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT')) throw error;
  }
  if (targets.some((file) => !/^src\/main\/java\/(?:[A-Za-z_][\w]*\/)+[A-Za-z_][\w]*\.java$/.test(file))) {
    throw new Error('JAVA_JUNIT requires production Java targets under src/main/java.');
  }
  if (tests !== undefined) {
    for (const { relativePath } of selectTests(tests)) {
      const file = path.join(root, relativePath);
      if (await realpath(file) !== file || !(await stat(file)).isFile()) {
        throw new Error(`Java test must be a canonical sandbox file: ${relativePath}`);
      }
    }
  }
}

export interface JavaToolchain {
  readonly executable: string;
  readonly mavenHome: string;
}

export async function resolveJavaToolchain(): Promise<JavaToolchain> {
  const { JAVA_HOME, MAVEN_HOME } = process.env;
  if (!JAVA_HOME || !MAVEN_HOME || !path.isAbsolute(JAVA_HOME) || !path.isAbsolute(MAVEN_HOME)) {
    throw new Error('Configure absolute backend JAVA_HOME and MAVEN_HOME for JAVA_JUNIT.');
  }
  const javaHome = await realpath(JAVA_HOME);
  const mavenHome = await realpath(MAVEN_HOME);
  const executable = path.join(javaHome, 'bin', process.platform === 'win32' ? 'java.exe' : 'java');
  const mavenLauncher = path.join(mavenHome, 'boot', 'plexus-classworlds-2.11.0.jar');
  const release = await readFile(path.join(javaHome, 'release'), 'utf8');
  if (!/^JAVA_VERSION="21(?:[.+-][^"]*)?"\r?$/m.test(release) ||
      !(await stat(executable)).isFile() ||
      !(await stat(mavenLauncher)).isFile() ||
      !(await stat(path.join(mavenHome, 'lib', 'maven-core-3.9.16.jar'))).isFile()) {
    throw new Error('JAVA_JUNIT requires JDK 21 and Maven 3.9.16.');
  }
  try {
    const extensions = await readdir(path.join(mavenHome, 'lib', 'ext'));
    if (extensions.some((entry) => /\.jar$/i.test(entry))) {
      throw new Error('Maven installation extensions are not allowed for JAVA_JUNIT.');
    }
  } catch (error) {
    if (!(typeof error === 'object' && error !== null && 'code' in error && error.code === 'ENOENT')) throw error;
  }
  return { executable, mavenHome };
}

export interface JavaOracleProcessResult extends ProcessResult {
  readonly testSummary?: ParsedTestSummary;
}

export const JAVA_ENV_ALLOW_LIST = ['SYSTEMROOT', 'WINDIR'] as const;

export async function runJavaOracle(
  root: string,
  testFiles: readonly string[] | undefined,
  timeoutMs: number
): Promise<JavaOracleProcessResult> {
  await validateJavaSandbox(root, [], testFiles);
  const toolchain = await resolveJavaToolchain();
  const workspace = await mkdtemp(path.join(await realpath(tmpdir()), 'bpt-maven-oracle-'));
  let removeWorkspace = true;
  try {
    await writeFile(path.join(workspace, 'pom.xml'), CANONICAL_JAVA_POM);
    const settings = path.join(workspace, 'settings.xml');
    await writeFile(settings, '<settings/>');
    const reports = path.join(workspace, 'reports');
    const classes = testFiles === undefined ? undefined : new Set(
      selectTests(testFiles).map(({ classPath }) => classPath.replaceAll('/', '.'))
    );
    // On Windows Surefire matches regexes against class paths with backslashes.
    const selectors = classes === undefined ? [] : [...classes].map((name) =>
      `%regex[^${name.split('.').join('[/\\\\]')}\\.class$]`
    );
    const args = [
      '-cp', path.join(toolchain.mavenHome, 'boot', 'plexus-classworlds-2.11.0.jar'),
      `-Dclassworlds.conf=${path.join(toolchain.mavenHome, 'bin', 'm2.conf')}`,
      `-Dmaven.home=${toolchain.mavenHome}`,
      `-Dmaven.multiModuleProjectDirectory=${workspace}`,
      `-Duser.home=${workspace}`,
      `-Djava.io.tmpdir=${workspace}`,
      'org.codehaus.plexus.classworlds.launcher.Launcher',
      '-B', '-ntp', '-s', settings, '-gs', settings,
      `-Dmaven.repo.local=${path.join(workspace, 'repository')}`,
      `-Drepairresearch.sourceDirectory=${path.join(root, 'src', 'main', 'java')}`,
      `-Drepairresearch.testSourceDirectory=${path.join(root, 'src', 'test', 'java')}`,
      ...(classes === undefined ? ['compile'] : [
        `-Dtest=${selectors.join(',')}`, '-Dsurefire.failIfNoSpecifiedTests=true',
        '-Dmaven.test.failure.ignore=true', `-Dbpt.surefireReportsDirectory=${reports}`, 'test'
      ])
    ];
    removeWorkspace = false;
    const result = await ProcessRunner.execute(toolchain.executable, args, {
      cwd: workspace, timeoutMs, envAllowList: JAVA_ENV_ALLOW_LIST
    });
    removeWorkspace = !result.timedOut && result.exitCode !== null &&
      !result.executionError?.startsWith('UNCONFIRMED_PROCESS_CLEANUP:');
    if (classes === undefined || result.timedOut || result.executionError) return result;
    if (result.exitCode !== 0) {
      return { ...result, executionError: `Maven test invocation failed (exit ${result.exitCode}).` };
    }
    const parsed = await readReports(reports, classes);
    if ('executionError' in parsed) return { ...result, executionError: parsed.executionError };
    if (parsed.status === 'ZERO_TESTS' || parsed.status === 'TEST_EXECUTION_ERROR') {
      return {
        ...result, testSummary: parsed.summary,
        executionError: parsed.status === 'ZERO_TESTS'
          ? 'No selected JUnit tests executed.' : 'JUnit reported test execution errors.'
      };
    }
    // The canonical Maven invocation suppresses assertion exit codes so that
    // a nonzero Maven exit cannot mask an infrastructure error as an assertion.
    return { ...result, exitCode: parsed.status === 'ASSERTION_FAILURE' ? 1 : 0, testSummary: parsed.summary };
  } finally {
    if (removeWorkspace) await rm(workspace, { recursive: true });
  }
}

export type JavaJUnitResult =
  | { readonly status: 'PASS' | 'ASSERTION_FAILURE' | 'TEST_EXECUTION_ERROR' | 'ZERO_TESTS'; readonly summary: ParsedTestSummary }
  | { readonly status: 'MISSING_REPORTS' | 'MALFORMED_REPORTS' | 'UNMATCHED_TESTS'; readonly executionError: string };

export interface JavaJUnitRunPlan {
  readonly mavenArgs: readonly string[];
  /** Invocation-owned directory. The caller should remove it after consuming the results. */
  readonly reportsDirectory: string;
  readResults(): Promise<JavaJUnitResult>;
}

const testPathPattern = /^src\/test\/java\/((?:[A-Za-z_][A-Za-z_0-9]*\/)+[A-Za-z_][A-Za-z_0-9]*)\.java$/;
const maxReportBytes = 8 * 1024 * 1024;

function selectTests(testFiles: readonly string[]): { relativePath: string; classPath: string }[] {
  if (testFiles.length === 0) throw new Error('Declare at least one Java test file.');
  const seen = new Set<string>();
  return testFiles.map((file) => {
    const relativePath = file.replaceAll('\\', '/');
    const classPath = testPathPattern.exec(relativePath)?.[1];
    if (!classPath || relativePath.trim() !== relativePath) {
      throw new Error(`Invalid Java test path: ${file}`);
    }
    const key = classPath.toLowerCase();
    if (seen.has(key)) throw new Error(`Ambiguous Java test selector: ${file}`);
    seen.add(key);
    return { relativePath, classPath };
  });
}

/**
 * Prepares selection and report intake only. The BPT POM must bind Surefire's
 * reportsDirectory to ${bpt.surefireReportsDirectory} and follow the standard
 * single-module layout, with one matching top-level test class per declared file.
 */
export async function prepareJavaJUnitRun(
  sandboxPath: string,
  testFiles: readonly string[]
): Promise<JavaJUnitRunPlan> {
  const selected = selectTests(testFiles);
  const sandbox = await realpath(sandboxPath);
  const pom = path.join(sandbox, 'pom.xml');
  if (!(await lstat(pom)).isFile()) throw new Error('Expected a regular BPT pom.xml.');
  for (const { relativePath } of selected) {
    const file = path.join(sandbox, relativePath);
    if (await realpath(file) !== file || !(await stat(file)).isFile()) {
      throw new Error(`Java test must be a canonical sandbox file: ${relativePath}`);
    }
  }

  const reportsDirectory = await mkdtemp(path.join(await realpath(tmpdir()), 'bpt-junit-'));
  const classes = new Set(selected.map(({ classPath }) => classPath.replaceAll('/', '.')));
  const selectors = selected.map(({ classPath }) => `${classPath}.java`);
  return {
    reportsDirectory,
    mavenArgs: [
      `-Dtest=${selectors.join(',')}`,
      '-Dsurefire.failIfNoSpecifiedTests=true',
      `-Dbpt.surefireReportsDirectory=${reportsDirectory}`
    ],
    readResults: () => readReports(reportsDirectory, classes)
  };
}

async function readReports(directory: string, classes: ReadonlySet<string>): Promise<JavaJUnitResult> {
  let reports: string[];
  try {
    if (await realpath(directory) !== directory) throw new Error('Report directory is not canonical.');
    reports = (await readdir(directory)).filter((name) => /^TEST-.+\.xml$/.test(name)).sort();
  } catch (error) {
    if (error instanceof Error && 'code' in error && error.code === 'ENOENT') {
      return { status: 'MISSING_REPORTS', executionError: 'JUnit report directory is missing.' };
    }
    throw error;
  }
  if (reports.length === 0) {
    return { status: 'MISSING_REPORTS', executionError: 'No Surefire JUnit XML reports were found.' };
  }

  const seen = new Set<string>();
  const suites = new Set<string>();
  const counts = { totalTests: 0, passedTests: 0, failedTests: 0, skippedTests: 0, errorTests: 0 };
  const failureDetails: NonNullable<ParsedTestSummary['failureDetails']>[number][] = [];
  for (const name of reports) {
    const file = path.join(directory, name);
    const info = await lstat(file);
    let report: JUnitReport;
    try {
      if (!info.isFile() || info.size > maxReportBytes) throw new Error('Not a regular, bounded report file.');
      const xml = new TextDecoder('utf-8', { fatal: true }).decode(await readFile(file));
      report = parseJUnitReport(xml);
      if (suites.has(report.suiteName)) throw new Error('Duplicate test suite.');
      suites.add(report.suiteName);
    } catch (error) {
      if (!(error instanceof Error)) throw error;
      return { status: 'MALFORMED_REPORTS', executionError: `${name}: ${error.message}` };
    }
    const className = report.suiteName.split('$', 1)[0];
    if (className === undefined || !classes.has(className)) {
      return { status: 'UNMATCHED_TESTS', executionError: `Unexpected test suite: ${report.suiteName}` };
    }
    if (report.summary.totalTests > 0) seen.add(className);
    counts.totalTests += report.summary.totalTests;
    counts.passedTests += report.summary.passedTests;
    counts.failedTests += report.summary.failedTests;
    counts.skippedTests += report.summary.skippedTests;
    counts.errorTests += report.summary.errorTests;
    failureDetails.push(...(report.summary.failureDetails ?? []));
  }

  const zeroTestsCollected = counts.totalTests === 0;
  const zeroExecuted = counts.totalTests === counts.skippedTests;
  const summary: ParsedTestSummary = {
    ...counts,
    xfailedTests: 0,
    xpassedTests: 0,
    zeroTestsCollected,
    failureDetails,
    ...(zeroExecuted ? { executionError: 'No selected tests executed.' } : {})
  };
  if (zeroExecuted) return { status: 'ZERO_TESTS', summary };
  const unmatched = [...classes].filter((className) => !seen.has(className));
  if (unmatched.length > 0) {
    return { status: 'UNMATCHED_TESTS', executionError: `No test cases reported for: ${unmatched.join(', ')}` };
  }
  if (counts.errorTests > 0) return { status: 'TEST_EXECUTION_ERROR', summary };
  if (counts.failedTests > 0) return { status: 'ASSERTION_FAILURE', summary };
  return { status: 'PASS', summary };
}
