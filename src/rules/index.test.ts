import assert from 'node:assert/strict';
import test from 'node:test';
import { scanJsxAccessibility } from './index.js';

test('scanner runs the registered accessibility checks', () => {
  const issues = scanJsxAccessibility(`
    <div onClick={save}>
      <img src="/icon.png" />
      <button role="button"><input /></button>
      <a role="link" tabIndex={2} aria-hidden="true" />
      <p style={{ color: 'red' }} />
      <h2 />
    </div>
  `);
  const ruleIds = new Set(issues.map((item) => item.rule));

  for (const rule of [
    'MISSING_ALT',
    'INLINE_STYLE',
    'MISSING_FORM_LABEL',
    'MISSING_BUTTON_TYPE',
    'NON_INTERACTIVE_CLICK',
    'POSITIVE_TAB_INDEX',
    'HIDDEN_FOCUSABLE',
    'REDUNDANT_ROLE',
    'EMPTY_HEADING',
  ]) {
    assert.ok(ruleIds.has(rule), `Expected ${rule} to be reported`);
  }
});

test('contrast rule resolves inherited backgrounds and large-text thresholds', () => {
  const issues = scanJsxAccessibility(`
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
