import * as fs from 'node:fs';
import * as path from 'node:path';
import * as ts from 'typescript';
import { ToolLoopAgent, tool, stepCountIs } from 'ai';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { z } from 'zod';

const google = createGoogleGenerativeAI({
  apiKey: process.env.GOOGLE_GENERATIVE_AI_API_KEY ?? '',
});

const dryRun = process.argv.includes('--dry-run');

export interface AuditIssue {
  rule: string;
  wcag: string;
  line: number;
  message: string;
}

const TOKEN_HEX_MAP: Record<string, string> = {
  'bg-white': '#ffffff',
  'bg-slate-50': '#f8fafc',
  'bg-indigo-600': '#4f46e5',
  'bg-indigo-700': '#4338ca',
  'text-white': '#ffffff',
  'text-slate-900': '#0f172a',
  'text-slate-800': '#1e293b',
  'text-slate-700': '#334155',
  'text-slate-600': '#475569',
  'text-slate-400': '#94a3b8',
};

function hexToRgb(hex: string): [number, number, number] | null {
  const clean = hex.replace('#', '');
  if (!/^[0-9a-fA-F]{6}$/.test(clean)) return null;
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function relativeLuminance(hex: string): number | null {
  const rgb = hexToRgb(hex);
  if (!rgb) return null;
  const [r = 0, g = 0, b = 0] = rgb.map((channel) => {
    const srgb = channel / 255;
    return srgb <= 0.04045 ? srgb / 12.92 : ((srgb + 0.055) / 1.055) ** 2.4;
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function getContrastRatio(fgHex: string, bgHex: string): number | null {
  const l1 = relativeLuminance(fgHex);
  const l2 = relativeLuminance(bgHex);
  if (l1 === null || l2 === null) return null;
  const lighter = Math.max(l1, l2);
  const darker = Math.min(l1, l2);
  return (lighter + 0.05) / (darker + 0.05);
}

function getClassTokens(opening: ts.JsxOpeningElement | ts.JsxSelfClosingElement): string[] {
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

function findNearestAncestorBgHex(node: ts.Node): string | undefined {
  let current: ts.Node | undefined = node.parent;
  while (current) {
    if (ts.isJsxElement(current)) {
      const classes = current.openingElement.attributes.properties
        .filter(
          (p): p is ts.JsxAttribute =>
            ts.isJsxAttribute(p) &&
            (getJsxAttributeName(p.name) === 'className' || getJsxAttributeName(p.name) === 'class')
        )
        .flatMap((p) => {
          if (!p.initializer) return [];
          if (ts.isStringLiteral(p.initializer)) return p.initializer.text.split(/\s+/);
          if (
            ts.isJsxExpression(p.initializer) &&
            p.initializer.expression &&
            ts.isStringLiteral(p.initializer.expression)
          ) {
            return p.initializer.expression.text.split(/\s+/);
          }
          return [];
        });

      for (const cls of classes) {
        const mapped = TOKEN_HEX_MAP[cls];
        if (mapped && cls.startsWith('bg-')) {
          return mapped;
        }
      }
    }
    current = current.parent;
  }
  return '#ffffff'; // Default light canvas fallback
}


// ---------------------------------------------------------------------------
// 1. AST Inspection Helpers & Deterministic WCAG / ARIA Rules
// ---------------------------------------------------------------------------

function getJsxAttributeName(name: ts.JsxAttributeName): string {
  if (ts.isIdentifier(name)) {
    return name.text;
  }
  return `${name.namespace.text}:${name.name.text}`;
}

function getJsxAttribute(
  opening: ts.JsxOpeningElement | ts.JsxSelfClosingElement,
  attrName: string
): ts.JsxAttribute | undefined {
  for (const prop of opening.attributes.properties) {
    if (ts.isJsxAttribute(prop) && getJsxAttributeName(prop.name) === attrName) {
      return prop;
    }
  }
  return undefined;
}

function getStringLiteralAttr(
  opening: ts.JsxOpeningElement | ts.JsxSelfClosingElement,
  attrName: string
): string | undefined {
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

function getNumericLiteralAttr(
  opening: ts.JsxOpeningElement | ts.JsxSelfClosingElement,
  attrName: string
): number | undefined {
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

function isInsideLabelElement(node: ts.Node): boolean {
  let current: ts.Node | undefined = node.parent;
  while (current) {
    if (ts.isJsxElement(current)) {
      const tag = current.openingElement.tagName.getText();
      if (tag === 'label') return true;
    }
    current = current.parent;
  }
  return false;
}

function scanJsxAccessibility(sourceCode: string, fileName = 'component.tsx'): AuditIssue[] {
  const sourceFile = ts.createSourceFile(
    fileName,
    sourceCode,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  );

  const issues: AuditIssue[] = [];
  const nonInteractiveTags = new Set(['div', 'span', 'p', 'section', 'article']);
  const focusableTags = new Set(['button', 'a', 'input', 'select', 'textarea']);
  const headingTags = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

  function checkOpeningElement(
    opening: ts.JsxOpeningElement | ts.JsxSelfClosingElement,
    parentElement?: ts.JsxElement
  ) {
    const tagName = opening.tagName.getText(sourceFile);
    const line = sourceFile.getLineAndCharacterOfPosition(opening.getStart(sourceFile)).line + 1;

    // 1. Missing alt on <img> (WCAG 1.1.1)
    if (tagName === 'img' && !getJsxAttribute(opening, 'alt')) {
      issues.push({
        rule: 'MISSING_ALT',
        wcag: '1.1.1 Non-text Content',
        line,
        message: '<img> element is missing an alt attribute (use descriptive text or alt="" if decorative).',
      });
    }

    // 2. Inline style={{...}} overrides bypassing design tokens
    if (getJsxAttribute(opening, 'style')) {
      issues.push({
        rule: 'INLINE_STYLE',
        wcag: 'Design System Token Compliance',
        line,
        message: `<${tagName}> uses inline style={{...}}; replace with approved design-system utility classes.`,
      });
    }

    // 3. Unlabeled form controls (WCAG 1.3.1 / 4.1.2)
    if (tagName === 'input' || tagName === 'select' || tagName === 'textarea') {
      const inputType = getStringLiteralAttr(opening, 'type');
      if (inputType !== 'hidden') {
        const hasAriaLabel = Boolean(getJsxAttribute(opening, 'aria-label'));
        const hasAriaLabelledBy = Boolean(getJsxAttribute(opening, 'aria-labelledby'));
        const hasId = Boolean(getJsxAttribute(opening, 'id'));
        const wrappedInLabel = isInsideLabelElement(opening);

        if (!hasAriaLabel && !hasAriaLabelledBy && !hasId && !wrappedInLabel) {
          issues.push({
            rule: 'MISSING_FORM_LABEL',
            wcag: '1.3.1 Info and Relationships / 4.1.2 Name, Role, Value',
            line,
            message: `<${tagName}> lacks an associated <label>, id, aria-label, or aria-labelledby.`,
          });
        }
      }
    }

    // 4. Explicit button type attribute
    if (tagName === 'button' && !getJsxAttribute(opening, 'type')) {
      issues.push({
        rule: 'MISSING_BUTTON_TYPE',
        wcag: '4.1.2 Name, Role, Value',
        line,
        message: '<button> is missing an explicit type attribute (e.g. type="button" or type="submit").',
      });
    }

    // 5. Clickable non-interactive elements (WCAG 2.1.1 / 4.1.2)
    if (nonInteractiveTags.has(tagName) && getJsxAttribute(opening, 'onClick')) {
      const hasRole = Boolean(getJsxAttribute(opening, 'role'));
      const hasKeyboardHandler = Boolean(
        getJsxAttribute(opening, 'onKeyDown') || getJsxAttribute(opening, 'onKeyUp')
      );
      if (!hasRole || !hasKeyboardHandler) {
        issues.push({
          rule: 'NON_INTERACTIVE_CLICK',
          wcag: '2.1.1 Keyboard / 4.1.2 Name, Role, Value',
          line,
          message: `<${tagName}> with onClick should be a native <button> or provide an interactive role and keyboard handler.`,
        });
      }
    }

    // 6. Positive tabIndex (WCAG 2.4.3)
    const tabIndexVal = getNumericLiteralAttr(opening, 'tabIndex');
    if (typeof tabIndexVal === 'number' && tabIndexVal > 0) {
      issues.push({
        rule: 'POSITIVE_TAB_INDEX',
        wcag: '2.4.3 Focus Order',
        line,
        message: `Avoid tabIndex={${tabIndexVal}}; positive tabIndex values disrupt natural keyboard focus order.`,
      });
    }

    // 7. aria-hidden="true" on focusable elements (WCAG 4.1.2)
    const ariaHiddenVal = getStringLiteralAttr(opening, 'aria-hidden');
    if (ariaHiddenVal === 'true') {
      const isFocusable =
        focusableTags.has(tagName) || (typeof tabIndexVal === 'number' && tabIndexVal >= 0);

      if (isFocusable) {
        issues.push({
          rule: 'HIDDEN_FOCUSABLE',
          wcag: '4.1.2 Name, Role, Value',
          line,
          message: `<${tagName}> sets aria-hidden="true" while remaining keyboard-focusable.`,
        });
      }
    }

    // 8. Redundant ARIA role on native semantic elements (WCAG 4.1.2)
    const roleVal = getStringLiteralAttr(opening, 'role');
    if (
      (tagName === 'button' && roleVal === 'button') ||
      (tagName === 'a' && roleVal === 'link')
    ) {
      issues.push({
        rule: 'REDUNDANT_ROLE',
        wcag: '4.1.2 Name, Role, Value',
        line,
        message: `<${tagName}> already has an implicit "${roleVal}" role; remove redundant role="${roleVal}".`,
      });
    }

    // 9. Empty heading element (WCAG 1.3.1 / 2.4.6)
    if (headingTags.has(tagName)) {
      const hasAriaLabel = Boolean(
        getJsxAttribute(opening, 'aria-label') || getJsxAttribute(opening, 'aria-labelledby')
      );
      const hasChildren = parentElement ? parentElement.children.length > 0 : false;
      if (!hasChildren && !hasAriaLabel) {
        issues.push({
          rule: 'EMPTY_HEADING',
          wcag: '2.4.6 Headings and Labels',
          line,
          message: `<${tagName}> has no text content or accessible label.`,
        });
      }
    }

    // 10. WCAG 2.2 contrast ratio check on known bg-* / text-* tokens (1.4.3)
    const tokens = getClassTokens(opening);
    const ownBgToken = tokens.find((t) => t.startsWith('bg-') && TOKEN_HEX_MAP[t]);
    const textToken = tokens.find((t) => t.startsWith('text-') && TOKEN_HEX_MAP[t]);

    const fgHex = textToken ? TOKEN_HEX_MAP[textToken] : undefined;
    const bgHex = ownBgToken
      ? TOKEN_HEX_MAP[ownBgToken]
      : findNearestAncestorBgHex(opening);

    if (fgHex && bgHex && textToken) {
      const ratio = getContrastRatio(fgHex, bgHex);
      const isLargeText =
        tokens.includes('text-lg') ||
        tokens.includes('text-xl') ||
        tokens.includes('text-2xl') ||
        headingTags.has(tagName);
      const minRequired = isLargeText ? 3.0 : 4.5;

      if (ratio !== null && ratio < minRequired) {
        issues.push({
          rule: 'LOW_CONTRAST',
          wcag: '1.4.3 Contrast (Minimum)',
          line,
          message: `${textToken} has a contrast ratio of ${ratio.toFixed(2)}:1 (needs at least ${minRequired}:1 for WCAG AA). Pick a higher-contrast text token from lookupDesignTokens.`,
        });
      }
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

// ---------------------------------------------------------------------------
// 2. Agent Tools
// ---------------------------------------------------------------------------

const readComponentFile = tool({
  description: 'Reads a local .tsx or .jsx component file from the workspace.',
  inputSchema: z.object({
    filePath: z.string().describe('Relative path to the component file.'),
  }),
  execute: async ({ filePath }) => {
    const resolved = path.resolve(process.cwd(), filePath);
    if (!resolved.startsWith(process.cwd())) {
      return { error: 'Access denied: file path is outside the project directory.' };
    }
    if (!fs.existsSync(resolved)) {
      return { error: `File not found: ${filePath}` };
    }
    const content = fs.readFileSync(resolved, 'utf8');
    return { filePath, content };
  },
});

const inspectComponentJsx = tool({
  description:
    'Runs deterministic TypeScript AST inspection for WCAG 2.2, ARIA, form label, and design-token violations.',
  inputSchema: z.object({
    code: z.string().describe('The TSX source code to inspect.'),
    fileName: z.string().optional().describe('Optional file name for diagnostics.'),
  }),
  execute: async ({ code, fileName }) => {
    const issues = scanJsxAccessibility(code, fileName ?? 'component.tsx');
    return {
      issueCount: issues.length,
      issues,
    };
  },
});

const lookupDesignTokens = tool({
  description:
    'Returns approved WCAG AA design-system utility classes and semantic tokens for surfaces, text, buttons, inputs, and focus rings.',
  inputSchema: z.object({
    category: z
      .enum(['all', 'surface', 'text', 'button', 'form', 'focus'])
      .optional()
      .describe('Token category to query.'),
  }),
  execute: async ({ category = 'all' }) => {
    const tokens = {
      surface: {
        card: 'rounded-xl border border-slate-200 bg-white p-6 shadow-sm',
        muted: 'rounded-lg bg-slate-50 p-4 border border-slate-200',
      },
      text: {
        heading: 'text-lg font-semibold text-slate-900',
        body: 'text-sm text-slate-700',
        muted: 'text-xs text-slate-600',
      },
      button: {
        primary:
          'inline-flex items-center justify-center rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2',
        secondary:
          'inline-flex items-center justify-center rounded-lg border border-slate-300 bg-white px-4 py-2 text-sm font-medium text-slate-800 hover:bg-slate-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2',
      },
      form: {
        label: 'block text-sm font-medium text-slate-800 mb-1',
        input:
          'block w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-600 focus:outline-none focus:ring-2 focus:ring-indigo-500',
      },
      focus: {
        ring: 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-500 focus-visible:ring-offset-2',
      },
    };

    if (category === 'all') return tokens;
    return { [category]: tokens[category] };
  },
});

const verifyPatch = tool({
  description:
    'Verifies a proposed TSX patch by checking TypeScript transpilation and re-running the deterministic WCAG/ARIA AST scanner.',
  inputSchema: z.object({
    patchedCode: z.string().describe('The proposed remediated TSX source code.'),
    fileName: z.string().optional().describe('Optional file name.'),
  }),
  execute: async ({ patchedCode, fileName }) => {
    const targetName = fileName ?? 'component.tsx';

    const transpiled = ts.transpileModule(patchedCode, {
      fileName: targetName,
      reportDiagnostics: true,
      compilerOptions: {
        jsx: ts.JsxEmit.ReactJSX,
        target: ts.ScriptTarget.ES2022,
        module: ts.ModuleKind.ESNext,
      },
    });

    const syntaxErrors = (transpiled.diagnostics ?? []).map((d) =>
      ts.flattenDiagnosticMessageText(d.messageText, '\n')
    );

    const remainingIssues = scanJsxAccessibility(patchedCode, targetName);
    const passed = syntaxErrors.length === 0 && remainingIssues.length === 0;

    return {
      passed,
      syntaxErrors,
      remainingIssues,
    };
  },
});

const applyVerifiedPatch = tool({
  description:
    'Writes a verified component patch to disk unless --dry-run was passed on the command line.',
  inputSchema: z.object({
    filePath: z.string().describe('Relative path to the component file to update.'),
    patchedCode: z.string().describe('The verified component source code.'),
  }),
  execute: async ({ filePath, patchedCode }) => {
    const resolved = path.resolve(process.cwd(), filePath);
    if (!resolved.startsWith(process.cwd())) {
      return { applied: false, reason: 'File path is outside the project directory.' };
    }

    if (dryRun) {
      return {
        applied: false,
        filePath,
        reason: 'Preview only: skipped writing to disk because --dry-run was passed.',
      };
    }

    fs.writeFileSync(resolved, patchedCode, 'utf8');
    return {
      applied: true,
      filePath,
    };
  },
});

// ---------------------------------------------------------------------------
// 3. Autonomous ToolLoopAgent Definition
// ---------------------------------------------------------------------------

const agent = new ToolLoopAgent({
  model: google('gemini-3.5-flash-lite'),
  stopWhen: stepCountIs(10),
  instructions: `You are an autonomous WCAG 2.2 Level AA & Design-System Accessibility Engineer.

Follow this exact workflow for every target component file:
1. Call readComponentFile to load the target component.
2. Call inspectComponentJsx on the component source code to identify all deterministic WCAG, ARIA, form, and inline-style issues.
3. If zero issues are found, report that the component is already compliant and stop.
4. Call lookupDesignTokens to retrieve approved design-system utility classes before writing fixes.
5. Produce a minimal, idiomatic TypeScript/React patch that fixes every reported issue:
   - Replace clickable non-interactive tags (<div onClick>, <span onClick>, etc.) with semantic <button type="button"> elements using approved button and focus-ring tokens.
   - Add explicit type="button" (or type="submit" inside forms) to <button> elements missing a type.
   - Associate every <input>, <select>, and <textarea> with a visible <label htmlFor="..."> and matching id (or aria-label if visually compact), styled with approved form tokens.
   - Add meaningful alt text (or alt="" for purely decorative images) on <img> elements.
   - Replace inline style={{...}} props with approved design-system Tailwind classes.
   - Remove positive tabIndex values (use 0 or -1), remove aria-hidden="true" from focusable controls, and strip redundant ARIA roles on native elements.
   - Preserve all existing component props, TypeScript types, state, and behavior.
   - Fix any LOW_CONTRAST issues by choosing text-* tokens that meet WCAG 2.2 AA contrast (>= 4.5:1 normal text, >= 3:1 large text/headings) against the element's background.
6. Call verifyPatch with patchedCode. If passed is false, fix the reported syntaxErrors or remainingIssues and re-verify until passed is true.
7. Once verifyPatch returns passed: true, call applyVerifiedPatch with filePath and patchedCode.
8. Give a concise summary of the WCAG rules fixed and note whether changes were written to disk or skipped due to --dry-run.`,
  tools: {
    readComponentFile,
    inspectComponentJsx,
    lookupDesignTokens,
    verifyPatch,
    applyVerifiedPatch,
  },
});

// ---------------------------------------------------------------------------
// 4. CLI Entry Point
// ---------------------------------------------------------------------------

async function main() {
  const targetArg = process.argv.find((a) => !a.startsWith('-') && a.endsWith('.tsx'));
  const targetFile = targetArg ?? 'sample-card.tsx';

  if (!fs.existsSync(path.resolve(process.cwd(), targetFile))) {
    console.error(`Target file not found: ${targetFile}`);
    process.exit(1);
  }

  console.log(
    `Auditing ${targetFile} (${dryRun ? 'dry-run preview mode' : 'write-to-disk mode'})...\n`
  );

  const result = await agent.generate({
    prompt: `Audit and remediate WCAG 2.2 & design-system issues in "${targetFile}".`,
  });

  console.log(result.text);
}

main().catch((err) => {
  console.error('Agent execution failed:', err);
  process.exit(1);
});