import * as ts from 'typescript';
import { TOKEN_HEX_MAP } from '../config/design-tokens.js';
import type { JsxOpening } from './types.js';

export function getJsxAttributeName(name: ts.JsxAttributeName): string {
  if (ts.isIdentifier(name)) {
    return name.text;
  }
  return `${name.namespace.text}:${name.name.text}`;
}

export function getJsxAttribute(
  opening: JsxOpening,
  attrName: string
): ts.JsxAttribute | undefined {
  for (const prop of opening.attributes.properties) {
    if (ts.isJsxAttribute(prop) && getJsxAttributeName(prop.name) === attrName) {
      return prop;
    }
  }
  return undefined;
}

export function getStringLiteralAttr(opening: JsxOpening, attrName: string): string | undefined {
  const attr = getJsxAttribute(opening, attrName);
  if (!attr?.initializer) return undefined;
  if (ts.isStringLiteral(attr.initializer)) {
    return attr.initializer.text;
  }
  if (
    ts.isJsxExpression(attr.initializer) &&
    attr.initializer.expression &&
    ts.isStringLiteral(attr.initializer.expression)
  ) {
    return attr.initializer.expression.text;
  }
  return undefined;
}

export function getNumericLiteralAttr(opening: JsxOpening, attrName: string): number | undefined {
  const attr = getJsxAttribute(opening, attrName);
  if (!attr?.initializer) return undefined;

  if (ts.isStringLiteral(attr.initializer)) {
    const parsed = Number(attr.initializer.text);
    return Number.isFinite(parsed) ? parsed : undefined;
  }

  if (ts.isJsxExpression(attr.initializer) && attr.initializer.expression) {
    const expr = attr.initializer.expression;
    if (ts.isNumericLiteral(expr)) {
      return Number(expr.text);
    }
    if (
      ts.isPrefixUnaryExpression(expr) &&
      expr.operator === ts.SyntaxKind.MinusToken &&
      ts.isNumericLiteral(expr.operand)
    ) {
      return -Number(expr.operand.text);
    }
  }

  return undefined;
}

export function isInsideLabelElement(node: ts.Node): boolean {
  let current: ts.Node | undefined = node.parent;
  while (current) {
    if (ts.isJsxElement(current) && current.openingElement.tagName.getText() === 'label') {
      return true;
    }
    current = current.parent;
  }
  return false;
}

export function getClassTokens(opening: JsxOpening): string[] {
  const classAttr = getJsxAttribute(opening, 'className') ?? getJsxAttribute(opening, 'class');
  if (!classAttr?.initializer) return [];

  if (ts.isStringLiteral(classAttr.initializer)) {
    return classAttr.initializer.text.trim().split(/\s+/).filter(Boolean);
  }

  if (ts.isJsxExpression(classAttr.initializer) && classAttr.initializer.expression) {
    const expr = classAttr.initializer.expression;
    if (ts.isStringLiteral(expr) || ts.isNoSubstitutionTemplateLiteral(expr)) {
      return expr.text.trim().split(/\s+/).filter(Boolean);
    }
  }

  return [];
}

export function findNearestAncestorBgHex(node: ts.Node): string | undefined {
  let current: ts.Node | undefined = node.parent;
  while (current) {
    if (ts.isJsxElement(current)) {
      const classes = getClassTokens(current.openingElement);
      for (const token of classes) {
        const mapped = TOKEN_HEX_MAP[token];
        if (mapped && token.startsWith('bg-')) {
          return mapped;
        }
      }
    }
    current = current.parent;
  }
  return '#ffffff';
}
