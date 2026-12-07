# Frontend WCAG 2.2 & Design-System Audit Agent

An autonomous TypeScript CLI agent that scans React/TSX components for **WCAG 2.2 Level AA** accessibility violations and design-system token drift, synthesizes minimal fixes using **Gemini** via the **Vercel AI SDK**, and verifies every patch through a deterministic TypeScript AST + compiler gate before writing to disk.

---

## Why a Hybrid AST + LLM Agent?

Standard LLM chat prompts can suggest accessibility improvements, but they vary across runs and can hallucinate class names or introduce JSX syntax regressions. This agent pairs **deterministic static analysis** with **LLM code synthesis** in a closed verification loop:

1. **Deterministic AST Inspection (`ts.createSourceFile`)** — Parses TSX syntax trees directly to catch structural WCAG 2.2, ARIA, form-labeling, and inline-style violations with zero guesswork.
2. **Design-System Token Grounding (`lookupDesignTokens`)** — Constrains remediation to approved utility tokens for surfaces, typography, buttons, form controls, and focus rings instead of arbitrary styles.
3. **Self-Verification Gate (`verifyPatch`)** — Re-runs both TypeScript transpilation (`ts.transpileModule`) and the full AST accessibility scanner on the generated patch. Changes are only applied once `syntaxErrors` and `remainingIssues` are both empty.
4. **Git-First Disk Workflow** — Writes verified patches directly to disk by default (so you can review and commit via `git diff`), with an opt-in `--dry-run` flag for preview-only runs.

---

## Supported Deterministic AST Rules

| Rule ID | WCAG 2.2 Criterion | What It Catches |
| :--- | :--- | :--- |
| `MISSING_ALT` | 1.1.1 Non-text Content | `<img>` elements missing an `alt` attribute. |
| `MISSING_FORM_LABEL` | 1.3.1 / 4.1.2 | `<input>`, `<select>`, and `<textarea>` controls lacking an associated `<label>`, `id`, `aria-label`, or `aria-labelledby`. |
| `NON_INTERACTIVE_CLICK` | 2.1.1 / 4.1.2 | Non-interactive elements (`<div>`, `<span>`, `<p>`, `<section>`, `<article>`) with `onClick` lacking an interactive `role` and keyboard handler (`onKeyDown` / `onKeyUp`). |
| `MISSING_BUTTON_TYPE` | 4.1.2 Name, Role, Value | `<button>` elements missing an explicit `type` (`"button"`, `"submit"`, or `"reset"`). |
| `POSITIVE_TAB_INDEX` | 2.4.3 Focus Order | Numeric `tabIndex > 0` values that disrupt natural keyboard navigation order. |
| `HIDDEN_FOCUSABLE` | 4.1.2 Name, Role, Value | Focusable controls (`<button>`, `<a>`, `<input>`, `<select>`, `<textarea>`, or `tabIndex >= 0`) marked with `aria-hidden="true"`. |
| `REDUNDANT_ROLE` | 4.1.2 Name, Role, Value | Redundant explicit roles on native semantic elements (e.g., `<button role="button">`, `<a role="link">`). |
| `EMPTY_HEADING` | 2.4.6 Headings and Labels | Heading elements (`<h1>`–`<h6>`) with no text children or accessible label. |
| `INLINE_STYLE` | Design-System Compliance | Inline `style={{...}}` overrides that bypass approved design tokens. |

---

## Architecture

```text
Target .tsx File
      │
      ▼
┌─────────────────────┐
│  readComponentFile  │  Loads component source inside project root
└─────────┬───────────┘
          ▼
┌─────────────────────┐
│ inspectComponentJsx │  TypeScript AST scan (9 WCAG / ARIA / token rules)
└─────────┬───────────┘
          ▼
┌─────────────────────┐
│ lookupDesignTokens  │  Fetches approved surface, text, button, form & focus tokens
└─────────┬───────────┘
          ▼
┌─────────────────────┐
│  Gemini Patch Gen   │  Synthesizes minimal, idiomatic TSX remediation
└─────────┬───────────┘
          ▼
┌─────────────────────┐
│     verifyPatch     │  Re-transpiles TSX + re-runs AST scan (loops if errors remain)
└─────────┬───────────┘
          ▼
┌─────────────────────┐
│ applyVerifiedPatch  │  Writes verified code to disk (unless --dry-run is passed)
└─────────────────────┘

## Quick Start

```bash
npm install
$env:GOOGLE_GENERATIVE_AI_API_KEY="your-api-key"

# Dry-run audit + diff on sample-card.tsx
npm run wcag-audit

# Audit a specific file
npx tsx audit-agent.ts ./path/to/Component.tsx

# Write verified patch to disk
npm run wcag-audit:write