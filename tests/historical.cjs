// Run: PLAYWRIGHT_MODULE=... node tests/historical.cjs
// Historical cross-section must restore the forecast/valuation saved on that date from GitHub history.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
const b64 = data => Buffer.from(JSON.stringify(data)).toString('base64');
const yahooChart = { chart: { result: [{ indicators: { quote: [{ close: Array.from({ length: 20 }, (_, i) => i + 1) }] } }] } };

const todayStocks = [
    { code: '0.000001', name: '示例A', tags: '科技', profit: 10, lowPE: 10, highPE: 20, revenue: 20, lowPS: 2, highPS: 3, logs: [{ date: '2026/12/20 10:00:00', content: '净利：10' }] },
    { code: '116.00700', name: '示例港股', tags: '科技', profit: 10, lowPE: 10, highPE: 20, revenue: 20, lowPS: 2, highPS: 3, fill: '2027', logs: [{ date: '2026/12/20 10:00:00', content: '净利：10' }] },
    { code: '105.TEST', name: '示例美股', tags: '科技', profit: 10, lowPE: 10, highPE: 20, revenue: 20, lowPS: 2, highPS: 3, logs: [{ date: '2026/12/20 10:00:00', content: '净利：10' }] },
];
// On 2026-08-01 the saved pool had only two names, with different forecasts and multiples.
const histStocks = [
    { code: '0.000001', name: '示例A', tags: '科技', profit: 5, lowPE: 8, highPE: 30, revenue: 10, lowPS: 1, highPS: 3, logs: [{ date: '2026/07/15 10:00:00', content: '净利：5' }] },
    { code: '116.00700', name: '示例港股', tags: '科技', profit: 5, lowPE: 8, highPE: 30, revenue: 10, lowPS: 1, highPS: 3, fill: '2027', logs: [{ date: '2026/07/15 10:00:00', content: '净利：5' }] },
];
const histConsensus = { updatedAt: '2026-07-27', window: { days: 180 }, items: { '116.00700': { y: '2027', n: 3, cands: [{ y: '2027', p: 100, r: 200 }] } } };
const currentConsensus = { updatedAt: '2026-12-21', window: { days: 180 }, items: { '116.00700': { y: '2027', n: 3, cands: [{ y: '2027', p: 999, r: 999 }] } } };

