import * as ts from 'typescript';
import { ToolLoopAgent, tool, stepCountIs } from 'ai';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { z } from 'zod';

const google = createGoogleGenerativeAI({
  apiKey: process.env.GOOGLE_GENERATIVE_AI_API_KEY ?? '',
});

// 1. Deterministic JSX AST scanner (same as Step 2)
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

// 2. Design-token lookup dictionary
const DESIGN_TOKENS: Record<string, string> = {
  '#b0b0b0': 'bg-surface-muted text-ink-primary (WCAG AA compliant)',
  '12px': 'p-3',
  buttonBase: 'inline-flex items-center gap-2 rounded-md border-0 cursor-pointer',
};

// 3. Tools: Inspect -> Lookup Tokens -> Verify Patch
const inspectComponentJsx = tool({
  description: 'Audit a React TSX component AST for WCAG and inline-style violations.',
  inputSchema: z.object({
    tsxCode: z.string(),
  }),
  execute: async ({ tsxCode }) => {
    const findings = inspectJsxAst(tsxCode);
    console.log(`\n [Tool 1: inspectComponentJsx] -> ${findings.length} violation(s)`);
    return { findings };
  },
});

const lookupDesignTokens = tool({
  description: 'Look up approved design-system Tailwind token classes.',
  inputSchema: z.object({
    query: z.string().describe('Raw color, spacing, or element type to look up'),
  }),
  execute: async ({ query }) => {
    console.log(`\n [Tool 2: lookupDesignTokens] -> "${query}"`);
    return { tokens: DESIGN_TOKENS };
  },
});

const verifyPatch = tool({
  description: 'Verify that patched TSX code compiles cleanly and has ZERO remaining AST/WCAG violations.',
  inputSchema: z.object({
    patchedCode: z.string().describe('The complete rewritten TSX component code'),
  }),
  execute: async ({ patchedCode }) => {
    // Check 1: Does TypeScript/JSX parse & transpile without syntax errors?
    const transpiled = ts.transpileModule(patchedCode, {
      compilerOptions: { jsx: ts.JsxEmit.React, target: ts.ScriptTarget.ES2022 },
      reportDiagnostics: true,
    });
    const syntaxErrors = (transpiled.diagnostics ?? []).map((d) =>
      ts.flattenDiagnosticMessageText(d.messageText, '\n')
    );

    // Check 2: Re-run the exact same AST audit on the patched code!
    const remainingIssues = inspectJsxAst(patchedCode);
    const passed = syntaxErrors.length === 0 && remainingIssues.length === 0;

    console.log(
      `\n [Tool 3: verifyPatch] -> passed=${passed} (syntaxErrors=${syntaxErrors.length}, remainingIssues=${remainingIssues.length})`
    );

    return { passed, syntaxErrors, remainingIssues };
  },
});

// 4. The Agent with a mandatory verification gate
const agent = new ToolLoopAgent({
  model: google('gemini-3.5-flash-lite'),
  instructions: `You are an autonomous Frontend WCAG & Design-System Audit Agent.
Follow this exact workflow:
1. Call inspectComponentJsx on the input component.
2. Call lookupDesignTokens to get approved Tailwind token classes (never leave inline style={{...}} props).
3. Rewrite the full TSX component fixing every issue.
4. Call verifyPatch with your complete rewritten TSX code.
5. If verifyPatch returns passed: false, fix the remainingIssues and call verifyPatch again until passed: true.
6. Only after passed: true, present the verified code and a concise summary of fixes.`,
  tools: { inspectComponentJsx, lookupDesignTokens, verifyPatch },
  stopWhen: stepCountIs(8),
});

const sampleComponent = `
export function Card({ onSave }: { onSave: () => void }) {
  return (
    <div onClick={onSave} style={{ padding: '12px', backgroundColor: '#b0b0b0' }}>
      <img src="/icon.png" />
      <span>Save item</span>
    </div>
  );
}
`;

async function main() {
  const result = await agent.generate({
    prompt: `Audit and patch this component:\n${sampleComponent}`,
  });

  console.log('\n [Final Verified Output]:\n', result.text);
}

main();