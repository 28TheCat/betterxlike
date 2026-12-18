const {test, expect} = require('@playwright/test');

test('cached timeline joins matching native avatar lines without reply data', async ({page}) => {
  await page.goto('/i/history?width=1320&virtual=1');
  const cells = page.locator('#timeline [data-bxl-cell="tweet"]');
  await cells.nth(4).waitFor({state:'attached'});
  await cells.evaluateAll(items => {
    items.slice(0, 4).forEach((cell, index) => {
      const avatar = cell.querySelector('.avatar');
      avatar.dataset.testid = 'UserAvatar-Container-sample';
      const card = cell.querySelector('[data-bxl-card]');
      card.style.position = 'relative';
      const face = avatar.getBoundingClientRect(), box = card.getBoundingClientRect();
      const line = document.createElement('div');
      const x = face.left - box.left + face.width / 2 - 2;
      const y = index % 2 ? `top:0;height:${face.top - box.top - 4}px`
        : `bottom:0;top:${face.bottom - box.top + 3}px`;
      line.style.cssText = `position:absolute;width:2px;background:#cfd9de;left:${x + (index === 3 ? 12 : 0)}px;${y}`;
      card.append(line);
    });
  });
  await expect(page.locator('[data-bxl-thread]')).toHaveCount(2);
  await expect(cells.nth(0)).toHaveAttribute('data-bxl-thread','first');
  await expect(cells.nth(1)).toHaveAttribute('data-bxl-thread','last');
  await expect.poll(() => cells.evaluateAll(items => {
    const [a,b] = items.slice(0,2).map(c => c.querySelector('[data-bxl-card]'));
    const upper = a.getBoundingClientRect(), lower = b.getBoundingClientRect();
    return upper.left === lower.left && Math.abs(upper.bottom - lower.top) < 1 &&
      getComputedStyle(a).borderBottomWidth === '0px' && getComputedStyle(b).borderTopWidth === '0px';
  })).toBe(true);
});

for (const virtual of [0, 1]) {
  test(`adjacent replies share one card and grow together (virtual=${virtual})`, async ({page}) => {
    await page.addInitScript({path:'tweet-source-main.js'});
    await page.route('**/i/api/graphql/mock/Bookmarks', route => route.fulfill({
      json: {data: {items: [['3','2'], ['4','3'], ['6','1']].map(([rest_id,parent]) =>
        ({rest_id, legacy:{in_reply_to_status_id_str:parent}}))}}
    }));
    await page.goto('/i/history?width=1320' + (virtual ? '&virtual=1' : ''));
    const cards = page.locator('#timeline [data-bxl-card]');
    await cards.nth(6).waitFor({state:'attached'});
    await page.evaluate(() => fetch('/i/api/graphql/mock/Bookmarks').then(response => response.json()));
    await expect(page.locator('[data-bxl-thread]')).toHaveCount(3);
    const geometry = () => cards.evaluateAll(nodes => {
      const [first, parent, reply, child, next, unrelated, below] = nodes.map(n => n.getBoundingClientRect());
      return !!below && parent.left === reply.left && reply.left === child.left &&
        Math.abs(parent.bottom - reply.top) < 1 && Math.abs(reply.bottom - child.top) < 1 &&
        next.left > parent.left && unrelated.left > next.left &&
        (below.left !== parent.left || below.top >= child.bottom + 15) &&
        below.top >= Math.min(first.bottom, next.bottom, unrelated.bottom) + 15;
    });
    await expect.poll(geometry).toBe(true);
    const top = (await cards.nth(2).boundingBox()).y;
    await cards.nth(1).locator('.media').evaluate(el => el.style.height = '620px');
    await expect.poll(async () => (await cards.nth(2).boundingBox()).y).toBeGreaterThan(top + 50);
    await expect.poll(geometry).toBe(true);
  });
}
