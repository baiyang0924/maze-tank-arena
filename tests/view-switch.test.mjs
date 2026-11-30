import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdirSync, mkdtempSync} from 'node:fs';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import {chromium} from 'playwright-core';
import {startServer} from '../server/main.mjs';
import {createGame, normalizeConfig} from '../engine/index.mjs';
import {advance, recording} from '../server/records.mjs';
import {metrics} from '../server/protocol.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const evidence=path.join(root,'docs/evidence/1.6');
const button=(page,act)=>page.locator('[data-act="'+act+'"]:visible').first();
async function until(check, message) {
  const start=Date.now();
  while(Date.now()-start<10000) {
    if(await check())return;
    await delay(30);
  }
  assert.fail(message);
}
function recordMatch(store) {
  const config=normalizeConfig({seed:317,roundSeconds:5,maxRounds:1});
  const seats=['一号','二号'].map((name,i)=>({name,id:'p'+(i+1),type:'local'}));
  const game=createGame(config,seats,317);
  const rec=recording(config,seats,317);
  while(game.phase!=='finished')advance(game,rec,{p1:{right:true}});
  store.save(rec,game,{p1:metrics(),p2:metrics()},'REPLAY');
  return rec.id;
}
test('两台浏览器独立切换视角，快捷键兼容驾驶改键、全屏暂停及回放', {timeout:85000}, async()=>{
  mkdirSync(evidence,{recursive:true});
  const base=path.join(root,'.data','camera-ui');
  mkdirSync(base,{recursive:true});
  const svc=startServer({port:0,host:'127.0.0.1',dataDir:mkdtempSync(path.join(base,'run-'))});
  await once(svc.server,'listening');
  const url='http://127.0.0.1:'+svc.server.address().port;
  const bin=[process.env.ARENA_BROWSER,'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/chromium','/usr/bin/google-chrome']
    .find(file=>file && existsSync(file));
  let browser;
  const errors=[];
  try {
    browser=await chromium.launch({executablePath:bin,headless:true,args:['--no-proxy-server','--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows']});
    async function client(href) {
      const page=await browser.newPage({viewport:{width:1360,height:900}});
      page.on('pageerror',err=>errors.push(err.message));
      await page.goto(href);
      await page.locator('#service.online').waitFor();
      return page;
    }
    const host=await client(url);
    await button(host,'mode-online').click();
    await host.locator('#config-form [name=seed]').fill('317');
    await host.locator('#config-form [name=selfDamage]').uncheck();
    await host.click('[data-test=create-room]');
    const code=(await host.locator('#room-code').innerText()).trim();
    const guest=await client(url+'/?room='+code);
    await guest.locator('#join-form [type=submit]').click();
    await button(guest,'ready').click();
    await button(host,'start').click();
    const room=svc.rooms.rooms.get(code);
    const label=(page,id='game-board')=>page.locator('#'+id).getAttribute('aria-label');
    await until(async()=>/2D 全图/.test(await label(host)),'默认全图');
    await host.evaluate(()=>{window.firstBoard=document.querySelector('#game-board');});
    await host.keyboard.press('Shift+KeyV');
    assert.match(await label(host),/2D 全图/);
    await host.keyboard.down('KeyV');
    await host.keyboard.down('KeyV'); // Chromium 为第二次 keydown 标记 repeat
    await host.keyboard.up('KeyV');
    await until(async()=>/跟车 · 玩家一号/.test(await label(host)),'跟车应跟随房主');
    assert.match(await label(guest),/2D 全图/);
    await button(guest,'game-keys').click();
    const forward=guest.locator('#modal [data-keyrow="0"][data-keyact="forward"]');
    await forward.click();
    await guest.keyboard.press('KeyV');
    assert.equal(await forward.innerText(),'V');
    assert.match(await label(guest),/2D 全图/,'改键时不应切换视角');
    await guest.locator('#modal-close').click();
    assert.ok(await host.evaluate(()=>document.querySelector('#game-board')===window.firstBoard));
    await until(()=>room.game?.tick>1 && room.countdownTicks===0,'倒数结束');
    await guest.keyboard.down('KeyV');
    try {
      await until(()=>room.rec.actions.some(row=>(row[1]&1)!==0),'V 仍能控制远端驾驶员前进');
    } finally {
      await guest.keyboard.up('KeyV');
    }
    assert.match(await label(guest),/2D 全图/);
    await guest.keyboard.press('F8');
    await until(async()=>/跟车 · 玩家二号/.test(await label(guest)),'V 已分配时，F8 应切到自己的跟车视角');
    await host.keyboard.down('KeyW');
    await host.keyboard.down('KeyD');
    await host.keyboard.down('Space');
    try {
      await until(()=>room.rec.actions.some(row=>(row[0]&25)===25),'切视角后驾驶、转向及射击仍由房主控制');
    } finally {
      for(const key of ['Space','KeyD','KeyW'])await host.keyboard.up(key);
    }
    await button(host,'pause').click();
    await until(()=>room.phase==='paused','暂停');
    const at=room.game.tick;
    await button(host,'fullscreen').click();
    await host.waitForSelector('html.arena-expanded',{state:'attached'});
    await host.screenshot({path:path.join(evidence,'跟车实战.png')});
    const sloped=await host.locator('#game-board').evaluate(el=>el.toDataURL());
    await host.keyboard.press('KeyV');
    await until(async()=>/2D 全图/.test(await label(host)),'全屏切回平面图');
    assert.notEqual(await host.locator('#game-board').evaluate(el=>el.toDataURL()),sloped);
    assert.equal(room.game.tick,at);
    await host.screenshot({path:path.join(evidence,'同帧全图.png')});
    await button(host,'fullscreen').click();
    await host.setViewportSize({width:390,height:844});
    await button(host,'camera-chase').click();
    assert.ok(await host.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1));
    await guest.reload();
    await until(async()=>/跟车 · 玩家二号/.test(await label(guest)),'重连应保留视角并找回驾驶员');

    // 在暂停的同一间房布置最后一帧，随后由正式裁判结算一枚在途火箭。
    // 终局不会再有后续快照；浏览器仍要播完尾爆，并最终稳定在无火光的画面。
    await button(host,'camera-top').click();
    const missile=room.game.bullets[0];
    assert.ok(missile);
    Object.assign(missile,{kind:'missile',life:20});
    room.game.remainingTicks=1;
    room.game.round=room.game.config.maxRounds;
    await button(host,'pause').click();
    await until(()=>room.game.phase==='finished','裁判完成结算');
    assert.ok(room.game.events.some(e=>e.type==='missileBurst'));
    await host.locator('#game-overlay:not([hidden])').waitFor();
    const pixels=()=>host.locator('#game-board').evaluate(el=>el.toDataURL());
    const first=await pixels();
    await delay(850);
    const last=await pixels();
    assert.notEqual(last,first,'终局的火光应该散去');
    await delay(120);
    assert.equal(await pixels(),last,'尾爆播完后画面停止变化');

    const recId=recordMatch(svc.store);
    const replay=await client(url);
    await replay.locator('.navbtn[data-go=history]').click();
    await replay.locator('[data-replay="'+recId+'"]').click();
    const timeline=replay.locator('#replay-range');
    await until(async()=>Number(await timeline.getAttribute('max'))>10,'回放载入');
    await replay.locator('#replay-speed').focus();
    await replay.keyboard.press('KeyV');
    assert.match(await label(replay,'replay-board'),/2D 全图/,'在播放速度选择框按键不切视角');
    await replay.locator('#replay-speed').blur();
    await replay.keyboard.press('KeyV');
    assert.match(await label(replay,'replay-board'),/跟车 · 一号/);
    await button(replay,'camera-focus').click();
    assert.match(await label(replay,'replay-board'),/跟车 · 二号/);
    await button(replay,'replay-step').click();
    await until(async()=>Number(await timeline.inputValue())===1,'逐帧前进');
    await replay.keyboard.press('KeyV');
    assert.equal(await timeline.inputValue(),'1');
    assert.match(await label(replay,'replay-board'),/2D 全图/);
    assert.deepEqual(errors,[]);
  } finally {
    await browser?.close();
    await svc.close();
  }
});
