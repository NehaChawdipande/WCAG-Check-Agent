# Frontend WCAG & Design-System Audit Agent

An autonomous CLI agent in TypeScript that inspects React/TSX components using the **TypeScript Compiler AST**, flags accessibility and styling violations, maps raw styles to **design tokens**, and **verifies patches** via TypeScript transpilation and re-auditing before diffing or writing changes.

## How It Works

1. **Deterministic AST Inspection (`ts.createSourceFile`)**: Parses TSX into an Abstract Syntax Tree to detect clickable non-semantic elements (`<div onClick>`), inline `style={{...}}` props, and missing `alt` attributes without relying on brittle regex.
2. **Design-Token Grounding**: Resolves colors, spacing, and interaction styles against an approved token map.
3. **Bounded Tool Loop (`ToolLoopAgent`)**: Uses the Vercel AI SDK (`ToolLoopAgent`) with Zod schemas and `stepCountIs` to chain tool calls safely.
4. **Verification Gate (`verifyPatch`)**: Transpiles candidate patches with TypeScript and re-runs the AST scanner so fixes must pass `0` syntax errors and `0` remaining violations before being accepted.

## Example Before / After

**Before (`sample-card.tsx`):**
- `<div onClick={onSave}>` lacks keyboard/button semantics
- Inline `style={{ padding: '12px', backgroundColor: '#b0b0b0' }}` bypasses design tokens
- `<img src="/icon.png" />` is missing an `alt` attribute

**After (Verified Patch):**
- Semantic `<button type="button" onClick={onSave}>`
- Approved token classes instead of inline styles
- Explicit `alt` attribute on `<img>`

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