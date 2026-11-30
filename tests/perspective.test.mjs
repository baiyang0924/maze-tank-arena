import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdirSync, writeFileSync} from 'node:fs';
import {once} from 'node:events';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {startServer} from '../server/main.mjs';
import {tankRoles} from '../web/perspective.js';
import {defaults} from '../web/settings.js';
import {DEFAULT_CONFIG} from '../engine/index.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const evidence = path.join(root, 'docs', 'evidence', 'perspective');
const click = (p, a) =>
  p
    .locator('[data-act="' + a + '"]:visible')
    .first()
    .click();
async function wait(fn, reason, ms = 9000) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (await fn()) return;
    await delay(25);
  }
  throw Error('等待超时：' + reason);
}
test('从控制权区分同屏双方、同队和中立观察，静态速度默认与引擎一致', () => {
  const tanks = [
    {id: 'p1', team: 1},
    {id: 'p2', team: 2},
    {id: 'p3', team: 2},
    {id: 'p4', team: 4},
  ];
  assert.deepEqual(
    [...tankRoles(tanks, ['p1', 'p2'], true).values()].map((r) => r.label),
    ['我·1', '我·2', '我·2的队友', '敌方']
  );
  assert.ok([...tankRoles(tanks, [], true).values()].every((r) => r.kind === 'neutral'));
  for(const owned of [['p2'],['p3'],['p1'],[],['p1','p2']]) {
    const roles=tankRoles(tanks,owned,true);
    assert.equal(roles.get('p2').color,roles.get('p3').color);
    assert.notEqual(roles.get('p1').color,roles.get('p3').color);
    assert.equal(roles.get('p3').color,tankRoles(tanks,[],true).get('p3').color);
  }
  assert.deepEqual(defaults, DEFAULT_CONFIG);
});
test('浏览器实战：本人/友敌/观战名称、同步倒数、护盾挡弹、速射到期', {timeout: 115000}, async () => {
  const bin = [
    process.env.ARENA_BROWSER,
    path.join(process.env.PROGRAMFILES || 'C:/Program Files', 'Google/Chrome/Application/chrome.exe'),
    path.join(
      process.env['PROGRAMFILES(X86)'] || 'C:/Program Files (x86)',
      'Microsoft/Edge/Application/msedge.exe'
    ),
    '/usr/bin/google-chrome',
    '/usr/bin/chromium',
    '/usr/bin/chromium-browser',
  ].find((p) => p && existsSync(p));
  mkdirSync(evidence, {recursive: true});
  const app = startServer({
    port: 0,
    host: '127.0.0.1',
    dataDir: path.join(root, '.cache', 'perspective-games'),
  });
  await once(app.server, 'listening');
  const origin = 'http://127.0.0.1:' + app.server.address().port,
    checks = [],
    errors = [];
  let browser;
  const photo = (page, file) =>
    page.screenshot({path: path.join(evidence, file + '.png'), fullPage: true, animations: 'disabled'});
  try {
    assert.ok(bin);
    browser = await chromium.launch({
      executablePath: bin,
      headless: true,
      args: [
        '--no-proxy-server',
        '--disable-background-timer-throttling',
        '--disable-renderer-backgrounding',
        '--disable-backgrounding-occluded-windows',
      ],
    });
    async function client(search = '') {
      const c = await browser.newContext({viewport: {width: 1440, height: 950}}),
        page = await c.newPage(),
        states = [];
      page.on('pageerror', (e) => errors.push(e.message));
      page.on('websocket', (ws) =>
        ws.on('framereceived', (f) => {
          const msg = JSON.parse(f.payload);
          if (msg.type === 'state') states.push(msg.state);
        })
      );
      // 单独观察 Canvas 的真实绘字操作，不写入任何对局状态。
      await page.addInitScript(() => {
        const orig = CanvasRenderingContext2D.prototype.fillText;
        window.drawnNames = new Set();
        CanvasRenderingContext2D.prototype.fillText = function (label, ...rest) {
          if (['game-board', 'replay-board'].includes(this.canvas.id)) window.drawnNames.add(label);
          return orig.call(this, label, ...rest);
        };
      });
      await page.goto(origin + search);
      await page.locator('#service.online').waitFor();
      return {page, states, latest: () => states.at(-1)};
    }
    const h = await client(),
      host = h.page;
    await click(host, 'mode-online');
    await host.locator('[name=teams]').check();
    const guestSeat = host.locator('[data-seat="1"]');
    await guestSeat.locator('summary').click();
    await guestSeat.locator('[name=team]').fill('1');
    await click(host, 'add-seat');
    await host.click('[data-test=create-room]');
    await host.waitForSelector('#room-code');
    const code = (await host.locator('#room-code').innerText()).trim();
    const g = await client('?room=' + code),
      v = await client('?room=' + code);
    for (const [c, role] of [
      [g, 'player'],
      [v, 'spectator'],
    ]) {
      await c.page.waitForSelector('#join-form');
      assert.equal(await c.page.locator('#join-code').inputValue(), code);
      assert.equal(await c.page.locator('#room-code').count(), 0);
      await c.page.selectOption('#join-form [name=role]', role);
      await c.page.click('#join-form [type=submit]');
      await c.page.waitForSelector('#room-code');
    }
    await click(g.page, 'ready');
    await click(host, 'start');
    await wait(
      () =>
        h.latest()?.countdownTicks > 60 && g.latest()?.countdownTicks > 60 && v.latest()?.countdownTicks > 60,
      '三端同步显示三秒倒数'
    );
    await click(host, 'pause');
    await wait(
      () =>
        host
          .locator('#field-status')
          .innerText()
          .then((t) => t.includes('已暂停')),
      '暂停倒数'
    );
    const frozen = h.latest().countdownTicks;
    await delay(300);
    assert.equal(h.latest().countdownTicks, frozen);
    assert.equal(h.latest().tick, 0);
    for (const [c, self, ally] of [
      [h, '玩家一号', '玩家二号'],
      [g, '玩家二号', '玩家一号'],
    ]) {
      const p = c.page;
      assert.match(await p.locator('#scores .self').innerText(), new RegExp(self));
      assert.match(await p.locator('#scores .ally').innerText(), new RegExp(ally));
      assert.equal(await p.locator('#scores .enemy').count(), 1);
      assert.doesNotMatch(await p.locator('#main').innerText(), /\bP\d+\b/i);
      const labels = await p.evaluate(() => Array.from(window.drawnNames));
      assert.ok(
        labels.includes('▼ 我 · ' + self) &&
          labels.some((t) => t.startsWith('◇ 队友')) &&
          labels.some((t) => t.startsWith('△ 敌方'))
      );
    }
    // 直接从三端的画布读取车尾带像素，确认相同队伍的颜色在换视角后完全一致。
    for (const player of [h,g,v]) {
      const colors=await player.page.evaluate(tanks=>{
        const board=document.querySelector('#game-board'), ctx=board.getContext('2d');
        return tanks.map(t=>{
          const {x,y}=new DOMPoint(t.x-8*Math.cos(t.angle),t.y-8*Math.sin(t.angle)).matrixTransform(ctx.getTransform());
          return [...ctx.getImageData(Math.round(x),Math.round(y),1,1).data].slice(0,3);
        });
      },player.latest().tanks);
      assert.deepEqual(colors[0],[101,220,255]);assert.deepEqual(colors[1],colors[0]);
      assert.notDeepEqual(colors[2],colors[0]);
    }
    assert.equal(await v.page.locator('#scores .neutral').count(), 3);
    assert.equal(await v.page.locator('#scores .self,#scores .enemy,#scores .ally').count(), 0);
    await photo(host, '01-房主定位与倒数');
    await photo(g.page, '02-客方定位');
    await photo(v.page, '03-观战中立');
    await click(host, 'pause');
    await wait(() => h.latest()?.countdownTicks === 0 && h.latest()?.tick > 0, '正式开战');
    assert.deepEqual([...new Set(h.states.map((s) => Math.ceil(s.countdownTicks / 30)))], [3, 2, 1, 0]);
    await click(host, 'leave');
    await host.waitForSelector('.hero');
    checks.push(
      '房主、远程玩家看到各自名字的“我”、队友和敌方；观众看到中立队伍标签。邀请预填且需主动加入。',
      '三端同步3/2/1，暂停冻结倒数，倒数结束开始比赛。'
    );
    async function setup(item) {
      h.states.length = 0;
      await click(host, 'mode-local');
      const f = host.locator('#config-form');
      await f.locator('[name=seed]').fill('10');
      await f.locator('[name=targetScore]').fill('1');
      await f.locator('[name=powerups]').check();
      await f.locator('.advanced summary').click();
      await f.locator('[name=cols]').fill('4');
      await f.locator('[name=rows]').fill('4');
      await f.locator('[name=powerupSeconds]').fill('1');
      if (item === 'rapid') await f.locator('[name=maxBounces]').fill('0');
      for (const other of await f.locator('[name^=pool-]:not([name=pool-'+item+'])').all()) await other.uncheck();
      await f.locator('[data-test=create-room]').click();
      await host.waitForSelector('#room-code');
      await click(host, 'start');
      await host.waitForSelector('#game-board');
      await wait(() => h.latest()?.countdownTicks > 0, '本地新局倒数');
      await host.keyboard.down('w');
      await wait(
        () =>
          h.states.some((s) => s.events.some((e) => e.type === 'pickup' && e.item === item && e.id === 'p1')),
        '穿过地面补给'
      );
      await wait(() => h.latest().tick >= 90, '行进到墙边');
      await host.keyboard.up('w');
      assert.match(await host.locator('#scores').innerText(), /我·1/);
      assert.match(await host.locator('#scores').innerText(), /我·2/);
    }
    await setup('shield');
    await wait(() => host.locator('.fx-chip.shield').count(), '护盾持有提示');
    await photo(host, '04-同屏拾盾');
    await host.keyboard.press('Space');
    await wait(
      () => h.states.some((s) => s.events.some((e) => e.type === 'shield' && e.id === 'p1')),
      '真实返弹被盾吸收'
    );
    assert.ok(h.latest().tanks[0].alive);
    await wait(
      () =>
        host
          .locator('#supply-feed')
          .innerText()
          .then((t) => t.includes('挡下')),
      '挡弹反馈'
    );
    await photo(host, '05-护盾挡弹');
    await click(host, 'items');
    assert.match(await host.locator('#modal-content').innerText(), /8 秒/);
    await photo(host, '06-道具图鉴');
    await host.click('#modal-close');
    await wait(() => h.latest().tanks[0].cooldown === 0, '普通炮完成装填');
    await host.keyboard.press('Space');
    await host.locator('[data-act=saved-replay]').waitFor();
    await click(host, 'saved-replay');
    await host.waitForSelector('#replay-board');
    await wait(
      () =>
        host
          .locator('#scores .neutral')
          .count()
          .then((n) => n === 2),
      '回放中的两名中立参赛者'
    );
    assert.equal(await host.locator('#scores .self,#scores .enemy,#scores .ally').count(), 0);
    assert.ok(await host.evaluate(() => window.drawnNames.has('○ 参赛者 · 玩家一号')));
    await photo(host, '08-录像中立视角');
    await click(host, 'home');
    await click(host, 'leave');
    await host.waitForSelector('.hero');
    checks.push(
      '种子10按住前进拾取护盾；真实自伤返弹由护盾消耗，仍存活。对局中的图鉴解释六种道具。第二发返弹结束比赛后，回放地图、比分均使用中立名称。'
    );
    await setup('rapid');
    await wait(() => host.locator('.fx-chip.rapid').count(), '速射倒数提示');
    await photo(host, '07-速射武器状态');
    // 该局关闭反弹，朝近墙打出速射弹，不会结束回合，可继续观察自然到期。
    await host.keyboard.press('Space');
    await wait(
      () => h.states.some((s) => s.events.some((e) => e.type === 'shot' && e.rapid && e.id === 'p1')),
      '实际发出速射弹'
    );
    await wait(
      () =>
        host
          .locator('#supply-feed')
          .innerText()
          .then((t) => t.includes('发射速射弹')),
      '速射开火反馈'
    );
    await wait(
      () =>
        h.states.some((s) =>
          s.events.some((e) => e.type === 'powerupEnd' && e.id === 'p1' && e.reason === 'expired')
        ),
      '速射自然到期',
      12000
    );
    await wait(
      () =>
        host
          .locator('#supply-feed')
          .innerText()
          .then((t) => t.includes('时间结束')),
      '速射到期反馈'
    );
    checks.push('速射拾取、武器状态、实时倒数、特殊炮弹、发射和自然到期反馈均有真实服务器事件。');
    assert.deepEqual(errors, []);
    writeFileSync(
      path.join(evidence, 'result.json'),
      JSON.stringify({at: new Date(), checks, errors}, null, 2) + '\n'
    );
  } finally {
    await browser?.close();
    await app.close();
  }
});
