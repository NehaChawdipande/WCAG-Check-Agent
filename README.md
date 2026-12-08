# Accessibility Remediation Agent

An autonomous TypeScript CLI agent that audits rendered HTML with axe-core, checks TSX source for design-system token drift, proposes fixes with Gemini via the Vercel AI SDK, and verifies proposed patches with the TypeScript compiler and deterministic source checks.

## Scope When Used As-Is

axe-core checks the rendered DOM supplied with `--html`; the CLI does not execute components or start the application. Without rendered HTML, only source-level design-system checks run, and the result is not a WCAG audit. axe-core runs in jsdom, so browser-dependent checks can be returned as incomplete and must be reviewed in a real browser. Re-render and audit the updated component to verify a proposed patch; the CLI does not do this automatically. Contrast checks on TSX remain a heuristic limited to recognized literal utility classes and colors in `TOKEN_HEX_MAP`. Treat findings and suggested fixes as assistance, and validate the application separately.

## Quick Start

```bash
npm install
$env:GOOGLE_GENERATIVE_AI_API_KEY="your-api-key"

# Audit the sample (writes verified fixes unless --dry-run is provided)
npm run wcag-audit

# Audit a particular TSX file without writing changes
npx tsx audit-agent.ts --dry-run ./path/to/Component.tsx

# Audit a component using its rendered HTML with axe-core
npx tsx audit-agent.ts --dry-run ./path/to/Component.tsx --html ./path/to/rendered-component.html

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
    accessibility.ts           Source-level design-system checks
    axe.ts                     axe-core audit for rendered HTML using jsdom
    contrast.ts                WCAG contrast rule and luminance math
    index.ts                   Source-level checks and axe-core export
    index.test.ts              Deterministic scanner tests
sample-card.tsx                Example component
```

## Customize the Rules

axe-core owns the rendered-DOM accessibility rule set. To audit, provide the component's rendered HTML with `--html` (or call `scanHtmlAccessibility` directly); it returns violations and the IDs of checks axe-core could not fully evaluate. axe-core findings include the rule ID, impact, and WCAG criteria where available. To add project-specific source checks, start in [`src/rules/accessibility.ts`](./src/rules/accessibility.ts); each entry in `DESIGN_SYSTEM_RULES` has an `id`, a short `description`, and a `check(context)` function. The context provides:

- `opening`: the JSX opening or self-closing element.
- `parentElement`: the enclosing JSX element, when available.
- `sourceFile`, `tagName`, and 1-based `line`.

Use the shared helpers from [`src/rules/helpers.ts`](./src/rules/helpers.ts) for reading JSX attributes and classes. A source-level rule returns an array of issues; return an empty array when it does not apply. Do not duplicate WCAG rules that axe-core checks on the rendered DOM.

To add a separate rule module:

1. Create a file under `src/rules/` exporting an `AccessibilityRule`.
2. Import it in [`src/rules/index.ts`](./src/rules/index.ts) and add it to `RULES`.
3. Add a focused case in `src/rules/index.test.ts`.

Use [`src/config/design-tokens.ts`](./src/config/design-tokens.ts) to maintain the approved token classes returned to the agent. Update `TOKEN_HEX_MAP` there for every known foreground/background color token used by `LOW_CONTRAST`; unknown colors are intentionally skipped rather than guessed.

Run `npm test` and `npx tsc --noEmit` after changing rules or tokens.

## Audits

The axe-core audit reports violations found in the supplied rendered HTML, including the affected element, rule help, impact, and mapped WCAG success criteria. `scanHtmlAccessibility(html)` is asynchronous and can also be used from another integration that already has rendered markup. Its result includes `incompleteRules`; these require manual or browser-based review, not a pass.

The TSX scanner is retained only for source-specific design-system checks:

| Rule ID | WCAG / purpose | What it catches |
| :--- | :--- | :--- |
| `INLINE_STYLE` | Design-system compliance | Inline `style` props that bypass design tokens. |
| `LOW_CONTRAST` | Design-system contrast heuristic | Known `text-*` and `bg-*` token pairs below the AA contrast thresholds. |

Contrast checks only work for literal class strings and colors present in `TOKEN_HEX_MAP`. They use a white canvas fallback if no known ancestor background is found. They supplement but do not replace axe-core's rendered-DOM checks.

## Example Agent Run

These screenshots show the `TeamInviteCard.tsx` example before the audit, the agent's terminal output, and the resulting component after remediation.

### Before

![TeamInviteCard component before the accessibility audit](./BeforeWCAG.png)

### Agent Output

![Terminal output from the WCAG accessibility agent](./WCAGAgentOutput.png)

### After

![TeamInviteCard component after the agent's proposed fixes](./AfterWCAGAgent.png)
