import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdirSync, writeFileSync} from 'node:fs';
import {once} from 'node:events';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {startServer} from '../server/main.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const evidence = path.join(root, 'docs', 'evidence', 'display');
const click = (page, act) =>
  page
    .locator('[data-act="' + act + '"]:visible')
    .first()
    .click();
async function until(check, detail, ms = 9500) {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    if (await check()) return;
    await delay(20);
  }
  throw Error('等待超时：' + detail);
}

async function geometry(page) {
  return page.evaluate(() => {
    const box = document.querySelector('#game-board').getBoundingClientRect();
    return {
      x: box.x,
      y: box.y,
      width: box.width,
      height: box.height,
      scrollX,
      scrollY,
      canvasPreserved: window.firstCanvas === document.querySelector('#game-board'),
    };
  });
}
function assertStable(a, b, label) {
  for (const key of ['x', 'y', 'width', 'height', 'scrollX', 'scrollY'])
    assert.ok(Math.abs(a[key] - b[key]) < 0.51, label + ' ' + key + ' 改变 ' + (b[key] - a[key]));
  assert.ok(b.canvasPreserved, label + '应复用原画布');
}
async function checkViewport(page) {
  const limits = await page.evaluate(() => {
    const canvas = document.querySelector('#game-board').getBoundingClientRect(),
      b = document.querySelector('[data-act="fullscreen"]').getBoundingClientRect();
    return {
      overflow: document.documentElement.scrollWidth - innerWidth,
      available:
        canvas.x >= -1 && canvas.right <= innerWidth + 1 && canvas.y >= 0 && canvas.bottom <= innerHeight + 1,
      exitVisible: b.top >= 0 && b.bottom <= innerHeight,
      w: canvas.width,
      h: canvas.height,
    };
  });
  assert.ok(
    limits.overflow < 2 && limits.available && limits.exitVisible && limits.w > 120 && limits.h > 80,
    JSON.stringify(limits)
  );
}

