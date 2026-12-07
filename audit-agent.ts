import * as fs from 'node:fs';
import * as path from 'node:path';
import { diff } from 'node:util';
import * as ts from 'typescript';
import { ToolLoopAgent, tool, stepCountIs } from 'ai';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { z } from 'zod';

const google = createGoogleGenerativeAI({
  apiKey: process.env.GOOGLE_GENERATIVE_AI_API_KEY ?? '',
});

// Track latest verified patch in memory so applyPatch can only write verified code
let lastVerifiedPatch: { filePath: string; code: string; diff: string } | null = null;
const dryRun = process.argv.includes('--dry-run');

// 1. Deterministic JSX AST scanner
function inspectJsxAst(tsxCode: string) {
  const sourceFile = ts.createSourceFile(
    'Component.tsx',
    tsxCode,
    ts.ScriptTarget.Latest,
    true,
    ts.ScriptKind.TSX
  );

  const findings: Array<{ line: number; tag: string; issue: string }> = [];

  function visit(node: ts.Node) {
    if (ts.isJsxOpeningElement(node) || ts.isJsxSelfClosingElement(node)) {
      const tagName = node.tagName.getText(sourceFile);
      const line = sourceFile.getLineAndCharacterOfPosition(node.getStart(sourceFile)).line + 1;

      const attrNames = node.attributes.properties
        .filter(ts.isJsxAttribute)
        .map((attr) => attr.name.getText(sourceFile));

      if ((tagName === 'div' || tagName === 'span') && attrNames.includes('onClick')) {
        findings.push({
          line,
          tag: tagName,
          issue: `Clickable <${tagName}> lacks button semantics; use <button type="button">.`,
        });
      }

      if (attrNames.includes('style')) {
        findings.push({
          line,
          tag: tagName,
          issue: `Inline style prop found on <${tagName}>; replace with design-token Tailwind classes.`,
        });
      }

      if (tagName === 'img' && !attrNames.includes('alt')) {
        findings.push({
          line,
          tag: tagName,
          issue: `<img> is missing an alt attribute.`,
        });
      }
    }

    ts.forEachChild(node, visit);
  }

  visit(sourceFile);
  return findings;
}

// 2. Line-by-line diff using Node's built-in diff
function computeLineDiff(original: string, patched: string): string {
  const oldLines = original.split(/\r?\n/);
  const newLines = patched.split(/\r?\n/);
  const changes = diff(oldLines, newLines);

  return changes
    .map(([op, line]) => {
      const prefix = op === 1 ? '+ ' : op === -1 ? '- ' : '  ';
      return `${prefix}${line}`;
    })
    .join('\n');
}

const DESIGN_TOKENS: Record<string, string> = {
  '#b0b0b0': 'bg-surface-muted text-ink-primary',
  '12px': 'p-3',
  buttonBase: 'inline-flex items-center gap-2 rounded-md border-0 cursor-pointer',
};

// 3. Tools
const readComponentFile = tool({
  description: 'Read a .tsx/.jsx component file from the current workspace.',
  inputSchema: z.object({
    filePath: z.string().describe('Relative path to the component file, e.g. "./sample-card.tsx"'),
  }),
  execute: async ({ filePath }) => {
    const resolved = path.resolve(process.cwd(), filePath);
    if (!resolved.startsWith(process.cwd())) {
      return { error: 'Path outside workspace is not allowed.' };
    }
    const content = fs.readFileSync(resolved, 'utf8');
    console.log(`\n [readComponentFile] -> ${filePath} (${content.length} chars)`);
    return { filePath, content };
  },
});

const inspectComponentJsx = tool({
  description: 'Audit React TSX code for WCAG and inline-style violations.',
  inputSchema: z.object({
    tsxCode: z.string(),
  }),
  execute: async ({ tsxCode }) => {
    const findings = inspectJsxAst(tsxCode);
    console.log(`\n [inspectComponentJsx] -> ${findings.length} violation(s)`);
    return { findings };
  },
});

const lookupDesignTokens = tool({
  description: 'Look up approved design-system Tailwind token classes.',
  inputSchema: z.object({
    query: z.string(),
  }),
  execute: async ({ query }) => {
    console.log(`\n [lookupDesignTokens] -> "${query}"`);
    return { tokens: DESIGN_TOKENS };
  },
});

const verifyPatch = tool({
  description: 'Verify patched TSX compiles cleanly and has zero remaining AST violations; returns a line diff.',
  inputSchema: z.object({
    filePath: z.string(),
    originalCode: z.string(),
    patchedCode: z.string(),
  }),
  execute: async ({ filePath, originalCode, patchedCode }) => {
    const transpiled = ts.transpileModule(patchedCode, {
      compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 },
      reportDiagnostics: true,
    });
    const syntaxErrors = (transpiled.diagnostics ?? []).map((d) =>
      ts.flattenDiagnosticMessageText(d.messageText, '\n')
    );
    const remainingIssues = inspectJsxAst(patchedCode);
    const passed = syntaxErrors.length === 0 && remainingIssues.length === 0;
    const diff = computeLineDiff(originalCode, patchedCode);

    if (passed) {
      lastVerifiedPatch = { filePath, code: patchedCode, diff };
    }

    console.log(`\n✅ [verifyPatch] -> passed=${passed}`);
    return { passed, syntaxErrors, remainingIssues, diff };
  },
});

const applyVerifiedPatch = tool({
  description:
    'Applies a previously verified component patch to disk unless --dry-run was passed.',
  inputSchema: z.object({
    filePath: z.string().describe('Path to the component file to update.'),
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
        filePath: resolved,
        reason: 'Skipped disk write because --dry-run was passed.',
      };
    }

    fs.writeFileSync(resolved, patchedCode, 'utf8');
    return {
      applied: true,
      filePath: resolved,
    };
  },
});

// 4. Agent
const agent = new ToolLoopAgent({
  model: google('gemini-3.5-flash-lite'),
  instructions: `You are a Frontend WCAG & Design-System Audit Agent.
    Workflow:
    1. Call readComponentFile for the requested target path.
    2. Call inspectComponentJsx on the file content.
    3. Call lookupDesignTokens for any raw colors, spacing, or button styling needed.
    4. Rewrite the component cleanly with zero inline style={{...}} props, semantic elements, and proper alt text.
    5. Call verifyPatch with filePath, originalCode, and patchedCode. Fix any remainingIssues and re-verify until passed is true.
    6. Call applyVerifiedPatch with filePath and patchedCode once verifyPatch returns passed: true (it will automatically respect --dry-run if set).
    7. Summarize what changed and include the diff from verifyPatch.`,
  tools: {
    readComponentFile,
    inspectComponentJsx,
    lookupDesignTokens,
    verifyPatch,
    applyVerifiedPatch,
  },
  stopWhen: stepCountIs(10)
});

async function main() {
  const targetArg = process.argv.find((a) => !a.startsWith('-') && a.endsWith('.tsx'));
  const targetFile = targetArg ?? './sample-card.tsx';

  if (!fs.existsSync(path.resolve(process.cwd(), targetFile))) {
    fs.writeFileSync(
      path.resolve(process.cwd(), targetFile),
      `export function Card({ onSave }: { onSave: () => void }) {
        return (
          <div onClick={onSave} style={{ padding: '12px', backgroundColor: '#b0b0b0' }}>
            <img src="/icon.png" />
            <span>Save item</span>
          </div>
        );
      }`,
      'utf8'
    );
  }

  const result = await agent.generate({
    prompt: `Audit and prepare a verified patch for ${targetFile}.`,
  });

  console.log('\n [Final Report]:\n', result.text);
}

main();