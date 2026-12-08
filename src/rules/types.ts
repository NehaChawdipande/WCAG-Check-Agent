import type * as ts from 'typescript';

export interface AuditIssue {
  rule: string;
  wcag: string;
  line?: number;
  message: string;
  impact?: string;
}

export type JsxOpening = ts.JsxOpeningElement | ts.JsxSelfClosingElement;

export interface RuleContext {
  opening: JsxOpening;
  parentElement?: ts.JsxElement;
  sourceFile: ts.SourceFile;
  tagName: string;
  line: number;
}

export interface AccessibilityRule {
  id: string;
  description: string;
  check: (context: RuleContext) => AuditIssue[];
}
