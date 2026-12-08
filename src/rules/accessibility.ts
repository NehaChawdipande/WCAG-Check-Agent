import type { AccessibilityRule } from './types.js';
import { getJsxAttribute } from './helpers.js';

export const DESIGN_SYSTEM_RULES: AccessibilityRule[] = [
  {
    id: 'INLINE_STYLE',
    description: 'Flag inline styles that bypass design-system tokens.',
    check: (context) =>
      getJsxAttribute(context.opening, 'style')
        ? [
            {
              rule: 'INLINE_STYLE',
              wcag: 'Design System Token Compliance',
              line: context.line,
              message: `<${context.tagName}> uses inline style={{...}}; replace with approved design-system utility classes.`,
            },
          ]
        : [],
  },
];
