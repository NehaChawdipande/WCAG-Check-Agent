import * as ts from 'typescript';
import { ACCESSIBILITY_RULES } from './accessibility.js';
import { LOW_CONTRAST_RULE } from './contrast.js';
import type { AccessibilityRule, AuditIssue } from './types.js';
import type { JsxOpening } from './types.js';

export type { AccessibilityRule, AuditIssue, RuleContext } from './types.js';

export const RULES: AccessibilityRule[] = [...ACCESSIBILITY_RULES, LOW_CONTRAST_RULE];

export function scanJsxAccessibility(sourceCode: string, fileName = 'component.tsx'): AuditIssue[] {
  const sourceFile = ts.createSourceFile(
    fileName,
    sourceCode,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  );
  const issues: AuditIssue[] = [];

  function checkOpeningElement(opening: JsxOpening, parentElement?: ts.JsxElement) {
    const context = {
      opening,
      sourceFile,
      tagName: opening.tagName.getText(sourceFile),
      line: sourceFile.getLineAndCharacterOfPosition(opening.getStart(sourceFile)).line + 1,
      ...(parentElement ? { parentElement } : {}),
    };
    for (const rule of RULES) {
      issues.push(...rule.check(context));
    }
  }

  function visit(node: ts.Node) {
    if (ts.isJsxElement(node)) {
      checkOpeningElement(node.openingElement, node);
    } else if (ts.isJsxSelfClosingElement(node)) {
      checkOpeningElement(node);
    }
    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return issues;
}
