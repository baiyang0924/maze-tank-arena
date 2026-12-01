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
    // dialog.close() 会同步移除 open，但 close 通知可能在下一帧才派发。
    // 保留这次真实关闭的通知，等新按键经过浏览器和裁判后再交给页面。
    await page.evaluate(()=>{
      document.querySelector('#modal').addEventListener('close',event=>{
        event.stopImmediatePropagation();
        window.finishDialogClose=()=>event.target.dispatchEvent(new Event('close'));
      },{capture:true,once:true});
    });
    await page.click('#modal-close');
    await page.waitForFunction(()=>typeof window.finishDialogClose==='function');
    checks.push('16辆本机坦克进入比赛；第16席的动作实际抵达服务端，全部16套控制均可编辑');
    const allReleased = (from) =>
      new Set(
        actions
          .slice(from)
          .filter((x) => Object.values(x.action).every((v) => !v))
          .map((x) => x.seatId)
      ).size === 16;
    await page.keyboard.down('Space');
    await wait(() => latest('p1')?.fire && liveRoom.inputs.p1?.fire, '玩家一开火');
    await page.evaluate(()=>window.finishDialogClose());
    const closeTick=liveRoom.game.tick;
    await wait(()=>liveRoom.game.tick>=closeTick+5,'关闭通知后的连续裁判帧');
    assert.ok(latest('p1')?.fire && liveRoom.inputs.p1?.fire,'关闭窗口后已按住的开火必须保持到松键');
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

// 在页面脚本之前记录真实 DOM 键盘、WebSocket 和画布调用，共用浏览器的单调时钟。
// 浏览器测试同时核对裁判录像里的动作，避免只测到页面上一个变化的按钮。
function instrumentControls() {
  const trace = window.controlTrace = {keys: [], actions: [], poses: [], paint: []};
  const poses = (at, x, y, angle) => ({at, x, y, angle});
  let dispatch;
  for (const type of ['keydown', 'keyup']) {
    window.addEventListener(type, e => {
      trace.keys.push({at:performance.now(), type, code:e.code, trusted:e.isTrusted});
      dispatch = e.code + '.' + type;
    }, true);
    window.addEventListener(type, () => {dispatch = null;});
  }
  const NativeSocket = window.WebSocket;
  window.WebSocket = class extends NativeSocket {
    constructor(...args) {
      super(...args);
      this.addEventListener('message', e => {
        const {type,state} = JSON.parse(e.data);
        const tank = type === 'state' && state.tanks[0];
        if (tank) trace.poses.push({...poses(performance.now(),tank.x,tank.y,tank.angle), tick:state.tick});
      });
    }
    send(raw) {
      const msg = JSON.parse(raw);
      if (msg.type === 'action' && msg.seatId === 'p1') {
        trace.actions.push({at:performance.now(), action:msg.action, dispatch});
      }
      super.send(raw);
    }
  };
  const ctx = CanvasRenderingContext2D.prototype;
  const {clearRect,translate,rotate} = ctx;
  let firstTank = false, lastTranslation;
  ctx.clearRect = function(...args) {
    if (this.canvas.id === 'game-board') firstTank = true;
    return clearRect.apply(this,args);
  };
  ctx.translate = function(x,y) {
    if (firstTank && this.canvas.id === 'game-board') lastTranslation = [x,y];
    return translate.call(this,x,y);
  };
  ctx.rotate = function(angle) {
    if (firstTank && this.canvas.id === 'game-board' && lastTranslation) {
      trace.paint.push(poses(performance.now(),...lastTranslation,angle));
      firstTank = false;
    }
    return rotate.call(this,angle);
  };
}

