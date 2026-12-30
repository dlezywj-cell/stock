// Run: PLAYWRIGHT_MODULE=... node tests/hk-quotes.cjs
// HK quotes must be realtime:
//   1) primary: qt.gtimg.cn with r_ prefix (r_hkXXXXX) — plain hkXXXXX is delayed ~15 minutes;
//   2) fallback 1: proxy.finance.qq.com ifzqgtimg minute snapshot (per-symbol JSONP);
//   3) fallback 2: plain qt.gtimg.cn hkXXXXX (delayed, better than empty).
// web.ifzq.gtimg.cn is blocked by Tencent WAF (501) and must not be requested.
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
    f[30] = time || '2026/12/30 09:35:00'; f[31] = '0'; f[32] = String(pct); f[45] = String(capYi);
    return f.join('~');
}

(async () => {
    const browser = await chromium.launch({ headless: true, channel: 'chrome' });
    try {
        // rHk: r_hk00700 answers?  proxyHk: proxy.finance answers?  plainHk: plain hk00700 answers?
        const state = { rHk: true, proxyHk: true, plainHk: true };
        const seen = { rHk: 0, plainHk: 0, proxy: 0, ifzq: 0, emHk: 0 };
        const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));
        await context.route('**/*', async route => {
            const u = route.request().url();
            if (u === 'http://hkquotes.test/') return route.fulfill({ contentType: 'text/html', body: html });
            if (new URL(u).pathname === '/score.js') return route.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(path.join(__dirname, '../score.js'), 'utf8') });
            if (u.includes('web.ifzq.gtimg.cn')) {
                seen.ifzq++;
                return route.fulfill({ status: 501, contentType: 'text/html', body: 'WAF' });
            }
            if (u.includes('proxy.finance.qq.com')) {
                seen.proxy++;
                const params = new URL(u).searchParams;
                const varName = params.get('_var');
                const symbol = params.get('code');
                let data = {};
                if (symbol === 'hk00700' && state.proxyHk) {
                    const qt = txFields(355, 0.66, 32000.5, '2026/12/30 09:36:10').split('~');
                    data = { hk00700: { qt: { hk00700: qt } } };
                }
                const body = `window[${JSON.stringify(varName)}]=${JSON.stringify({ code: 0, msg: '', data })};`;
                return route.fulfill({ contentType: 'application/javascript', body });
            }
            if (u.includes('qt.gtimg.cn')) {
                const js = [];
                const isPlainHk = /[/?&]q=(?:[^&]*,)?hk00700(?:,|&|$)/.test(u);
                const isRHk = u.includes('r_hk00700');
                if (u.includes('sz000001')) js.push(`window.v_sz000001=${JSON.stringify(txFields(111, 1.00, 1000, '2026/12/30 09:35:00'))};`);
                if (u.includes('usTEST')) js.push(`window.v_usTEST=${JSON.stringify(txFields(333, 3.00, 3330, '2026/12/30 09:35:00'))};`);
                if (isRHk) {
                    seen.rHk++;
                    if (state.rHk) js.push(`window.v_r_hk00700=${JSON.stringify(txFields(352, 0.06, 31998.7646, '2026/12/30 09:36:05'))};`);
                } else if (isPlainHk) {
                    seen.plainHk++;
                    if (state.plainHk) js.push(`window.v_hk00700=${JSON.stringify(txFields(999, 9.99, 9990, '2026/12/30 09:20:00'))};`);
                }
                return route.fulfill({ contentType: 'application/javascript', body: js.join('\n') });
            }
            if (u.includes('push2.eastmoney.com') && u.includes('116.')) { seen.emHk++; return route.fulfill({ json: {} }); }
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
        // 页面初始化可能已经自动刷过一轮，这里清零计数，只统计下面手动触发的三轮
        seen.rHk = 0; seen.plainHk = 0; seen.proxy = 0; seen.ifzq = 0; seen.emHk = 0;
        await page.evaluate(() => refreshMarketQuotes());
        const get = (key) => page.evaluate(k => cachedMarketData[k] ? {
            f2: cachedMarketData[k].f2, f3: cachedMarketData[k].f3, f20: cachedMarketData[k].f20,
            quoteTime: cachedMarketData[k].quoteTime, source: cachedMarketData[k].source
        } : null, key);

        // 1) Primary: r_hk realtime quote wins for HK; plain hk feed is never requested while r_hk answers.
        let hk = await get('116.00700');
        assert.equal(hk.source, '腾讯');
        assert.equal(hk.f2, 352);
        assert.equal(hk.f3, 0.06);
        assert.equal(hk.f20, 31998.7646 * 1e8);
        assert.equal(hk.quoteTime, '2026/12/30 09:36:05');
        assert.equal(seen.rHk, 1);
        assert.equal(seen.plainHk, 0);
        assert.equal(seen.proxy, 0);
        assert.equal(seen.ifzq, 0);
        assert.equal(seen.emHk, 0);
        const a = await get('0.000001');
        assert.equal(a.source, '腾讯');
        assert.equal(a.f2, 111);
        assert.equal(a.f20, 1000 * 1e8);
        const us = await get('105.TEST');
        assert.equal(us.source, '腾讯');
        assert.equal(us.f2, 333);

        // 2) r_hk returns nothing → proxy.finance per-symbol realtime snapshot fills HK; still not plain hk.
        state.rHk = false;
        await page.evaluate(() => { delete cachedMarketData['116.00700']; delete cachedMarketData['00700']; return refreshMarketQuotes(); });
        hk = await get('116.00700');
        assert.equal(hk.source, '腾讯实时');
        assert.equal(hk.f2, 355);
        assert.equal(hk.f3, 0.66);
        assert.equal(hk.f20, 32000.5 * 1e8);
        assert.equal(hk.quoteTime, '2026/12/30 09:36:10');
        assert.equal(seen.plainHk, 0);
        assert.equal(seen.proxy, 1);

        // 3) Both realtime paths fail → plain qt.gtimg.cn hk feed as last resort (delayed, better than empty).
        state.proxyHk = false;
        await page.evaluate(() => { delete cachedMarketData['116.00700']; delete cachedMarketData['00700']; return refreshMarketQuotes(); });
        hk = await get('116.00700');
        assert.equal(hk.source, '腾讯');
        assert.equal(hk.f2, 999);
        assert.equal(seen.plainHk, 1);
        assert.equal(seen.ifzq, 0);
        assert.equal(seen.emHk, 0);

        assert.deepEqual(errors, []);
        console.log('PASS: HK quotes use qt.gtimg.cn r_hk realtime feed first, then proxy.finance snapshot, then plain (delayed) hk feed; never web.ifzq / eastmoney for HK.');
    } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
