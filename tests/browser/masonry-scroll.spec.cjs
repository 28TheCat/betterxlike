const { test, expect } = require('@playwright/test');

async function openGrid(page) {
  await page.setViewportSize({ width: 685, height: 322 });
  await page.addInitScript(() => localStorage.setItem('bxl-preview-modes', JSON.stringify({ home: 'grid' })));
  await page.goto('/home?virtual=1');
  const grid = page.locator('#timeline');
  await expect(grid).toHaveCSS('--bxl-columns', '2');
  return () => grid.evaluate(async grid => {
    let previous;
    let stable = 0;
    for (let i = 0; i < 90; i++) {
      await new Promise(requestAnimationFrame);
      const cards = [...grid.querySelectorAll('[data-source-index] > [data-bxl-card]')].map(card => {
        const { x, y, height } = card.getBoundingClientRect();
        return { id: Number(card.parentElement.dataset.sourceIndex), x, top: y + scrollY, height };
      });
      const current = JSON.stringify(cards);
      stable = cards.length && current === previous ? stable + 1 : 0;
      if (stable >= 3) return cards;
      previous = current;
    }
    throw Error('Cards did not settle');
  });
}

test('media above the reading position grows and shrinks without moving the visible tweet', async ({ page }) => {
  const snapshot = await openGrid(page);
  const cards = await snapshot();
  const target = cards.find(card => card.x === cards[0].x && card.id !== cards[0].id);
  await page.evaluate(top => scrollTo(0, top - 5), target.top);
  const currentTop = async () => {
    const mounted = await snapshot();
    return mounted.find(card => card.id === target.id).top - await page.evaluate(() => scrollY);
  };
  const before = await currentTop();
  expect(Math.abs(before - 5)).toBeLessThan(1);
  const media = page.locator('[data-source-index="0"] .media');
  await media.evaluate(el => el.style.height = el.offsetHeight + 100 + 'px');
  expect(Math.abs(await currentTop() - before)).toBeLessThan(1);
  expect(await page.evaluate(() => scrollY)).toBeGreaterThan(target.top + 80);
  await media.evaluate(el => el.style.height = '');
  expect(Math.abs(await currentTop() - before)).toBeLessThan(1);
  await page.locator('[data-source-index] .media').last().evaluate(el => el.style.height = '480px');
  expect(Math.abs(await currentTop() - before)).toBeLessThan(1);
  await page.evaluate(() => scrollBy(0, 70));
  expect(Math.abs(await currentTop() - before + 70)).toBeLessThan(1);
});

test('two columns survive media growth, virtual recycling and scrolling back', async ({ page }) => {
  const snapshot = await openGrid(page);
  const initial = await snapshot();
  const columns = new Map(initial.map(card => [card.id, card.x]));
  // Preserve the loaded media size when X recreates the first card.
  await page.addStyleTag({ content: '#timeline [data-source-index="0"] .media { height: 540px; }' });
  const grown = await snapshot();
  expect(await page.evaluate(() => scrollY)).toBe(0);
  expect(grown[0].height).toBeGreaterThan(initial[0].height);
  let previous = grown;
  let recycled = false;
  for (const delta of [...Array(18).fill(235), ...Array(18).fill(-235)]) {
    await page.evaluate(dy => scrollBy(0, dy), delta);
    const cards = await snapshot();
    const retained = cards.filter(card => previous.some(old => old.id === card.id));
    if (retained.every(card => previous.find(old => old.id === card.id).height === card.height)) {
      for (const card of retained) {
        const old = previous.find(item => item.id === card.id);
        expect(Math.abs(card.top - old.top), 'vertical drift of ' + card.id).toBeLessThan(2);
      }
    }
    previous = cards;
    if (!cards.some(card => card.id === 0)) recycled = true;
    const bottoms = new Map();
    for (const { id, x, top, height } of cards) {
      if (columns.has(id)) expect(x, 'column of ' + id).toBe(columns.get(id));
      columns.set(id, x);
      if (bottoms.has(x)) expect(top).toBeGreaterThanOrEqual(bottoms.get(x) + 15);
      bottoms.set(x, top + height);
    }
  }
  expect(recycled).toBe(true);
  expect(columns.size).toBeGreaterThan(14);
  expect((await snapshot())[0].id).toBe(0);
});