test('真实键盘从按下、倒车转向、点射到画布反馈', {timeout: 45000}, async () => {
  const service = startServer({host:'127.0.0.1',port:0,dataDir:path.join(root,'.cache','controls-feel')});
  await once(service.server,'listening');
  let browser;
  try {
    assert.ok(exe, '需要安装的浏览器');
    browser = await chromium.launch({executablePath:exe, headless:true, args:['--no-proxy-server',
      '--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows']});
    const page = await browser.newPage();
    await page.addInitScript(instrumentControls);
    await page.goto('http://127.0.0.1:' + service.server.address().port);
    await page.waitForSelector('#service.online');
    await page.click('[data-act=mode-local]');
    await page.click('.advanced summary');
    await page.fill('[name=seed]', '212');
    await page.click('[data-test=create-room]');
    await page.click('[data-act=start]');
    await page.waitForSelector('#game-board');
    const r = [...service.rooms.rooms.values()][0], tank = r.game.tanks[0];
    await wait(() => r.countdownTicks === 0 && r.game.tick > 1, '倒数结束');
    const start = {x:tank.x,y:tank.y,angle:tank.angle};
    const hasMask = bits => r.rec.actions.some(row => row[0] === bits);
    await page.keyboard.down('w');
    await wait(() => hasMask(1), '前进');
    await page.keyboard.down('a');
    await wait(() => hasMask(5), '前进同时左转');
    await page.keyboard.up('w');
    await wait(() => hasMask(4), '松开前进后继续左转');
    await delay(360);
    await page.keyboard.up('a');
    await page.keyboard.down('s');
    await wait(() => hasMask(2), '倒车');
    await page.keyboard.down('d');
    await wait(() => hasMask(10), '倒车同时右转');
    await page.keyboard.up('s');
    await wait(() => hasMask(8), '松开倒车后继续右转');
    await page.keyboard.up('d');
    await delay(120);
    const tapFrom = r.rec.actions.length, tapStart = {x:tank.x,y:tank.y};
    await page.keyboard.press('w');
    await wait(() => r.rec.actions.slice(tapFrom).some(a => a[0] === 1) && !r.inputs.p1?.forward, '轻点前进');
    await delay(90);
    const tapFrames = r.rec.actions.slice(tapFrom).filter(a => a[0] === 1).length;
    assert.ok(Math.hypot(tank.x-tapStart.x,tank.y-tapStart.y) > .01);
    const stoppedAt = {x:tank.x,y:tank.y};
    await delay(100);
    assert.deepEqual({x:tank.x,y:tank.y},stoppedAt, '松开后位置应保持稳定');
    const settled = await page.evaluate(() => window.controlTrace.paint.at(-1));
    assert.equal(settled.x,stoppedAt.x);
    assert.equal(settled.y,stoppedAt.y);
    // 保持前进时从左转切换到右转，记录实际画布和裁判角度。至少有一帧位于两个样本之间。
    await page.keyboard.down('w');await page.keyboard.down('a');await delay(180);
    const reverseAt=await page.evaluate(()=>performance.now());
    await page.keyboard.up('a');await page.keyboard.down('d');await delay(220);
    await page.keyboard.up('d');await page.keyboard.up('w');
    const reversal=await page.evaluate(from=>{
      const trace=window.controlTrace;
      const source=trace.poses.filter(p=>p.at>=from);
      const paint=trace.paint.filter(p=>p.at>=from);
      const delta=(a,b)=>Math.atan2(Math.sin(b-a),Math.cos(b-a));
      for(let i=1;i<source.length;i++) {
        const left=source[i-1],right=source[i],turn=delta(left.angle,right.angle);
        if(turn<.01) continue;
        const between=paint.filter(p=>p.at>=right.at && p.at<right.at+70 &&
          delta(left.angle,p.angle)>.0001 && delta(p.angle,right.angle)>.0001);
        if(between.length)return {authoritativeTurn:turn,intermediateAngles:between.map(p=>p.angle)};
      }
      return null;
    },reverseAt);
    assert.ok(reversal,'前进途中反打方向要画出新的右转中间角度');
    await delay(90);
    const shots = tank.stats.shots;
    await page.keyboard.press('Space');
    await wait(() => tank.stats.shots > shots && !r.inputs.p1?.fire, '一次点射并松开');
    await delay(150);
    assert.equal(tank.stats.shots, shots + 1);
    const trace = await page.evaluate(() => window.controlTrace);
    const key = (type,code) => trace.keys.find(e => e.type === type && e.code === code);
    const transitions = [['KeyW','forward'],['KeyA','left'],['KeyS','back'],['KeyD','right'],['Space','fire']];
    const rounded = n => Math.round(n*10)/10;
    const sendDelay = {};
    for (const [code,name] of transitions) {
      for (const type of ['keydown','keyup']) {
        const e = key(type,code);
        assert.ok(e?.trusted);
        const sent = trace.actions.find(m => m.at >= e.at && !!m.action[name] === (type === 'keydown'));
        assert.ok(sent, code + ' ' + type + ' 应实际发送');
        assert.equal(sent.dispatch, code + '.' + type, '必须在本次按键事件内发送动作');
        sendDelay[code + '.' + type] = rounded(sent.at-e.at);
      }
    }
    const began = key('keydown','KeyW').at;
    const moved = q => q.at >= began && Math.hypot(q.x-start.x,q.y-start.y) > .01;
    const startTurn = key('keyup','KeyW').at, endTurn = key('keyup','KeyA').at;
    const uniqueTurns = (list) => new Set(list.filter(o => o.at>=startTurn && o.at<=endTurn)
      .map(o => o.angle.toFixed(5))).size;
    const result = {
      at:new Date(), browser:browser.version(), seed:212, sendDelayMs:sendDelay, reversal,
      pressToFirstAuthoritativeMotionMs:rounded(trace.poses.find(moved).at-began),
      pressToFirstCanvasMotionMs:rounded(trace.paint.find(moved).at-began),
      sustainedTurnSampleMs:rounded(endTurn-startTurn),
      authoritativeAngles:uniqueTurns(trace.poses), displayedAngles:uniqueTurns(trace.paint),
      fireFrames:r.rec.actions.filter(a => a[0]&16).length,
      forwardTapFrames:tapFrames,
      shots:tank.stats.shots-shots,
    };
    // 在同一个按钮上同时按住鼠标和触摸，松开一个指针后另一个必须仍然生效。
    const cdp = await page.context().newCDPSession(page);
    await cdp.send('Emulation.setTouchEmulationEnabled',{enabled:true,maxTouchPoints:3});
    const forward = page.locator('[data-touch=forward]');
    await forward.scrollIntoViewIfNeeded();
    const box = await forward.boundingBox();
    const point = {x:Math.round(box.x+box.width/2),y:Math.round(box.y+box.height/2),id:1};
    await page.mouse.move(point.x,point.y);
    await page.mouse.down();
    await wait(() => r.inputs.p1?.forward,'鼠标按下屏幕前进键');
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
    await page.mouse.up();
    await delay(70);
    assert.equal(r.inputs.p1?.forward,true,'另一个手指仍按住前进');
    await cdp.send('Input.dispatchTouchEvent',{type:'touchEnd',touchPoints:[]});
    await wait(() => !r.inputs.p1?.forward,'最后一个指针正常松开');
    await cdp.send('Input.dispatchTouchEvent',{type:'touchStart',touchPoints:[point]});
    await wait(() => r.inputs.p1?.forward,'重新触按');
    await cdp.send('Input.dispatchTouchEvent',{type:'touchCancel',touchPoints:[]});
    await wait(() => !r.inputs.p1?.forward && !r.pendingPresses.p1?.forward,'触摸被系统取消后清空按住和未执行的短按');
    result.pointerRelease = true;
    const target = path.join(root,'docs','evidence','browser');
    mkdirSync(target,{recursive:true});
    writeFileSync(path.join(target,'control-timing.json'),JSON.stringify(result,null,2)+'\n');
    console.log('本机实测', JSON.stringify(result));
    assert.ok(result.displayedAngles > result.authoritativeAngles, '连续转动在两个服务器帧之间也绘制中间角度');
    assert.equal(result.shots,1);
  } finally {
    await browser?.close();
    await service.close();
  }
});
