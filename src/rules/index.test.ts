import assert from 'node:assert/strict';
import test from 'node:test';
import { scanHtmlAccessibility } from './axe.js';
import { scanJsxDesignSystem } from './index.js';

test('axe-core reports rendered DOM accessibility violations', async () => {
  const { issues } = await scanHtmlAccessibility(`<!doctype html>
    <html lang="en">
      <head><title>Audit fixture</title></head>
      <body>
        <main>
          <img src="/icon.png">
          <button></button>
          <input type="text">
        </main>
      </body>
    </html>
  `);
  const rules = new Set(issues.map((item) => item.rule));

  assert.ok(rules.has('axe:image-alt'));
  assert.ok(rules.has('axe:button-name'));
  assert.ok(rules.has('axe:label'));
  assert.ok(issues.every((item) => item.wcag !== 'Accessibility'));
});

test('axe-core returns no violations for a basic accessible DOM', async () => {
  const { issues } = await scanHtmlAccessibility(`<!doctype html>
    <html lang="en">
      <head><title>Audit fixture</title></head>
      <body><main><h1>Welcome</h1><button type="button">Continue</button></main></body>
    </html>
  `);

  assert.equal(issues.length, 0);
});

test('source scanner only reports supplemental design-system issues', () => {
  const issues = scanJsxDesignSystem(`
    <p style={{ color: 'red' }} />
  `);
  const ruleIds = new Set(issues.map((item) => item.rule));

  assert.deepEqual([...ruleIds], ['INLINE_STYLE']);
});

test('contrast rule resolves inherited backgrounds and large-text thresholds', () => {
  const issues = scanJsxDesignSystem(`
    <div className="bg-white">
      <span className="text-slate-400">Small copy</span>
      <h2 className="text-slate-400">Large heading</h2>
      <span className="text-slate-700">Readable copy</span>
    </div>
  `);

  const contrastIssues = issues.filter((item) => item.rule === 'LOW_CONTRAST');
  assert.equal(contrastIssues.length, 2);
  assert.ok(contrastIssues.some((item) => item.message.includes('at least 4.5:1')));
  assert.ok(contrastIssues.some((item) => item.message.includes('at least 3:1')));
});