test('真实浏览器：活动战场无遮挡、暂停拾取无位移、全屏/回退适应桌面和窄屏', {timeout: 90000}, async () => {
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
  const svc = startServer({port: 0, host: '127.0.0.1', dataDir: path.join(root, '.cache', 'display-test')});
  mkdirSync(evidence, {recursive: true});
  await once(svc.server, 'listening');
  let browser, state;
  const errors = [],
    metrics = {};
  try {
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
    const p = await browser.newPage({viewport: {width: 1280, height: 720}, deviceScaleFactor: 1});
    const photo = (name) => p.screenshot({path: path.join(evidence, name + '.png'), animations: 'disabled'});
    p.on('pageerror', (e) => errors.push(e.message));
    p.on('websocket', (ws) =>
      ws.on('framereceived', (frame) => {
        const msg = JSON.parse(frame.payload);
        if (msg.type === 'state') state = msg.state;
      })
    );
    // 观测浏览器实际绘制的内容。每次清屏重新计数，避免把开局文字误算作战斗文字。
    await p.addInitScript(() => {
      const proto = CanvasRenderingContext2D.prototype,
        clear = proto.clearRect,
        text = proto.fillText;
      proto.clearRect = function (...args) {
        if (this.canvas.id === 'game-board') window.drawnLabels = [];
        return clear.apply(this, args);
      };
      proto.fillText = function (name, ...args) {
        if (this.canvas.id === 'game-board') window.drawnLabels.push(name);
        return text.call(this, name, ...args);
      };
    });
    await p.goto('http://127.0.0.1:' + svc.server.address().port);
    await p.waitForSelector('#service.online');
    await click(p, 'mode-local');
    const f = p.locator('#config-form');
    await f.locator('[name=seed]').fill('10');
    await f.locator('[name=powerups]').check();
    await f.locator('[name=selfDamage]').uncheck();
    await f.locator('.advanced summary').click();
    for (const [k, v] of Object.entries({cols: 4, rows: 4, powerupSeconds: 1}))
      await f.locator('[name=' + k + ']').fill(String(v));
    for (const other of await f.locator('[name^=pool-]:not([name=pool-shield])').all()) await other.uncheck();
    await f.locator('[data-test=create-room]').click();
    await p.waitForSelector('#room-code');
    await click(p, 'start');
    await p.waitForSelector('#field-status:not([hidden])');
    await p.evaluate(() => (window.firstCanvas = document.querySelector('#game-board')));
    await p.evaluate(() => scrollTo(0, Math.min(50, document.documentElement.scrollHeight - innerHeight)));
    metrics.countdown = await geometry(p);
    assert.ok(await p.evaluate(() => window.drawnLabels.some((t) => t.includes('玩家一号'))));
    await p.keyboard.down('w');
    await p.keyboard.down('Space');
    await until(() => state?.bullets.length, '第一发炮弹进入迷宫');
    await p.keyboard.up('Space');
    await until(
      () =>
        p.evaluate(() => {
          const c = document.querySelector('#game-board'),
            v = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
          for (let i = 0; i < v.length; i += 4)
            if (v[i] === 255 && v[i + 1] === 227 && v[i + 2] === 161) return true;
          return false;
        }),
      '屏幕上真实可见的炮弹像素'
    );
    assert.ok(
      await p.evaluate(() => window.drawnLabels.every((t) => /^\d{1,2}$/.test(t) || ['➤','ϟ','⋔','✳'].includes(t))),
      '正常战斗无名字和关系文字'
    );
    metrics.firstShot = await geometry(p);
    assertStable(metrics.countdown, metrics.firstShot, '开战和首发');
    await photo('01-首发炮弹与车尾标记');
    await until(() => p.locator('.fx-chip.shield').count(), '真实拾盾');
    await p.keyboard.up('w');
    metrics.pickup = await geometry(p);
    assertStable(metrics.firstShot, metrics.pickup, '拾取');
    await photo('02-拾取后画布位置');
    await p.locator('.game-actions [data-act=pause]').scrollIntoViewIfNeeded();
    metrics.beforePause = await geometry(p);
    await click(p, 'pause');
    await until(
      () =>
        p
          .locator('#field-status')
          .innerText()
          .then((t) => t.includes('已暂停')),
      '暂停反馈'
    );
    metrics.paused = await geometry(p);
    assertStable(metrics.beforePause, metrics.paused, '暂停');
    await click(p, 'pause');
    await until(
      () =>
        p
          .locator('#game-meta')
          .innerText()
          .then((t) => t.includes('对局进行中')),
      '继续反馈'
    );
    metrics.resumed = await geometry(p);
    assertStable(metrics.paused, metrics.resumed, '继续');
    await click(p, 'fullscreen');
    await until(
      () => p.evaluate(() => document.fullscreenElement === document.documentElement),
      '浏览器原生全屏'
    );
    await delay(120);
    await checkViewport(p);
    metrics.full = await geometry(p);
    assert.ok(metrics.full.height > metrics.resumed.height);
    await photo('03-桌面原生全屏');
    await click(p, 'pause');
    const fullPause = await geometry(p);
    assertStable(metrics.full, fullPause, '全屏暂停');
    await p.keyboard.press('Escape');
    await until(
      () =>
        p.evaluate(
          () => !document.fullscreenElement && !document.documentElement.classList.contains('arena-expanded')
        ),
      '按 Esc 退出全屏'
    );
    await p.setViewportSize({width: 390, height: 844});
    await click(p, 'fullscreen');
    await until(() => p.evaluate(() => !!document.fullscreenElement), '窄屏原生全屏');
    await delay(120);
    await checkViewport(p);
    await photo('04-窄屏全屏');
    await click(p, 'fullscreen');
    await until(() => p.evaluate(() => !document.fullscreenElement), '再次点击退出');
    await p.evaluate(() =>
      Object.defineProperty(document, 'fullscreenEnabled', {configurable: true, value: false})
    );
    await click(p, 'fullscreen');
    await until(
      () =>
        p
          .locator('[data-act=fullscreen]')
          .innerText()
          .then((t) => t.includes('退出铺满')),
      '不支持全屏时的回退'
    );
    assert.equal(await p.evaluate(() => !!document.fullscreenElement), false);
    await checkViewport(p);
    await p.keyboard.press('Escape');
    await until(
      () => p.evaluate(() => !document.documentElement.classList.contains('arena-expanded')),
      '退出铺满'
    );
    // 再测默认 10×7 地图在两种常用 16:9 分辨率的有效画布，而非仅测外层容器。
    await p.evaluate(() => {
      delete document.fullscreenEnabled;
    });
    await click(p, 'leave');
    await p.waitForSelector('.hero');
    await p.setViewportSize({width: 1280, height: 720});
    await click(p, 'quick');
    await until(() => state?.maze.cols === 10 && state?.maze.rows === 7, '默认地图已就绪');
    await p.waitForSelector('#game-board');
    await p.evaluate(() => (window.firstCanvas = document.querySelector('#game-board')));
    await until(() => state?.countdownTicks === 0 && state.tick >= 1, '默认地图开战');
    for (const [width, height] of [
      [1280, 720],
      [1920, 1080],
    ]) {
      await p.setViewportSize({width, height});
      await delay(120);
      const normal = await geometry(p);
      if (width === 1280)
        assert.ok(normal.width >= 709 && normal.height >= 504, '普通战场应保留旧版默认有效大小');
      await click(p, 'fullscreen');
      await until(() => p.evaluate(() => !!document.fullscreenElement), '原生全屏默认地图');
      await delay(120);
      await checkViewport(p);
      const expanded = await geometry(p);
      assert.ok(
        expanded.height >= height * 0.9 && expanded.width > normal.width,
        '16:9全屏默认地图应使用至少90%视口高度'
      );
      metrics['default' + width] = {normal, expanded};
      await photo('05-默认迷宫全屏-' + width);
      await click(p, 'fullscreen');
      await until(() => p.evaluate(() => !document.fullscreenElement), '退出宽屏');
    }
    assert.deepEqual(errors, []);
    writeFileSync(
      path.join(evidence, 'measurements.json'),
      JSON.stringify({at: new Date(), metrics, errors}, null, 2) + '\n'
    );
  } finally {
    await browser?.close();
    await svc.close();
  }
});
