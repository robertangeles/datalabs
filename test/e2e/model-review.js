// Review My Model: the preview button lists planted faults worst first; a normal launch has no button.
const assert = require('assert');
const { launch, tmp } = require('../helpers');

module.exports = test => {
  test('review model: planted faults are listed worst first, for the model and a selection', async () => {
    process.env.ARCHOS_AI_PREVIEW = '1';
    const { app, page } = await launch(tmp()).finally(() => delete process.env.ARCHOS_AI_PREVIEW);
    await page.waitForFunction(() => !!CMDS.reviewModel);
    await page.evaluate(() => {
      const col = (id, n, pk) => ({ id, n, t: 'INTEGER', pk });
      M.e.push({ id: 'a', n: 'Orders', x: 40, y: 40, a: [col('a1', 'id', true)] }, { id: 'b', n: 'Orders', x: 300, y: 40, a: [col('b1', 'id', true)] },
        { id: 'c', n: 'Loose', x: 560, y: 40, a: [col('c1', 'note', false)] });
      commit(); draw(); document.querySelector('#bar [data-cmd=reviewModel]').click();
    });
    const rows = () => page.locator('#review-dlg li > p:first-child').allTextContents();
    let got = await rows();
    assert.ok(/^Error · Checked fact: Two entities map to table/.test(got[0]), JSON.stringify(got));
    assert.ok(got.some(x => /^Warning .*Loose has no primary key/.test(x)), JSON.stringify(got));
    assert.ok(/Why: .*\n?/.test(await page.locator('#review-dlg li').first().textContent()));
    await page.screenshot({ path: process.env.REVIEW_SHOT || require('path').join(tmp(), 'review.png') });
    await page.evaluate(() => { document.getElementById('review-dlg').close(); sel = 'c'; CMDS.reviewModel(); });
    got = await rows();
    assert.ok(got.length && got.every(x => x.includes('Loose')), JSON.stringify(got));
    await page.evaluate(() => {
      const col = (id, n, pk) => ({ id, n, t: 'INTEGER', pk });
      document.getElementById('review-dlg').close();
      M.e.push({ id: 'o', n: 'Order', x: 40, y: 300, a: [col('o1', 'id', true)] }, { id: 'oi', n: 'Order Item', x: 300, y: 300, a: [col('oi1', 'note', false)] },
        { id: 'n', n: 'Note', x: 560, y: 300, a: [col('n1', 'id', true)] });
      M.naming = { style: 'snake', requireTerms: true };
      commit(); draw(); sel = 'o'; multi.clear?.(); CMDS.reviewModel();
    });
    got = await rows();
    assert.ok(got.length === 3 && got.every(x => /Order\b/.test(x) && !x.includes('Order Item')), JSON.stringify(got));
    await page.evaluate(() => { document.getElementById('review-dlg').close(); sel = 'n'; CMDS.reviewModel(); });
    got = await rows();
    assert.ok(got.length && got.every(x => !x.includes('Order Item')), JSON.stringify(got));
    // the test changed the model, so closing asks to save; answer "discard"
    await app.evaluate(({ dialog }) => { dialog.showMessageBox = async () => ({ response: 1 }); });
    await app.close();
  });
};
