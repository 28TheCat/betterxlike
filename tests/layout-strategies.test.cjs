const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

function strategies() {
  const context = vm.createContext({});
  vm.runInContext(fs.readFileSync(path.join(__dirname, '..', 'layout-strategies.js'), 'utf8'), context);
  return context.BxlLayoutParts;
}

test('column metrics follow responsive breakpoints', () => {
  const { columnMetrics } = strategies();
  for (const [width, columns] of [[539, 1], [540, 2], [799, 2], [800, 3], [1059, 3], [1060, 4]]) {
    const metrics = columnMetrics(width);
    assert.equal(metrics.columns, columns);
    assert.equal(metrics.left.length, columns);
    assert.ok(metrics.cardWidth > 0);
  }
});

test('column caps and spacing apply at wide and narrow widths', () => {
  const { columnMetrics } = strategies();
  assert.equal(columnMetrics(1320, { maxColumns: 5, gap: 16 }).columns, 5);
  assert.equal(columnMetrics(2000, { maxColumns: 2, gap: 32 }).columns, 2);
  assert.equal(columnMetrics(500, { maxColumns: 5, gap: 16 }).columns, 1);
  assert.equal(columnMetrics(1320, { maxColumns: 5, gap: 32 }).columns, 4);
  const metrics = columnMetrics(1400, { maxColumns: 5, gap: 24 });
  assert.equal(metrics.columns, 5);
  assert.equal(metrics.left[1] - metrics.left[0], metrics.cardWidth + 24);
});

test('masonry retains assignments and bounds placement history', () => {
  const { MasonryStrategy } = strategies();
  const strategy = new MasonryStrategy();
  const records = Array.from({ length: 5 }, (_, index) => ({
    key: 'tweet:' + index, article: {}, index, height: 100,
    rect: { top: index * 100, width: 200, height: 100 }
  }));
  const plan = () => strategy.plan({ records, columns: 2, cardWidth: 200,
    virtual: true, gridRect: { top: 0, height: 1000 }, positions: new Map() });
  plan();
  assert.deepEqual(records.map(record => record.column), [0, 1, 0, 1, 0]);
  plan();
  assert.equal(strategy.assignments.size, 5);
  for (let i = 0; i < 5000; i++) strategy.setBounded(strategy.placements, i, {});
  assert.equal(strategy.placements.size, 4096);
});
