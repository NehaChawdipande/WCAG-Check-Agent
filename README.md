# Frontend WCAG 2.2 & Design-System Remediation Agent

An autonomous TypeScript CLI agent that scans React/TSX components for WCAG 2.2 Level AA accessibility issues and design-system token drift, proposes fixes with Gemini via the Vercel AI SDK, and verifies proposed patches with the TypeScript compiler and deterministic AST rules.

## Scope When Used As-Is

Out of the box, the agent checks a defined set of static patterns in React/TSX source; it is not a complete WCAG 2.2 audit. It does not run the application or verify rendered layouts, runtime interactions, or behavior with assistive technology. Contrast checks are limited to recognized literal utility classes and colors in `TOKEN_HEX_MAP`; dynamic or unknown colors are skipped. Treat findings and suggested fixes as assistance, and validate the application separately.

Still working on updates to add axe-core for stronger rules.

## Quick Start

```bash
npm install
$env:GOOGLE_GENERATIVE_AI_API_KEY="your-api-key"

# Audit the sample (writes verified fixes unless --dry-run is provided)
npm run wcag-audit

# Audit a particular TSX file without writing changes
npx tsx audit-agent.ts --dry-run ./path/to/Component.tsx

# Run deterministic rule tests and type-check
npm test
npx tsc --noEmit
```

`npm run wcag-audit:write` is kept as an explicit write-mode alias. Review changes with `git diff` before committing.

## Project Layout

```text
audit-agent.ts                 CLI, Gemini workflow, and patch verification
src/
  config/
    design-tokens.ts           Approved classes and hex colors for contrast checks
  rules/
    types.ts                   Rule and issue types
    helpers.ts                 Shared TypeScript JSX AST helpers
    accessibility.ts           Built-in structural accessibility checks
    contrast.ts                WCAG contrast rule and luminance math
    index.ts                   Rule registry and AST traversal
    index.test.ts              Deterministic scanner tests
sample-card.tsx                Example component
```

## Customize the Rules

Rules run deterministically before a proposed patch is accepted, so a custom rule can block a patch that still has the issue. Start in [`src/rules/accessibility.ts`](./src/rules/accessibility.ts) to edit the built-in checks. Each entry in `ACCESSIBILITY_RULES` has an `id`, a short `description`, and a `check(context)` function. The context provides:

- `opening`: the JSX opening or self-closing element.
- `parentElement`: the enclosing JSX element, when available.
- `sourceFile`, `tagName`, and 1-based `line`.

Use the shared helpers from [`src/rules/helpers.ts`](./src/rules/helpers.ts) for reading JSX attributes and classes. A rule returns an array of issues; return an empty array when it does not apply.

To add a separate rule module:

1. Create a file under `src/rules/` exporting an `AccessibilityRule`.
2. Import it in [`src/rules/index.ts`](./src/rules/index.ts) and add it to `RULES`.
3. Add a focused case in `src/rules/index.test.ts`.

Use [`src/config/design-tokens.ts`](./src/config/design-tokens.ts) to maintain the approved token classes returned to the agent. Update `TOKEN_HEX_MAP` there for every known foreground/background color token used by `LOW_CONTRAST`; unknown colors are intentionally skipped rather than guessed.

Run `npm test` and `npx tsc --noEmit` after changing rules or tokens.

## Built-in Rules

| Rule ID | WCAG / purpose | What it catches |
| :--- | :--- | :--- |
| `MISSING_ALT` | 1.1.1 Non-text Content | Images without an `alt` attribute. |
| `MISSING_FORM_LABEL` | 1.3.1 / 4.1.2 | Form controls without a label, `id`, `aria-label`, or `aria-labelledby`. |
| `NON_INTERACTIVE_CLICK` | 2.1.1 / 4.1.2 | Clickable non-interactive elements lacking a role or keyboard handler. |
| `MISSING_BUTTON_TYPE` | 4.1.2 Name, Role, Value | Buttons without an explicit `type`. |
| `POSITIVE_TAB_INDEX` | 2.4.3 Focus Order | Numeric `tabIndex` values greater than zero. |
| `HIDDEN_FOCUSABLE` | 4.1.2 Name, Role, Value | Focusable controls marked `aria-hidden="true"`. |
| `REDUNDANT_ROLE` | 4.1.2 Name, Role, Value | Redundant native roles, such as `role="button"` on a button. |
| `EMPTY_HEADING` | 2.4.6 Headings and Labels | Headings without children or accessible labels. |
| `INLINE_STYLE` | Design-system compliance | Inline `style` props that bypass design tokens. |
| `LOW_CONTRAST` | 1.4.3 Contrast (Minimum) | Known `text-*` and `bg-*` token pairs below 4.5:1 for normal text or 3:1 for large text. |

Contrast checks only work for literal class strings and colors present in `TOKEN_HEX_MAP`. They use a white canvas fallback if no known ancestor background is found.

## Example Agent Run

These screenshots show the `TeamInviteCard.tsx` example before the audit, the agent's terminal output, and the resulting component after remediation.

### Before

![TeamInviteCard component before the accessibility audit](./BeforeWCAG.png)

### Agent Output

![Terminal output from the WCAG accessibility agent](./WCAGAgentOutput.png)

### After

![TeamInviteCard component after the agent's proposed fixes](./AfterWCAGAgent.png)
