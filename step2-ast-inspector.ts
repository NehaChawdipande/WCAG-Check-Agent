import * as ts from 'typescript';
import { ToolLoopAgent, tool, stepCountIs } from 'ai';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { z } from 'zod';

const google = createGoogleGenerativeAI({
  apiKey: process.env.GOOGLE_GENERATIVE_AI_API_KEY ?? '',
});

// 1. Deterministic JSX AST scanner (no AI needed)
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

      // Rule A: Non-semantic clickable <div> or <span>
      if ((tagName === 'div' || tagName === 'span') && attrNames.includes('onClick')) {
        findings.push({
          line,
          tag: tagName,
          issue: `Clickable <${tagName}> lacks keyboard/button semantics; use <button type="button"> instead.`,
        });
      }

      // Rule B: Inline style prop (hardcoded values/tokens)
      if (attrNames.includes('style')) {
        findings.push({
          line,
          tag: tagName,
          issue: `Inline style prop found on <${tagName}>; move to design tokens / className.`,
        });
      }

      // Rule C: Missing alt text on <img>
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

// 2. Wrap the AST scanner as an agent tool
const inspectComponentJsx = tool({
  description: 'Parse a React TSX snippet into an AST and report accessibility and styling issues.',
  inputSchema: z.object({
    tsxCode: z.string().describe('The React TSX source code to inspect'),
  }),
  execute: async ({ tsxCode }) => {
    const findings = inspectJsxAst(tsxCode);
    console.log(`\n🌳 [Tool Executed] inspectComponentJsx -> found ${findings.length} issue(s)`);
    return { findings };
  },
});

// 3. Create the agent
const agent = new ToolLoopAgent({
  model: google('gemini-3.5-flash-lite'),
  instructions:
    'You are a React UI accessibility reviewer. Always call inspectComponentJsx first, then explain each finding clearly and show a clean, accessible TSX rewrite.',
  tools: { inspectComponentJsx },
  stopWhen: stepCountIs(4),
});

// 4. Run against a sample messy component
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
    prompt: `Audit this component:\n${sampleComponent}`,
  });

  console.log('\n [Final Answer]:\n', result.text);
}

main();