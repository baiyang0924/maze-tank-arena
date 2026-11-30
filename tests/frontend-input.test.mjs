import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdirSync, writeFileSync} from 'node:fs';
import {once} from 'node:events';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {startServer} from '../server/main.mjs';
import {defaultKeys} from '../web/settings.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const exe = [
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
async function wait(check, label) {
  const until = Date.now() + 8000;
  while (Date.now() < until) {
    if (await check()) return;
    await delay(25);
  }
  throw Error('等待超时：' + label);
}
test('十六席真人按键、冲突恢复与切屏松键', {timeout: 90000}, async () => {
  const local = defaultKeys().flatMap((row) => Object.values(row));
  assert.equal(local.length, 80);
  assert.equal(new Set(local).size, 80);
  const service = startServer({
    host: '127.0.0.1',
    port: 0,
    dataDir: path.join(root, '.cache', 'ui-input-tests'),
  });
  await once(service.server, 'listening');
  let browser;
  const checks = [],
    errors = [],
    actions = [];
  const latest = (id) => actions.findLast((x) => x.seatId === id)?.action;
  try {
    assert.ok(exe, '需要安装的浏览器');
    browser = await chromium.launch({
      executablePath: exe,
      headless: true,
      args: [
        '--no-proxy-server',
        '--disable-background-timer-throttling',
        '--disable-renderer-backgrounding',
        '--disable-backgrounding-occluded-windows',
      ],
    });
    const page = await browser.newPage(),
      url = 'http://127.0.0.1:' + service.server.address().port;
    page.on('pageerror', (err) => errors.push(err.message));
    page.on('websocket', (ws) => {
      ws.on('framesent', (frame) => {
        const msg = JSON.parse(frame.payload);
        if (msg.type === 'action') actions.push(msg);
      });
      ws.on('framereceived', (frame) => {
        const msg = JSON.parse(frame.payload);
        if (msg.type === 'error') errors.push(msg.message);
      });
    });
    const click = (act) =>
      page
        .locator('[data-act="' + act + '"]:visible')
        .first()
        .click();
    await page.goto(url);
    await page.waitForSelector('#service.online');
    await page.click('[data-go=keys].navbtn');
    const forward = page.locator('[data-keyrow="0"][data-keyact=forward]');
    for (let i = 0; i < 5; i++) {
      await forward.click();
      await page.keyboard.press('Space');
      await wait(async () => /已分配/.test(await page.locator('#key-feedback').innerText()), '冲突提醒');
      await forward.click();
      await page.keyboard.press('e');
      await wait(async () => (await forward.innerText()) === 'E', '重复点击后改为 E');
      await click('reset-keys');
    }
    checks.push('连续五次冲突后改键、恢复默认；80个默认键位互不重复');
    await page.click('nav [data-go=home]');
    await click('mode-local');
    await page.click('.advanced summary');
    await page.fill('[name=maxSeats]', '16');
    for (let i = 2; i < 16; i++) {
      await click('add-seat');
      await page.locator('[data-seat="' + i + '"] [name=type]').selectOption('local');
    }
    await page.click('[data-test=create-room]');
    await page.waitForSelector('#room-code');
    assert.equal(await page.locator('.room-seat').count(), 16);
    await click('start');
    await page.waitForSelector('#game-board');
    await wait(() => !!latest('p16'), '初始按键');
    const liveRoom = [...service.rooms.rooms.values()][0];
    await wait(() => liveRoom.countdownTicks === 0, '开场倒数结束');
    await page.keyboard.down('Backquote');
    await wait(() => latest('p16')?.forward && liveRoom.inputs.p16?.forward, '第16席前进');
    await page.keyboard.up('Backquote');
    await wait(() => !latest('p16').forward && !liveRoom.inputs.p16?.forward, '第16席松键');
    await click('game-keys');
    assert.equal(await page.locator('[data-keyrow="15"]').count(), 5);
    await page.click('#modal-close');
    checks.push('16辆本机坦克进入比赛；第16席的动作实际抵达服务端，全部16套控制均可编辑');
    const allReleased = (from) =>
      new Set(
        actions
          .slice(from)
          .filter((x) => Object.values(x.action).every((v) => !v))
          .map((x) => x.seatId)
      ).size === 16;
    await page.keyboard.down('Space');
    await wait(() => latest('p1')?.fire, '玩家一开火');
    let before = actions.length;
    await page.locator('.navbtn[data-go=history]').click();
    await wait(() => allReleased(before) && !liveRoom.inputs.p1?.fire, '进入战绩时全员松键');
    await page.keyboard.up('Space');
    await click('home');
    await page.waitForSelector('#game-board');
    await page.keyboard.down('w');
    await wait(() => latest('p1')?.forward, '玩家一前进');
    before = actions.length;
    await click('game-keys');
    await wait(() => allReleased(before) && !liveRoom.inputs.p1?.forward, '打开弹窗时全员松键');
    await page.keyboard.up('w');
    await page.click('#modal-close');
    checks.push('持键切往战绩或打开操控弹窗时，全部16席都立即向服务器发送空动作');
    assert.deepEqual(errors, []);
    checks.push('浏览器与房间均无报错');
    const target = path.join(root, 'docs', 'evidence', 'browser');
    mkdirSync(target, {recursive: true});
    writeFileSync(
      path.join(target, 'input-checks.json'),
      JSON.stringify({at: new Date(), checks, errors}, null, 2) + '\n'
    );
  } finally {
    await browser?.close();
    await service.close();
  }
});
