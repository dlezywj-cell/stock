// Run: PLAYWRIGHT_MODULE=... node tests/val-source.cjs
// 估值区间「自填 / 自动」双轨：PE、PS 各自独立切换（2026-12-29）
//   - 生效值在 lowPE/highPE/lowPS/highPS；自填备份在 self*，自动值在 auto*，来源在 valSrcPE/valSrcPS
//   - 自动格右上角带圆点（data-vsrc="auto"），自填格素面但可点；点开 #val-menu 选 自填 / 自动
//   - 港美股没有 auto* → 菜单里「自动」置灰（暂无自动估值），不能切过去
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const html = fs.readFileSync(path.join(__dirname, '../index.html'), 'utf8');
const fixture = [
    { code: '0.000001', name: '自动甲', tags: '科技', profit: 10, revenue: 20,
      lowPE: 15, highPE: 20, lowPS: 2.5, highPS: 3.5,
      selfLowPE: 8, selfHighPE: 12, selfLowPS: 1.5, selfHighPS: 2,
      autoLowPE: 15, autoHighPE: 20, autoLowPS: 2.5, autoHighPS: 3.5, autoValAt: '2026-12-29',
      valSrcPE: 'auto', valSrcPS: 'auto', logs: [] },
    { code: '0.000002', name: '自填乙', tags: '科技', profit: 10, revenue: 20,
      lowPE: 10, highPE: 12, lowPS: 2.5, highPS: 3.5,
      selfLowPE: 10, selfHighPE: 12, selfLowPS: 1.5, selfHighPS: 2,
      autoLowPE: 15, autoHighPE: 20, autoLowPS: 2.5, autoHighPS: 3.5, autoValAt: '2026-12-29',
      valSrcPE: 'self', valSrcPS: 'auto', logs: [] },
    { code: '116.00700', name: '港股丙', tags: '互联网', profit: 10, revenue: 20,
      lowPE: 10, highPE: 20, lowPS: 2, highPS: 3,
      selfLowPE: 10, selfHighPE: 20, selfLowPS: 2, selfHighPS: 3,
      valSrcPE: 'self', valSrcPS: 'self', logs: [] },
    { code: '0.000004', name: '旧数据丁', tags: '科技', profit: 10, revenue: 20,
      lowPE: 9, highPE: 11, lowPS: 1.1, highPS: 1.5, logs: [] },
];

