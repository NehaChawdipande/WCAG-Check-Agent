import { ToolLoopAgent, tool, stepCountIs } from 'ai';
import { google } from '@ai-sdk/google';
import { z } from 'zod';

// 1. A plain TypeScript helper function (deterministic math — no AI needed)
function getContrastRatio(hex1: string, hex2: string): number {
  const luminance = (hex: string) => {

    const rgb = hex.replace('#', '').match(/.{2}/g)!.map((c) => {
      const v = parseInt(c, 16) / 255;
      return v <= 0.03928 ? v / 12.92 : Math.pow((v + 0.055) / 1.055, 2.4);
    });
    const [r = 0, g = 0, b = 0] = rgb;
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const [l1, l2] = [luminance(hex1), luminance(hex2)];
  return Number(((Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05)).toFixed(2));
}

// 2. Wrap that function as a "tool" the LLM can call
const checkWcagContrast = tool({
  description: 'Calculate the WCAG 2.1 contrast ratio between a text color and background color.',
  inputSchema: z.object({
    textHex: z.string().describe('Foreground text hex color, e.g. "#ffffff"'),
    bgHex: z.string().describe('Background hex color, e.g. "#cccccc"'),
  }),
  execute: async ({ textHex, bgHex }) => {
    const ratio = getContrastRatio(textHex, bgHex);
    console.log(`\n [Tool Executed] checkWcagContrast(${textHex}, ${bgHex}) -> ${ratio}:1`);
    return { ratio, passesAA: ratio >= 4.5 };
  },
});

// 3. Create the agent with a bounded loop
const agent = new ToolLoopAgent({
  model: google('gemini-3.5-flash-lite'),
  instructions: 'You are a WCAG accessibility assistant. Always use checkWcagContrast to verify colors before answering. If a pair fails AA (< 4.5), suggest a darker/lighter hex and test your suggestion with the tool too!',
  tools: { checkWcagContrast },
  stopWhen: stepCountIs(5),
});

// 4. Run it!
async function main() {
  const result = await agent.generate({
    prompt: 'Is white text (#ffffff) on a light gray button (#b0b0b0) accessible?',
  });

  console.log('\n [Final Answer]:\n', result.text);
}

main();