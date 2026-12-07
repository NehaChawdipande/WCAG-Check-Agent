import type { AccessibilityRule, AuditIssue, RuleContext } from './types.js';
import {
  getJsxAttribute,
  getNumericLiteralAttr,
  getStringLiteralAttr,
  isInsideLabelElement,
} from './helpers.js';

const nonInteractiveTags = new Set(['div', 'span', 'p', 'section', 'article']);
const focusableTags = new Set(['button', 'a', 'input', 'select', 'textarea']);
const headingTags = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

function issue(
  context: RuleContext,
  rule: string,
  wcag: string,
  message: string
): AuditIssue {
  return { rule, wcag, line: context.line, message };
}

export const ACCESSIBILITY_RULES: AccessibilityRule[] = [
  {
    id: 'MISSING_ALT',
    description: 'Require alt text on images.',
    check: (context) =>
      context.tagName === 'img' && !getJsxAttribute(context.opening, 'alt')
        ? [
            issue(
              context,
              'MISSING_ALT',
              '1.1.1 Non-text Content',
              '<img> element is missing an alt attribute (use descriptive text or alt="" if decorative).'
            ),
          ]
        : [],
  },
  {
    id: 'INLINE_STYLE',
    description: 'Flag inline styles that bypass design-system tokens.',
    check: (context) =>
      getJsxAttribute(context.opening, 'style')
        ? [
            issue(
              context,
              'INLINE_STYLE',
              'Design System Token Compliance',
              `<${context.tagName}> uses inline style={{...}}; replace with approved design-system utility classes.`
            ),
          ]
        : [],
  },
  {
    id: 'MISSING_FORM_LABEL',
    description: 'Require accessible names for form controls.',
    check: (context) => {
      const { opening, tagName } = context;
      if (tagName !== 'input' && tagName !== 'select' && tagName !== 'textarea') return [];
      if (getStringLiteralAttr(opening, 'type') === 'hidden') return [];

      const hasAccessibleName =
        getJsxAttribute(opening, 'aria-label') ||
        getJsxAttribute(opening, 'aria-labelledby') ||
        getJsxAttribute(opening, 'id') ||
        isInsideLabelElement(opening);
      return hasAccessibleName
        ? []
        : [
            issue(
              context,
              'MISSING_FORM_LABEL',
              '1.3.1 Info and Relationships / 4.1.2 Name, Role, Value',
              `<${tagName}> lacks an associated <label>, id, aria-label, or aria-labelledby.`
            ),
          ];
    },
  },
  {
    id: 'MISSING_BUTTON_TYPE',
    description: 'Require an explicit type on buttons.',
    check: (context) =>
      context.tagName === 'button' && !getJsxAttribute(context.opening, 'type')
        ? [
            issue(
              context,
              'MISSING_BUTTON_TYPE',
              '4.1.2 Name, Role, Value',
              '<button> is missing an explicit type attribute (e.g. type="button" or type="submit").'
            ),
          ]
        : [],
  },
  {
    id: 'NON_INTERACTIVE_CLICK',
    description: 'Flag clickable non-interactive elements without keyboard support.',
    check: (context) => {
      const { opening, tagName } = context;
      if (!nonInteractiveTags.has(tagName) || !getJsxAttribute(opening, 'onClick')) return [];

      const hasRole = Boolean(getJsxAttribute(opening, 'role'));
      const hasKeyboardHandler = Boolean(
        getJsxAttribute(opening, 'onKeyDown') || getJsxAttribute(opening, 'onKeyUp')
      );
      return hasRole && hasKeyboardHandler
        ? []
        : [
            issue(
              context,
              'NON_INTERACTIVE_CLICK',
              '2.1.1 Keyboard / 4.1.2 Name, Role, Value',
              `<${tagName}> with onClick should be a native <button> or provide an interactive role and keyboard handler.`
            ),
          ];
    },
  },
  {
    id: 'POSITIVE_TAB_INDEX',
    description: 'Prevent positive tabIndex values from disrupting focus order.',
    check: (context) => {
      const tabIndex = getNumericLiteralAttr(context.opening, 'tabIndex');
      return tabIndex !== undefined && tabIndex > 0
        ? [
            issue(
              context,
              'POSITIVE_TAB_INDEX',
              '2.4.3 Focus Order',
              `Avoid tabIndex={${tabIndex}}; positive tabIndex values disrupt natural keyboard focus order.`
            ),
          ]
        : [];
    },
  },
  {
    id: 'HIDDEN_FOCUSABLE',
    description: 'Prevent focusable elements from being hidden from assistive technology.',
    check: (context) => {
      const { opening, tagName } = context;
      if (getStringLiteralAttr(opening, 'aria-hidden') !== 'true') return [];

      const tabIndex = getNumericLiteralAttr(opening, 'tabIndex');
      const isFocusable = focusableTags.has(tagName) || (tabIndex !== undefined && tabIndex >= 0);
      return isFocusable
        ? [
            issue(
              context,
              'HIDDEN_FOCUSABLE',
              '4.1.2 Name, Role, Value',
              `<${tagName}> sets aria-hidden="true" while remaining keyboard-focusable.`
            ),
          ]
        : [];
    },
  },
  {
    id: 'REDUNDANT_ROLE',
    description: 'Remove explicit roles already provided by native elements.',
    check: (context) => {
      const role = getStringLiteralAttr(context.opening, 'role');
      if (
        !(
          (context.tagName === 'button' && role === 'button') ||
          (context.tagName === 'a' && role === 'link')
        )
      ) {
        return [];
      }
      return [
        issue(
          context,
          'REDUNDANT_ROLE',
          '4.1.2 Name, Role, Value',
          `<${context.tagName}> already has an implicit "${role}" role; remove redundant role="${role}".`
        ),
      ];
    },
  },
  {
    id: 'EMPTY_HEADING',
    description: 'Require text or an accessible label in heading elements.',
    check: (context) => {
      const { opening, parentElement, tagName } = context;
      if (!headingTags.has(tagName)) return [];
      const hasAccessibleName = Boolean(
        getJsxAttribute(opening, 'aria-label') || getJsxAttribute(opening, 'aria-labelledby')
      );
      if ((parentElement?.children.length ?? 0) > 0 || hasAccessibleName) return [];
      return [
        issue(
          context,
          'EMPTY_HEADING',
          '2.4.6 Headings and Labels',
          `<${tagName}> has no text content or accessible label.`
        ),
      ];
    },
  },
];
