import * as fs from 'node:fs';
import * as path from 'node:path';
import * as ts from 'typescript';
import { ToolLoopAgent, tool, stepCountIs } from 'ai';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { z } from 'zod';
import { DESIGN_TOKENS } from './src/config/design-tokens.js';
import { scanJsxAccessibility } from './src/rules/index.js';

export type { AuditIssue } from './src/rules/index.js';

const google = createGoogleGenerativeAI({
  apiKey: process.env.GOOGLE_GENERATIVE_AI_API_KEY ?? '',
});

const dryRun = process.argv.includes('--dry-run');

// ---------------------------------------------------------------------------
// 1. Agent Tools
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
    if (category === 'all') return DESIGN_TOKENS;
    return { [category]: DESIGN_TOKENS[category] };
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
// 2. Autonomous ToolLoopAgent Definition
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
// 3. CLI Entry Point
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
