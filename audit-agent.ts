import * as fs from 'node:fs';
import * as path from 'node:path';
import * as ts from 'typescript';
import { ToolLoopAgent, tool, stepCountIs } from 'ai';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { z } from 'zod';
import { DESIGN_TOKENS } from './src/config/design-tokens.js';
import { scanHtmlAccessibility, scanJsxDesignSystem } from './src/rules/index.js';

export type { AuditIssue } from './src/rules/index.js';

const google = createGoogleGenerativeAI({
  apiKey: process.env.GOOGLE_GENERATIVE_AI_API_KEY ?? '',
});

const dryRun = process.argv.includes('--dry-run');
let configuredRenderedHtml: string | undefined;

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
    'Checks TSX design-system conventions and, when renderedHtml is supplied, audits the rendered DOM with axe-core.',
  inputSchema: z.object({
    code: z.string().describe('The TSX source code to inspect.'),
    fileName: z.string().optional().describe('Optional file name for diagnostics.'),
    renderedHtml: z.string().optional().describe('Rendered HTML for a complete axe-core DOM audit.'),
  }),
  execute: async ({ code, fileName, renderedHtml }) => {
    const axeHtml = renderedHtml ?? configuredRenderedHtml;
    const sourceIssues = scanJsxDesignSystem(code, fileName ?? 'component.tsx');
    const axeAudit = axeHtml === undefined ? undefined : await scanHtmlAccessibility(axeHtml);
    const axeIssues = axeAudit?.issues ?? [];
    const issues = [...axeIssues, ...sourceIssues];
    return {
      issueCount: issues.length,
      axeScanned: axeHtml !== undefined,
      axeIncompleteRules: axeAudit?.incompleteRules ?? [],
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
    'Verifies a proposed TSX patch by checking TypeScript transpilation and source-level design-system rules. Pass newly rendered HTML to also run axe-core.',
  inputSchema: z.object({
    patchedCode: z.string().describe('The proposed remediated TSX source code.'),
    fileName: z.string().optional().describe('Optional file name.'),
    renderedHtml: z.string().optional().describe('Newly rendered HTML for the patched component.'),
  }),
  execute: async ({ patchedCode, fileName, renderedHtml }) => {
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

    const sourceIssues = scanJsxDesignSystem(patchedCode, targetName);
    const axeAudit =
      renderedHtml === undefined ? undefined : await scanHtmlAccessibility(renderedHtml);
    const axeIssues = axeAudit?.issues ?? [];
    const remainingIssues = [...axeIssues, ...sourceIssues];
    const passed = syntaxErrors.length === 0 && remainingIssues.length === 0;

    return {
      passed,
      axeScanned: renderedHtml !== undefined,
      axeIncompleteRules: axeAudit?.incompleteRules ?? [],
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
2. Call inspectComponentJsx on the component source code. It runs axe-core against rendered HTML when the user supplied it, plus source-level design-token checks.
3. If axeScanned is false, make clear that no rendered-DOM WCAG audit was run; source checks alone cannot establish accessibility compliance. If there are no issues, report only that no source-level issues were found.
4. Report axeIncompleteRules as requiring manual or real-browser review. If zero issues are found and axeScanned is true, report only that axe found no violations in the supplied rendered HTML; disclose any incomplete checks.
5. Call lookupDesignTokens to retrieve approved design-system utility classes before writing fixes.
6. Produce a minimal, idiomatic TypeScript/React patch that fixes the reported axe-core and source-level design-system issues. Preserve existing props, types, state, and behavior.
7. Call verifyPatch with patchedCode. If passed is false, fix syntaxErrors or remainingIssues and re-verify. If rendered HTML for the patched component is available, pass it so axe-core can verify the updated DOM; never reuse stale pre-patch HTML as verification. Report axeIncompleteRules for browser/manual follow-up.
8. Once verifyPatch returns passed: true, call applyVerifiedPatch with filePath and patchedCode.
9. Give a concise summary of the issues fixed, whether axe-core audited the initial and patched DOM, and whether changes were written or skipped due to --dry-run.`,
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
  const htmlFlagIndex = process.argv.indexOf('--html');
  const htmlPath = htmlFlagIndex < 0 ? undefined : process.argv[htmlFlagIndex + 1];

  if (!fs.existsSync(path.resolve(process.cwd(), targetFile))) {
    console.error(`Target file not found: ${targetFile}`);
    process.exit(1);
  }

  if (htmlFlagIndex >= 0) {
    if (!htmlPath || htmlPath.startsWith('-')) {
      console.error('Expected a rendered HTML file path after --html.');
      process.exit(1);
    }
    const resolvedHtmlPath = path.resolve(process.cwd(), htmlPath);
    if (!fs.existsSync(resolvedHtmlPath)) {
      console.error(`Rendered HTML file not found: ${htmlPath}`);
      process.exit(1);
    }
    configuredRenderedHtml = fs.readFileSync(resolvedHtmlPath, 'utf8');
  }

  console.log(
    `Auditing ${targetFile}${configuredRenderedHtml === undefined ? ' (source checks only; use --html for axe-core DOM audit)' : ' with axe-core DOM audit'} (${dryRun ? 'dry-run preview mode' : 'write-to-disk mode'})...\n`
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