(async () => {
    const browser = await chromium.launch({ headless: true, channel: 'chrome' });
    try {
        let commitReads = 0;
        const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
        const errors = [];
        const page = await context.newPage();
        page.on('pageerror', e => errors.push(e.message));
        page.on('dialog', dialog => dialog.accept());
        await context.route('**/*', async route => {
            const u = route.request().url();
            if (u === 'http://history.test/') return route.fulfill({ contentType: 'text/html', body: html });
            if (new URL(u).pathname === '/score.js') return route.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(path.join(__dirname, '../score.js'), 'utf8') });
            if (u.includes('api.github.com')) {
                if (u.includes('/commits?')) {
                    commitReads++;
                    if (u.includes('path=consensus.json')) return route.fulfill({ json: [{ sha: 'cons1', commit: { committer: { date: '2026-07-27T01:00:00Z' }, message: 'cons' } }] });
                    if (u.includes('path=data.json')) return route.fulfill({ json: [{ sha: 'hist1', commit: { committer: { date: '2026-08-01T10:00:00Z' }, message: 'hist' } }] });
                    return route.fulfill({ json: [] });
                }
                if (u.includes('/contents/data.json?ref=hist1')) return route.fulfill({ json: { sha: 'hist1', content: b64(histStocks) } });
                if (u.includes('/contents/consensus.json?ref=cons1')) return route.fulfill({ json: { sha: 'cons1', content: b64(histConsensus) } });
                if (u.includes('/contents/data.json')) return route.fulfill({ json: { sha: 'main', content: b64(todayStocks) } });
                if (u.includes('/contents/consensus.json')) return route.fulfill({ json: { sha: 'main', content: b64(currentConsensus) } });
                if (u.includes('/contents/')) return route.fulfill({ json: { sha: 'main', content: b64({ items: {} }) } });
                return route.fulfill({ json: {} });
            }
            if (u.includes('web.ifzq.gtimg.cn')) {
                const params = new URL(u).searchParams, varName = params.get('_var'), symbol = params.get('code');
                const f = new Array(50).fill(''); f[3] = '20'; f[30] = '2026/12/29 10:00:00'; f[32] = '1'; f[45] = '10';
                const data = { code: 0, data: { [symbol]: { qt: { [symbol]: f } } } };
                return route.fulfill({ contentType: 'application/javascript', body: `window[${JSON.stringify(varName)}]=${JSON.stringify(data)};` });
            }
            if (u.includes('ulist.np')) {
                const quotes = ['000001', '00700', 'TEST'].map(f12 => ({ f12, f2: 20, f20: 1e10, f3: 1 }));
                const data = { data: { diff: quotes } };
                const cb = new URL(u).searchParams.get('cb');
                return cb ? route.fulfill({ contentType: 'application/javascript', body: `${cb}(${JSON.stringify(data)})` }) : route.fulfill({ json: data });
            }
            if (u.includes('stock-proxy.dlezywj.workers.dev')) {
                const target = decodeURIComponent(u.split('?')[1] || '');
                if (target.includes('finance.yahoo.com')) return route.fulfill({ json: yahooChart });
                return route.fulfill({ json: {} });
            }
            return route.fulfill({ json: {} });
        });
        await context.addInitScript(({ stocks, cons }) => {
            if (!localStorage.getItem('test_initialized')) {
                localStorage.setItem('stock_sys_data', JSON.stringify(stocks));
                localStorage.setItem('stock_sys_token', 'mock-token');
                localStorage.setItem('test_initialized', 'true');
            }
        }, { stocks: todayStocks, cons: currentConsensus });
        await page.goto('http://history.test/');
        await page.waitForSelector('.row-checkbox');
        await page.waitForFunction(() => stocks.length === 3 && currentVisibleStocks.length === 3);
        await page.waitForFunction(() => consensusData && consensusData['116.00700']);

        // Snapshot loader resolves the last save on/ before the selected day (Beijing time).
        const snap = await page.evaluate(() => loadHistoricalSnapshot('2026-08-01'));
        assert.equal(snap.ok, true);
        assert.equal(Object.keys(snap.byCode).length, 2);
        assert.equal(snap.byCode['0.000001'].profit, 5);
        assert.equal(snap.byCode['0.000001'].forecastUpdatedAt, '2026/07/15 10:00:00');
        assert.equal(snap.consensus['116.00700'].cands[0].p, 100);

        await page.evaluate(() => { document.getElementById('histDate').value = '2026-08-01'; });
        await page.evaluate(() => applyHistoricalDate());

        const hist = await page.evaluate(() => currentVisibleStocks.map(s => ({
            code: s.code, profit: s.profit, revenue: s.revenue, lowPE: s.lowPE, highPE: s.highPE,
            effP: s.eff.p, effPSrc: s.eff.pSrc, effYear: s.eff.year,
            peDown: s.peRes.down, peUp: s.peRes.up, psUp: s.psRes.up,
            score: s.score.total, updatedAt: s.score.updatedAt, conf: s.score.confidence,
            out: s.histOutOfPool, hasSnap: !!s.histSnap,
        })));
        assert.equal(hist.length, 3);
        const a = hist.find(s => s.code === '0.000001');
        assert.equal(a.profit, 5);
        assert.equal(a.lowPE, 8);
        assert.equal(a.highPE, 30);
        assert.equal(a.effP, 5);
        assert.equal(a.peDown, '-60.00');
        assert.equal(a.peUp, '50.00');
        assert.equal(a.updatedAt, '2026/07/15 10:00:00');
        // Confidence is computed as of the cross-section date: 2026-07-15 forecast seen on 2026-08-01 => 1
        assert.equal(a.conf, 1);
        // valuation: PE total 38.33, PS 0 => avg 19.17; confidence 1 => 0.6*19.17 + 0.4*100 = 51.5
        assert.equal(a.score, 51.5);
        assert.equal(a.out, false);
        const hk = hist.find(s => s.code === '116.00700');
        assert.equal(hk.effP, 100);
        assert.equal(hk.effPSrc, 'auto');
        assert.equal(hk.effYear, '2027');
        const us = hist.find(s => s.code === '105.TEST');
        assert.equal(us.out, true);
        assert.equal(us.effP, null);
        assert.equal(us.score, null);

        // Historical snapshot cells are read-only (no edit handlers) and banner explains the source.
        assert.equal(await page.locator('#result [data-fillcode]').count(), 0);
        assert.equal(await page.locator('#result [data-vcode]').count(), 0);
        assert.equal(await page.locator('#hist-banner').isVisible(), true);
        const banner = await page.locator('#hist-banner-fund').textContent();
        assert.match(banner, /保存版本/);
        assert.match(banner, /2 只/);
        // Out-of-pool row displays dash for forecast.
        const row = page.locator('#result tbody tr', { hasText: '105.TEST' });
        assert.match(await row.locator('.fill-cell').first().textContent(), /—/);

        // Hover titles show the latest value alongside the historical snapshot value.
        const rowA = page.locator('#result tbody tr', { hasText: '示例A' });
        assert.match(await rowA.locator('.fill-cell').first().getAttribute('title'), /最新 10（较当时 \+100\.0%）/);
        assert.match(await rowA.locator('td.val-plain').first().getAttribute('title'), /最新 10~20/);
        const rowHK = page.locator('#result tbody tr', { hasText: '示例港股' });
        assert.match(await rowHK.locator('.fill-cell').first().getAttribute('title'), /最新 999（2027E 券商一致预期）/);
        assert.match(await row.locator('.fill-cell').first().getAttribute('title'), /最新 10/);
        assert.match(await row.locator('td.val-plain').first().getAttribute('title'), /最新 10~20/);

        // Up/down space hover: historical value vs latest-caliber value for the same direction.
        const spaceTitles = await rowA.locator('td.space-hist').evaluateAll(els => els.map(e => e.getAttribute('title')));
        assert.deepEqual(spaceTitles, [
            'PE 下行空间\n历史 2026-08-01：-60.00%\n最新：0.00%',
            'PE 上行空间\n历史 2026-08-01：+50.00%\n最新：+100.00%',
            'PS 下行空间\n历史 2026-08-01：-90.00%\n最新：-60.00%',
            'PS 上行空间\n历史 2026-08-01：-70.00%\n最新：-40.00%',
        ]);
        assert.match(await row.locator('td.space-hist').first().getAttribute('title'), /当天不在股票池，无历史值\n最新：/);

        // Cached snapshot: a second call does not hit GitHub again.
        const readsBefore = commitReads;
        await page.evaluate(() => loadHistoricalSnapshot('2026-08-01'));
        assert.equal(commitReads, readsBefore);

        // Reset restores the latest forecasts and valuations.
        await page.evaluate(() => resetHistoricalDate());
        const latest = await page.evaluate(() => currentVisibleStocks.map(s => ({ code: s.code, profit: s.profit, lowPE: s.lowPE, out: s.histOutOfPool, score: s.score.total })));
        assert.equal(latest.find(s => s.code === '0.000001').profit, 10);
        assert.equal(latest.find(s => s.code === '0.000001').lowPE, 10);
        assert.equal(latest.find(s => s.code === '105.TEST').out, false);
        assert.equal(latest.every(s => s.score !== null), true);
        assert.equal(await page.locator('#hist-banner').isVisible(), false);
        assert.equal(await page.locator('td.space-hist').count(), 0);

        assert.deepEqual(errors, []);
        console.log('PASS: historical cross-section restores dated forecast/valuation snapshot (data.json + consensus), confidence uses cross-section date, out-of-pool handling, reset.');
    } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
