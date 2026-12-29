// Run: PLAYWRIGHT_MODULE=... node tests/hk-quotes.cjs
// HK quotes must use Tencent's realtime ifzq snapshot (web.ifzq.gtimg.cn, _var JSONP):
// the plain qt.gtimg.cn HK feed is delayed ~15 minutes.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
const fixture = [
    { code: '0.000001', name: '示例A', tags: '科技', profit: 10, lowPE: 10, highPE: 20, revenue: 20, lowPS: 2, highPS: 3, logs: [] },
    { code: '116.00700', name: '腾讯控股', tags: '互联网', profit: 10, lowPE: 10, highPE: 20, revenue: 20, lowPS: 2, highPS: 3, logs: [] },
    { code: '105.TEST', name: '示例美股', tags: '科技', profit: 10, lowPE: 10, highPE: 20, revenue: 20, lowPS: 2, highPS: 3, logs: [] },
];
function txFields(price, pct, capYi, time) {
    const f = new Array(50).fill('');
    f[0] = '100'; f[1] = 'x'; f[2] = 'x'; f[3] = String(price); f[4] = '100';
    f[30] = time || '2026/12/29 09:15:00'; f[31] = '0'; f[32] = String(pct); f[45] = String(capYi);
    return f.join('~');
}

(async () => {
    const browser = await chromium.launch({ headless: true, channel: 'chrome' });
    try {
        let ifzqHk = true, tencentHkSeen = false;
        const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));
        await context.route('**/*', async route => {
            const u = route.request().url();
            if (u === 'http://hkquotes.test/') return route.fulfill({ contentType: 'text/html', body: html });
            if (new URL(u).pathname === '/score.js') return route.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(path.join(__dirname, '../score.js'), 'utf8') });
            if (u.includes('web.ifzq.gtimg.cn')) {
                const params = new URL(u).searchParams;
                const varName = params.get('_var');
                const symbol = params.get('code');
                let body = '/* empty */';
                if (symbol === 'hk00700') {
                    if (ifzqHk) {
                        const qt = txFields(352, 0.06, 31998.7646, '2026/12/29 09:39:05').split('~');
                        const data = { code: 0, msg: '', data: { hk00700: { qt: { hk00700: qt } } } };
                        body = `window[${JSON.stringify(varName)}]=${JSON.stringify(data)};`;
                    } else {
                        body = `window[${JSON.stringify(varName)}]={"code":0,"msg":"","data":{}};`;
                    }
                }
                return route.fulfill({ contentType: 'application/javascript', body });
            }
            if (u.includes('qt.gtimg.cn')) {
                const js = [];
                if (u.includes('sz000001')) js.push(`window.v_sz000001=${JSON.stringify(txFields(111, 1.00, 1000))};`);
                if (u.includes('usTEST')) js.push(`window.v_usTEST=${JSON.stringify(txFields(333, 3.00, 3330))};`);
                if (u.includes('hk00700')) { tencentHkSeen = true; js.push(`window.v_hk00700=${JSON.stringify(txFields(999, 9.99, 9990))};`); }
                return route.fulfill({ contentType: 'application/javascript', body: js.join('\n') });
            }
            return route.fulfill({ json: {} });
        });
        await context.addInitScript(stocks => {
            if (!localStorage.getItem('hkquotes_test_init')) {
                localStorage.setItem('stock_sys_data', JSON.stringify(stocks));
                localStorage.setItem('hkquotes_test_init', '1');
            }
        }, fixture);
        await page.goto('http://hkquotes.test/');
        await page.waitForSelector('.row-checkbox');
        await page.evaluate(() => { refreshPreMarket = () => {}; ensureShareCounts = () => {}; });
        await page.waitForFunction(() => !quoteRefreshPromise);
        await page.evaluate(() => refreshMarketQuotes());
        const get = (key) => page.evaluate(k => cachedMarketData[k] ? {
            f2: cachedMarketData[k].f2, f3: cachedMarketData[k].f3, f20: cachedMarketData[k].f20,
            quoteTime: cachedMarketData[k].quoteTime, source: cachedMarketData[k].source
        } : null, key);

        // ifzq realtime value wins for HK; plain qt.gtimg.cn is never asked for HK while ifzq answers.
        let hk = await get('116.00700');
        assert.equal(hk.source, '腾讯实时');
        assert.equal(hk.f2, 352);
        assert.equal(hk.f3, 0.06);
        assert.equal(hk.f20, 31998.7646 * 1e8);
        assert.equal(hk.quoteTime, '2026/12/29 09:39:05');
        assert.equal(tencentHkSeen, false);
        const a = await get('0.000001');
        assert.equal(a.source, '腾讯');
        assert.equal(a.f2, 111);
        assert.equal(a.f20, 1000 * 1e8);
        const us = await get('105.TEST');
        assert.equal(us.source, '腾讯');
        assert.equal(us.f2, 333);

        // ifzq returns nothing for HK → fall back to qt.gtimg.cn, still not empty.
        ifzqHk = false;
        await page.evaluate(() => { delete cachedMarketData['116.00700']; delete cachedMarketData['00700']; return refreshMarketQuotes(); });
        hk = await get('116.00700');
        assert.equal(tencentHkSeen, true);
        assert.equal(hk.source, '腾讯');
        assert.equal(hk.f2, 999);

        assert.deepEqual(errors, []);
        console.log('PASS: HK quotes use Tencent ifzq realtime snapshot instead of delayed qt feed; fallback to qt feed when ifzq returns nothing.');
    } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