(async () => {
    const browser = await chromium.launch({ headless: true, channel: 'chrome' });
    try {
        const context = await browser.newContext({ viewport: { width: 1500, height: 900 } });
        const page = await context.newPage();
        const errors = [];
        page.on('pageerror', e => errors.push(e.message));
        await context.route('**/*', async route => {
            const u = route.request().url();
            if (u === 'http://valsrc.test/') return route.fulfill({ contentType: 'text/html', body: html });
            if (new URL(u).pathname === '/score.js') return route.fulfill({ contentType: 'text/javascript', body: fs.readFileSync(path.join(__dirname, '../score.js'), 'utf8') });
            if (u.includes('qt.gtimg.cn') || u.includes('gtimg.cn')) return route.fulfill({ contentType: 'application/javascript', body: '' });
            return route.fulfill({ json: {} });
        });
        await context.addInitScript(stocks => {
            if (!localStorage.getItem('valsrc_test_init')) {
                localStorage.setItem('stock_sys_data', JSON.stringify(stocks));
                localStorage.setItem('valsrc_test_init', '1');
            }
        }, fixture);
        await page.goto('http://valsrc.test/');
        await page.waitForSelector('.row-checkbox');
        await page.evaluate(() => { refreshPreMarket = () => {}; ensureShareCounts = () => {}; refreshMarketQuotes = async () => {}; });

        const cell = (code, kind) => `td.val-cell[data-vcode="${code}"][data-vkind="${kind}"]`;
        const info = (code, kind) => page.evaluate(([c, k]) => {
            const el = document.querySelector(`td.val-cell[data-vcode="${c}"][data-vkind="${k}"]`);
            if (!el) return null;
            return { text: el.textContent.trim(), src: el.getAttribute('data-vsrc'), dot: !!el.querySelector('.vdot') };
        }, [code, kind]);
        const stock = code => page.evaluate(c => {
            const s = stocks.find(x => x.code === c);
            return s ? JSON.parse(JSON.stringify(s)) : null;
        }, code);

        // --- 初始渲染：来源不同 → 外观不同 ---
        let a = await info('0.000001', 'pe');
        assert.deepEqual(a, { text: '15~20', src: 'auto', dot: true });
        assert.deepEqual(await info('0.000001', 'ps'), { text: '2.5~3.5', src: 'auto', dot: true });
        // 自填 PE、自动 PS 各自独立
        assert.deepEqual(await info('0.000002', 'pe'), { text: '10~12', src: null, dot: false });
        assert.deepEqual(await info('0.000002', 'ps'), { text: '2.5~3.5', src: 'auto', dot: true });
        // 港股无自动值
        assert.deepEqual(await info('116.00700', 'pe'), { text: '10~20', src: null, dot: false });
        // 旧数据（无 valSrc/auto/self 字段）：自填，生效值仍为原值
        assert.deepEqual(await info('0.000004', 'pe'), { text: '9~11', src: null, dot: false });

        // --- 点自填格（0.000002 PE）：菜单打开，含 自填(当前) / 自动(可点) ---
        await page.click(cell('0.000002', 'pe'));
        await page.waitForSelector('#val-menu.on');
        let menu = await page.evaluate(() => ({
            html: document.getElementById('val-menu').innerText,
            onclicks: [...document.querySelectorAll('#val-menu .ym-item')].map(e => e.getAttribute('onclick') || '').filter(Boolean),
            cur: [...document.querySelectorAll('#val-menu .ym-item.cur .ym-y')].map(e => e.textContent),
            off: document.querySelectorAll('#val-menu .ym-item.ym-off').length,
        }));
        assert.match(menu.html, /自填乙/);
        assert.match(menu.html, /PE 估值区间/);
        assert.match(menu.html, /10~12/);
        assert.match(menu.html, /15~20/);
        assert.deepEqual(menu.cur, ['自填']);
        assert.equal(menu.off, 0);
        assert.deepEqual(menu.onclicks, ["setStockValSrc('0.000002','pe','self')", "setStockValSrc('0.000002','pe','auto')"]);

        // 再点同一格 → 收起
        await page.click(cell('0.000002', 'pe'));
        assert.equal(await page.evaluate(() => document.getElementById('val-menu').classList.contains('on')), false);

        // --- 切到自动：生效值变 auto 值，self 保留，PS 不受影响 ---
        await page.click(cell('0.000002', 'pe'));
        await page.waitForSelector('#val-menu.on');
        await page.click('#val-menu .ym-item[onclick*="\'auto\'"]');
        await page.waitForFunction(() => !document.getElementById('val-menu').classList.contains('on'));
        let s = await stock('0.000002');
        assert.equal(s.valSrcPE, 'auto');
        assert.equal(s.lowPE, 15); assert.equal(s.highPE, 20);
        assert.equal(s.selfLowPE, 10); assert.equal(s.selfHighPE, 12);
        assert.equal(s.valSrcPS, 'auto'); assert.equal(s.lowPS, 2.5);
        a = await info('0.000002', 'pe');
        assert.deepEqual(a, { text: '15~20', src: 'auto', dot: true });
        // 自动格的菜单带诊断区（无某条理由时也给默认说明），当前为 自动
        await page.click(cell('0.000002', 'pe'));
        await page.waitForSelector('#val-menu.on');
        menu = await page.evaluate(() => ({
            cur: [...document.querySelectorAll('#val-menu .ym-item.cur .ym-y')].map(e => e.textContent),
            diag: !!document.querySelector('#val-menu .vm-diag'),
        }));
        assert.deepEqual(menu.cur, ['自动']);
        assert.equal(menu.diag, true);

        // --- 切回自填：生效值回到 self，自动值仍保留 ---
        await page.click('#val-menu .ym-item[onclick*="\'self\'"]');
        await page.waitForFunction(() => !document.getElementById('val-menu').classList.contains('on'));
        s = await stock('0.000002');
        assert.equal(s.valSrcPE, 'self');
        assert.equal(s.lowPE, 10); assert.equal(s.highPE, 12);
        assert.equal(s.autoLowPE, 15); assert.equal(s.autoHighPE, 20);
        assert.equal(s.autoLowPS, 2.5);
        assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('stock_sys_data')).find(x => x.code === '0.000002').valSrcPE), 'self');
        assert.deepEqual(await info('0.000002', 'pe'), { text: '10~12', src: null, dot: false });

        // --- 港股：菜单里「自动」置灰（暂无自动估值），无法切过去 ---
        await page.click(cell('116.00700', 'pe'));
        await page.waitForSelector('#val-menu.on');
        menu = await page.evaluate(() => ({
            html: document.getElementById('val-menu').innerText,
            off: document.querySelectorAll('#val-menu .ym-item.ym-off').length,
            onclicks: [...document.querySelectorAll('#val-menu .ym-item')].map(e => e.getAttribute('onclick') || '').filter(Boolean),
        }));
        assert.equal(menu.off, 1);
        assert.match(menu.html, /暂无自动估值/);
        assert.deepEqual(menu.onclicks, ["setStockValSrc('116.00700','pe','self')"]);
        // 强行调用也切不过去，并给出错误提示
        await page.evaluate(() => setStockValSrc('116.00700', 'pe', 'auto'));
        s = await stock('116.00700');
        assert.equal(s.valSrcPE, 'self');
        assert.equal(s.lowPE, 10); assert.equal(s.selfLowPE, 10);
        assert.equal(await page.evaluate(() => document.getElementById('val-menu').classList.contains('on')), false);

        // --- 旧数据没有 self 字段：切到自填也不丢值（先备份当前生效值）---
        await page.click(cell('0.000004', 'pe'));
        await page.waitForSelector('#val-menu.on');
        menu = await page.evaluate(() => ({ off: document.querySelectorAll('#val-menu .ym-item.ym-off').length }));
        assert.equal(menu.off, 1);          // 没有 auto 字段 → 暂无自动估值
        await page.evaluate(() => setStockValSrc('0.000004', 'pe', 'self'));
        s = await stock('0.000004');
        assert.equal(s.valSrcPE, 'self');
        assert.equal(s.selfLowPE, 9); assert.equal(s.selfHighPE, 11);
        assert.equal(s.lowPE, 9); assert.equal(s.highPE, 11);

        // --- 菜单互斥：开着估值菜单时点业绩开关会把它关掉；Esc 也能关 ---
        await page.click(cell('0.000002', 'pe'));
        await page.waitForSelector('#val-menu.on');
        await page.keyboard.press('Escape');
        assert.equal(await page.evaluate(() => document.getElementById('val-menu').classList.contains('on')), false);

        assert.deepEqual(errors, []);
        console.log('PASS: 估值区间自填/自动独立切换（PE/PS 分开）、自动格圆点与诊断、港美股自动置灰、切回自填不丢值。');
    } finally { await browser.close(); }
})().catch(e => { console.error(e); process.exitCode = 1; });
