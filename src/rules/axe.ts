import axe from 'axe-core';
import { JSDOM } from 'jsdom';
import type { AuditIssue } from './types.js';

export interface HtmlAccessibilityAudit {
  issues: AuditIssue[];
  incompleteRules: string[];
}

function getWcagCriteria(tags: string[]): string {
  const criteria = tags
    .map((tag) => /^wcag(\d)(\d)(\d)$/.exec(tag))
    .filter((match): match is RegExpExecArray => match !== null)
    .map((match) => `${match[1]}.${match[2]}.${match[3]}`);

  return criteria.length > 0 ? criteria.join(', ') : 'Accessibility';
}

export async function scanHtmlAccessibility(html: string): Promise<HtmlAccessibilityAudit> {
  const dom = new JSDOM(html, {
    runScripts: 'outside-only',
    pretendToBeVisual: true,
    url: 'http://localhost/',
  });

  try {
    dom.window.eval(axe.source);
    const axeWindow = dom.window as typeof dom.window & {
      axe: { run: (context: Document) => Promise<axe.AxeResults> };
    };
    const results = await axeWindow.axe.run(dom.window.document);

    return {
      issues: results.violations.flatMap((violation) =>
        violation.nodes.map((node) => ({
          rule: `axe:${violation.id}`,
          wcag: getWcagCriteria(violation.tags),
          ...(violation.impact ? { impact: violation.impact } : {}),
          message: `${violation.help}. ${node.failureSummary ?? violation.description} Affected element: ${node.target.join(', ')}.`,
        }))
      ),
      incompleteRules: [...new Set(results.incomplete.map((result) => result.id))],
    };
  } finally {
    dom.window.close();
  }
}
