import type { ParsedTestSummary } from './TestResultParser.js';

interface XmlElement {
  readonly name: string;
  readonly attributes: Map<string, string>;
  readonly children: XmlElement[];
  text: string;
}

const invalidXmlCharacter = /[^\t\n\r\u0020-\uD7FF\uE000-\uFFFD\u{10000}-\u{10FFFF}]/u;

function malformed(): never {
  throw new Error('Malformed Surefire JUnit XML report.');
}

function decodeXml(value: string): string {
  return value.replace(/&(?:amp;|lt;|gt;|apos;|quot;|#\d+;|#x[\da-fA-F]+;)?/g, (entity) => {
    switch (entity) {
      case '&amp;': return '&';
      case '&lt;': return '<';
      case '&gt;': return '>';
      case '&apos;': return "'";
      case '&quot;': return '"';
    }
    if (!entity.startsWith('&#')) return malformed();
    const code = entity.startsWith('&#x')
      ? Number.parseInt(entity.slice(3, -1), 16)
      : Number(entity.slice(2, -1));
    if (!Number.isInteger(code) || code > 0x10FFFF) return malformed();
    const character = String.fromCodePoint(code);
    return invalidXmlCharacter.test(character) ? malformed() : character;
  });
}

function readSurefireXml(input: string): XmlElement {
  const xml = input.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n');
  if (invalidXmlCharacter.test(xml)) return malformed();

  const token = /<!--[\s\S]*?-->|<!\[CDATA\[[\s\S]*?\]\]>|<\?xml[ \t\n]+version[ \t\n]*=[ \t\n]*(?:"1\.0"|'1\.0')(?:[ \t\n]+encoding[ \t\n]*=[ \t\n]*(?:"UTF-8"|'UTF-8'))?(?:[ \t\n]+standalone[ \t\n]*=[ \t\n]*(?:"(?:yes|no)"|'(?:yes|no)'))?[ \t\n]*\?>|<\/[A-Za-z_][\w.:-]*[ \t\n]*>|<[A-Za-z_][\w.:-]*(?:[ \t\n]+[A-Za-z_][\w.:-]*[ \t\n]*=[ \t\n]*(?:"[^"<]*"|'[^'<]*'))*[ \t\n]*\/?>|[^<]+/gy;
  const stack: XmlElement[] = [];
  let root: XmlElement | undefined;
  let offset = 0;
  while (offset < xml.length) {
    const chunk = token.exec(xml)?.[0];
    if (!chunk) return malformed();
    const parent = stack.at(-1);

    if (chunk.startsWith('<?')) {
      if (offset !== 0) return malformed();
    } else if (chunk.startsWith('<!--')) {
      const comment = chunk.slice(4, -3);
      if (comment.includes('--') || comment.endsWith('-')) return malformed();
    } else if (chunk.startsWith('<![CDATA[')) {
      if (!parent) return malformed();
      if (['testsuite', 'testcase', 'properties'].includes(parent.name)) return malformed();
      if (parent.name === 'failure' || parent.name === 'error') parent.text += chunk.slice(9, -3);
    } else if (chunk.startsWith('</')) {
      if (!parent || parent.name !== chunk.slice(2, -1).trim()) return malformed();
      stack.pop();
    } else if (chunk.startsWith('<')) {
      const name = /^<([A-Za-z_][\w.:-]*)/.exec(chunk)?.[1];
      if (!name || stack.length >= 32) return malformed();
      const attributes = new Map<string, string>();
      for (const [, key, doubleQuoted, singleQuoted] of chunk.slice(name.length + 1)
        .matchAll(/([A-Za-z_][\w.:-]*)[ \t\n]*=[ \t\n]*(?:"([^"]*)"|'([^']*)')/g)) {
        if (key === undefined || attributes.has(key)) return malformed();
        attributes.set(key, decodeXml((doubleQuoted ?? singleQuoted ?? '').replace(/[\t\n]/g, ' ')));
      }
      const element: XmlElement = { name, attributes, children: [], text: '' };
      if (parent) parent.children.push(element);
      else if (root) return malformed();
      else root = element;
      if (!chunk.endsWith('/>')) stack.push(element);
    } else if (parent) {
      if (chunk.includes(']]>')) return malformed();
      const text = decodeXml(chunk);
      if (parent.name === 'failure' || parent.name === 'error') parent.text += text;
      else if (['testsuite', 'testcase', 'properties'].includes(parent.name) && /[^ \t\n]/.test(text)) {
        return malformed();
      }
    } else if (/[^ \t\n]/.test(chunk)) {
      return malformed();
    }
    offset = token.lastIndex;
  }
  return root && stack.length === 0 ? root : malformed();
}

export interface JUnitReport {
  readonly suiteName: string;
  readonly summary: ParsedTestSummary;
}

/** Reads the single-suite XML format emitted by Maven Surefire. */
export function parseJUnitReport(xml: string): JUnitReport {
  const root = readSurefireXml(xml);
  const suiteName = root.attributes.get('name');
  if (root.name !== 'testsuite' || !suiteName?.trim()) return malformed();

  let totalTests = 0;
  let failedTests = 0;
  let errorTests = 0;
  let skippedTests = 0;
  const failureDetails: NonNullable<ParsedTestSummary['failureDetails']>[number][] = [];
  for (const test of root.children) {
    if (['properties', 'system-out', 'system-err'].includes(test.name)) continue;
    const name = test.attributes.get('name');
    const className = test.attributes.get('classname');
    if (test.name !== 'testcase' || !name?.trim() || !className?.trim()) return malformed();
    totalTests++;

    const outcomes = test.children.filter((child) => !['system-out', 'system-err'].includes(child.name));
    if (outcomes.length > 1) return malformed();
    const outcome = outcomes[0];
    if (!outcome) continue;
    if (outcome.children.length > 0) return malformed();
    if (outcome.name === 'skipped') {
      skippedTests++;
      continue;
    }
    if (outcome.name === 'failure') failedTests++;
    else if (outcome.name === 'error') errorTests++;
    else return malformed();

    failureDetails.push({
      testName: `${className}.${name}`,
      assertionMessage: outcome.attributes.get('message') ?? outcome.attributes.get('type') ?? outcome.name,
      stackTrace: outcome.text
    });
  }

  for (const [attribute, actual] of [
    ['tests', totalTests], ['failures', failedTests], ['errors', errorTests], ['skipped', skippedTests]
  ] as const) {
    const declared = root.attributes.get(attribute);
    if (declared === undefined || !/^\d+$/.test(declared) || Number(declared) !== actual) return malformed();
  }
  return {
    suiteName,
    summary: {
      totalTests,
      passedTests: totalTests - failedTests - errorTests - skippedTests,
      failedTests,
      skippedTests,
      xfailedTests: 0,
      xpassedTests: 0,
      errorTests,
      zeroTestsCollected: totalTests === 0,
      failureDetails
    }
  };
}
