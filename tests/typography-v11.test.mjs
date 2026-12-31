import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';

const read = path => readFileSync(new URL('../' + path, import.meta.url), 'utf8');
const main = read('index.html');
const routine = read('css/routine-design.css');
const meals = read('meals/style.css');
const allStyles = [routine, meals, ...['css/family-sync.css', 'css/weekly-analytics.css', 'js/next-activity.css', 'meals/v3-design.css', 'meals/observations.css', 'meals/introduction.css', 'meals/rotation.css'].map(read)];
const stack = /-apple-system\s*,\s*BlinkMacSystemFont\s*,\s*system-ui\s*,\s*"Segoe UI"\s*,\s*Roboto\s*,\s*Arial\s*,\s*sans-serif/;

test('native typography is immediately available and shared by routine, fallback and food iframe', () => {
  assert.match(main, stack);
  assert.match(routine, stack);
  assert.match(meals, stack);
  assert.match(main, /--f-num:\s*var\(--f-body\)/);
  assert.match(routine, /--f-num:\s*var\(--f-body\)/);
  assert.doesNotMatch(main + '\n' + allStyles.join('\n'), /fonts\.googleapis\.com|fonts\.gstatic\.com|\bOnest\b|\bRubik\b/i);
});
test('body remains regular and timers keep lighter tabular figures', () => {
  assert.match(routine, /body\s*\{[^}]*font-weight:400/);
  assert.match(meals, /:root\s*\{[^}]*font-weight:400/);
  assert.match(routine, /#app-shell \.big\s*\{[^}]*font-weight:500[^}]*font-feature-settings:"tnum"/);
  assert.match(main, /\.big\s*\{[^}]*font-variant-numeric:\s*tabular-nums/);
  assert.match(read('js/next-activity.css'), /\.next-activity-clock\s*\{[^}]*font-weight:500[^}]*font-variant-numeric:tabular-nums/);
  assert.match(meals, /\.stat b\s*\{[^}]*font-weight:500[^}]*font-variant-numeric:tabular-nums/);
});
test('routine, food and family typography uses normal, medium and semibold instead of very heavy headings', () => {
  assert.match(routine, /#app-shell h1\s*\{[^}]*font-weight:600/);
  assert.match(read('css/family-sync.css'), /#app-shell \.family-sync-card h2\s*\{[^}]*font-weight:600/);
  assert.match(meals, /h1\s*\{[^}]*font-weight:600/);
  for (const style of allStyles) {
    const weights = [...style.matchAll(/font-weight:\s*(\d+)\b/g)].map(m=>Number(m[1]));
    assert.ok(weights.every(w=>w>=400 && w<=600), `Unexpected light/heavy numeric weight: ${weights}`);
  }
});
