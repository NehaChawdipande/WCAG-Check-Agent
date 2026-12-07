import * as ts from 'typescript';
import { TOKEN_HEX_MAP } from '../config/design-tokens.js';
import type { AccessibilityRule } from './types.js';
import { findNearestAncestorBgHex, getClassTokens } from './helpers.js';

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
  const fgLuminance = relativeLuminance(fgHex);
  const bgLuminance = relativeLuminance(bgHex);
  if (fgLuminance === null || bgLuminance === null) return null;
  const lighter = Math.max(fgLuminance, bgLuminance);
  const darker = Math.min(fgLuminance, bgLuminance);
  return (lighter + 0.05) / (darker + 0.05);
}

const headingTags = new Set(['h1', 'h2', 'h3', 'h4', 'h5', 'h6']);

export const LOW_CONTRAST_RULE: AccessibilityRule = {
  id: 'LOW_CONTRAST',
  description: 'Check known text and background tokens against WCAG AA contrast thresholds.',
  check: ({ opening, tagName, line }) => {
    const tokens = getClassTokens(opening);
    const ownBgToken = tokens.find((token) => token.startsWith('bg-') && TOKEN_HEX_MAP[token]);
    const textToken = tokens.find((token) => token.startsWith('text-') && TOKEN_HEX_MAP[token]);
    const fgHex = textToken ? TOKEN_HEX_MAP[textToken] : undefined;
    const bgHex = ownBgToken
      ? TOKEN_HEX_MAP[ownBgToken]
      : findNearestAncestorBgHex(opening);

    if (!fgHex || !bgHex || !textToken) return [];

    const ratio = getContrastRatio(fgHex, bgHex);
    const isLargeText =
      tokens.includes('text-lg') ||
      tokens.includes('text-xl') ||
      tokens.includes('text-2xl') ||
      headingTags.has(tagName);
    const minRequired = isLargeText ? 3.0 : 4.5;

    if (ratio === null || ratio >= minRequired) return [];
    return [
      {
        rule: 'LOW_CONTRAST',
        wcag: '1.4.3 Contrast (Minimum)',
        line,
        message: `${textToken} has a contrast ratio of ${ratio.toFixed(2)}:1 (needs at least ${minRequired}:1 for WCAG AA). Pick a higher-contrast text token from lookupDesignTokens.`,
      },
    ];
  },
};
