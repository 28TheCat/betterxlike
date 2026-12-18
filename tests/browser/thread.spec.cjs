const {test, expect} = require('@playwright/test');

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
