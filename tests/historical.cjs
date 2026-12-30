// Run: PLAYWRIGHT_MODULE=... node tests/historical.cjs
// Historical cross-section must restore the forecast/valuation saved on that date from GitHub history.
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
const b64 = data => Buffer.from(JSON.stringify(data)).toString('base64');
// 20 根日线止于 2026-08-01（Asia/Shanghai），原始收盘 1..20；复权收盘 = 原始 × 0.9（模拟区间内有过除息/送转）
const histTs = Array.from({ length: 20 }, (_, i) => Date.UTC(2026, 6, 13 + i, 2, 30) / 1000);
const yahooChart = { chart: { result: [{
    meta: { exchangeTimezoneName: 'Asia/Shanghai' },
    timestamp: histTs,
    indicators: {
        quote: [{ close: Array.from({ length: 20 }, (_, i) => i + 1) }],
        adjclose: [{ adjclose: Array.from({ length: 20 }, (_, i) => Math.round((i + 1) * 0.9 * 100) / 100) }],
    },
}] } };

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
            if (u.includes('qt.gtimg.cn')) {
                // 港股实时通道走 r_hk 前缀；A股/美股走普通前缀
                const f = new Array(50).fill(''); f[3] = '20'; f[30] = '2026/12/29 10:00:00'; f[32] = '1'; f[45] = '100';
                const row = JSON.stringify(f.join('~'));
                const js = [];
                if (u.includes('sz000001')) js.push(`window.v_sz000001=${row};`);
                if (u.includes('r_hk00700')) js.push(`window.v_r_hk00700=${row};`);
                if (u.includes('usTEST')) js.push(`window.v_usTEST=${row};`);
                return route.fulfill({ contentType: 'application/javascript', body: js.join('\n') });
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
            intervalChange: s.intervalChange, intervalStart: s.intervalStart,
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
        // 区间涨跌幅走复权价：所选日复权收盘 20×0.9=18 → 最新价 20，收益 +11.11%（不是按原始收盘 20 算出的 0%）
        assert.equal(a.intervalStart, 18);
        assert.ok(Math.abs(a.intervalChange - (20 / 18 - 1) * 100) < 1e-6);
        const hk = hist.find(s => s.code === '116.00700');
        assert.equal(hk.effP, 100);
        assert.equal(hk.effPSrc, 'auto');
        assert.equal(hk.effYear, '2027');
        // 2026-12-29：当天不在股票池的标的（如今天才新增的股票）不再空着，改用当前最新录入的业绩/估值；
        // 价格与趋势仍按当天，置信系数按所选日期算（预测日期晚于所选日期 → 0）
        const us = hist.find(s => s.code === '105.TEST');
        assert.equal(us.out, true);
        assert.equal(us.effP, 10);
        assert.equal(us.effPSrc, 'self');
        assert.equal(us.profit, 10);
        assert.equal(us.revenue, 20);
        assert.equal(us.lowPE, 10);
        assert.equal(us.highPE, 20);
        assert.notEqual(us.peDown, '-');
        assert.notEqual(us.peUp, '-');
        assert.notEqual(us.psUp, '-');
        assert.equal(us.conf, 0);
        assert.equal(us.score, 40);

        // Historical snapshot cells are read-only (no edit handlers) and banner explains the source.
        assert.equal(await page.locator('#result [data-fillcode]').count(), 0);
        assert.equal(await page.locator('#result [data-vcode]').count(), 0);
        assert.equal(await page.locator('#hist-banner').isVisible(), true);
        const banner = await page.locator('#hist-banner-fund').textContent();
        assert.match(banner, /保存版本/);
        assert.match(banner, /2 只/);
        // Out-of-pool row shows today's entered numbers (read-only), not a dash.
        const row = page.locator('#result tbody tr', { hasText: '105.TEST' });
        assert.equal((await row.locator('.fill-cell').first().textContent()).trim(), '10');
        assert.equal((await row.locator('.fill-cell').nth(1).textContent()).trim(), '20');
        assert.match(await row.locator('.fill-cell').first().getAttribute('title'), /不在股票池历史快照中，改用取自当前最新录入（data\.json）（非当天数据，只读）/);
        assert.equal(await row.locator('.fill-cell[data-fillcode]').count(), 0);

        // 区间涨跌幅列：显示复权口径的收益，悬停说明复权起点
        const rowA = page.locator('#result tbody tr', { hasText: '示例A' });
        const icA = await rowA.locator('td.interval-change').first();
        assert.equal((await icA.textContent()).trim(), '11.11%');
        assert.match(await icA.getAttribute('title'), /复权口径：2026-08-01 复权收盘 18\.00 → 最新 20\.00/);
        // 原始收盘价序列（旧缓存/接口缺 adjclose 时退回落）仍兼容
        assert.equal(await page.evaluate(() => getIntervalChangePct([20], 20)), 0);
        assert.equal(await page.evaluate(() => getIntervalChangePct({ closes: [20], adjAtSel: 18 }, 20).toFixed(4)), '11.1111');

        // Hover titles show the latest value alongside the historical snapshot value.
        assert.match(await rowA.locator('.fill-cell').first().getAttribute('title'), /最新 10（较当时 \+100\.0%）/);
        assert.match(await rowA.locator('td.val-plain').first().getAttribute('title'), /最新 10~20/);
        const rowHK = page.locator('#result tbody tr', { hasText: '示例港股' });
        assert.match(await rowHK.locator('.fill-cell').first().getAttribute('title'), /最新 999（2027E 券商一致预期）/);
        assert.equal((await row.locator('td.val-plain').first().textContent()).trim(), '10~20');
        assert.match(await row.locator('td.val-plain').first().getAttribute('title'), /PE 10~20　所选日期当天该股不在股票池历史快照中，改用当前最新录入的估值区间（非当天数据，只读）/);
        assert.equal((await row.locator('td.val-plain').nth(1).textContent()).trim(), '2~3');

        // Up/down space hover: historical value vs latest-caliber value for the same direction.
        const spaceTitles = await rowA.locator('td.space-hist').evaluateAll(els => els.map(e => e.getAttribute('title')));
        assert.deepEqual(spaceTitles, [
            'PE 下行空间\n历史 2026-08-01：-60.00%\n最新：0.00%',
            'PE 上行空间\n历史 2026-08-01：+50.00%\n最新：+100.00%',
            'PS 下行空间\n历史 2026-08-01：-90.00%\n最新：-60.00%',
            'PS 上行空间\n历史 2026-08-01：-70.00%\n最新：-40.00%',
        ]);
        const usTitles = await row.locator('td.space-hist').evaluateAll(els => els.map(e => e.getAttribute('title')));
        for (const t of usTitles) assert.match(t, /^\w+ [下上]行空间\n历史 2026-08-01（当天不在股票池，业绩\/估值用当前最新录入）：[-+]?\d+\.\d\d%\n最新：[-+]?\d+\.\d\d%$/);
        // 当天不在池的标的：偏离列用当前一致预期对照（此处当前 consensus 只有 116.00700，故显示无数据）
        assert.equal(await row.locator('.dev-cell .dev-tag.lv-na').count(), 1);
        // banner 说明回退口径
        assert.match(banner, /当时不在股票池的标的改用当前最新录入的业绩与估值/);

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
