import { describe, expect, it } from '@jest/globals';
import { parseJUnitReport } from '../src/verification/JUnitResultParser.js';

describe('Surefire JUnit XML reports', () => {
  it('classifies passing, failing, errored and skipped cases separately', () => {
    const report = parseJUnitReport(`<?xml version="1.0" encoding="UTF-8"?>
      <testsuite name="example.ContractTest" tests="4" failures="1" errors="1" skipped="1">
        <properties><property name="java.version" value="21"/></properties>
        <testcase classname="example.ContractTest" name="pass"/>
        <testcase classname="example.ContractTest" name="assertion">
          <failure message="expected &lt;1&gt;"><![CDATA[stack <assertion>]]></failure>
        </testcase>
        <testcase classname="example.ContractTest" name="error">
          <error type="IllegalStateException">stack &#x26; cause</error>
        </testcase>
        <testcase classname="example.ContractTest" name="skip"><skipped/></testcase>
        <system-out><![CDATA[<testcase/>]]></system-out>
      </testsuite>`);
    expect(report.summary).toMatchObject({
      totalTests: 4, passedTests: 1, failedTests: 1, errorTests: 1, skippedTests: 1,
      failureDetails: [
        { testName: 'example.ContractTest.assertion', assertionMessage: 'expected <1>', stackTrace: 'stack <assertion>' },
        { testName: 'example.ContractTest.error', assertionMessage: 'IllegalStateException', stackTrace: 'stack & cause' }
      ]
    });
  });

  it.each([
    '<testsuite name="example.ContractTest" tests="1" failures="0" errors="0" skipped="0"/>',
    '<testsuite name="example.ContractTest"><testcase></testsuite>',
    '<!DOCTYPE testsuite SYSTEM "file:///private.xml"><testsuite/>',
    '<testsuite name="&unknown;" tests="0" failures="0" errors="0" skipped="0"/>'
  ])('rejects malformed or unsupported report evidence: %s', (xml) => {
    expect(() => parseJUnitReport(xml)).toThrow('Malformed Surefire JUnit XML');
  });
});
