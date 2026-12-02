import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdirSync,mkdtempSync} from 'node:fs';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {startServer} from '../server/main.mjs';
import {StateReader} from '../web/state-stream.js';

const act=(page,id)=>page.locator('[data-act="'+id+'"]:visible').first();
const evidence='docs/evidence/1.9';
async function until(check,label) {
  const deadline=performance.now()+8000;
  while(performance.now()<deadline) {
    if(await check())return;
    await delay(30);
  }
  assert.fail(label);
}

test('房主修改毒圈规则、异地访客同步缩圈和淘汰、双视角绘制与录像倒带', {timeout:65000},async()=>{
  mkdirSync('.cache/storm-room',{recursive:true});
  mkdirSync(evidence,{recursive:true});
  let gateway, browser;
  const svc=startServer({port:0,host:'127.0.0.1',dataDir:mkdtempSync('.cache/storm-room/run-'),
    tunnelProvider:async o=>{
      gateway=o.port;
      return {url:'https://storm.invalid',close:async()=>{}};
    }});
  await once(svc.server,'listening');
  // 按正式物理帧推进这局，无需等待每帧的墙钟时间。浏览器走真实房间、WebSocket 和 WAN 差量协议。
  svc.rooms.update=()=>{};
  const executablePath=[process.env.ARENA_BROWSER,'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/google-chrome','/usr/bin/chromium']
    .find(p=>p && existsSync(p));
  const errors=[];
  try {
    browser=await chromium.launch({executablePath,headless:true,args:['--no-proxy-server','--disable-renderer-backgrounding',
      '--disable-background-timer-throttling','--disable-backgrounding-occluded-windows']});
    async function client(port,wire) {
      const page=await browser.newPage({viewport:{width:1280,height:900}});
      page.on('pageerror',error=>errors.push(error.message));
      await page.addInitScript(()=>{Object.defineProperty(window,'RTCPeerConnection',{value:undefined});});
      if(wire) page.on('websocket',ws=>ws.on('framereceived',({payload})=>wire(JSON.parse(payload))));
      await page.goto('http://127.0.0.1:'+port);
      await page.locator('#service.online').waitFor();
      return page;
    }
    const main=svc.server.address().port,host=await client(main);
    await act(host,'mode-online').click();
    const form=host.locator('#config-form'), mode=form.locator('[name=stormMode]');
    assert.equal(await mode.inputValue(),'standard');
    await mode.selectOption('off');
    await form.locator('[name=roundSeconds]').fill('24');
    await form.locator('[name=targetScore]').fill('1');
    await form.locator('[name=seed]').fill('313');
    await form.locator('[data-test=create-room]').click();
    const code=(await host.locator('#room-code').innerText()).trim();
    const room=svc.rooms.rooms.get(code);
    assert.equal(room.config.stormMode,'off');
    await host.locator('[data-internet-action=open]').click();
    await until(()=>gateway,'专用房间入口应启动');

    const reader=new StateReader(), wireEvents=[], wireSnapshots=new Map();
    let deltas=0;
    const guest=await client(gateway,packet=>{
      if(packet.type==='delta')deltas++;
      const frame=reader.read(packet);
      if(frame?.type==='state'){
        wireSnapshots.set(frame.state.tick,frame.state);
        wireEvents.push(...frame.state.events);
      }
    });
    await guest.locator('#join-form [type=submit]').click();
    await guest.locator('#room-code').waitFor();
    await act(host,'edit-config').click();
    assert.equal(await mode.inputValue(),'off');
    await mode.selectOption('early');
    await form.locator('[data-test=create-room]').click();
    await host.locator('#room-code').waitFor();
    assert.equal(room.config.stormMode,'early');
    await until(async()=>/提前/.test(await guest.locator('.rule-list').innerText()),'访客房间规则应同步');
    await act(guest,'ready').click();
    await act(host,'start').click();
    await guest.locator('#game-board').waitFor();
    await act(guest,'camera-chase').click();
    const zone=p=>p.locator('#zone-status');
    assert.ok(await zone(host).isHidden());
    assert.ok(await zone(guest).isHidden());

    async function tickUntil(check) {
      for(let i=0;i<1200 && !check();i++) {
        assert.notEqual(room.phase,'finished','到达指定采样帧前比赛不应结束');
        await svc.rooms.tick(room);
        // 给浏览器处理当前批次和确认帧。StateSender 会自动合并未及发送的中间快照。
        if(i%16===15)await delay(8);
      }
      assert.ok(check(),'应推进到战场指定状态');
      svc.rooms.broadcast(room,svc.rooms.state(room),true);
      await until(()=>wireSnapshots.has(room.game.tick),'远端应收到同一采样帧');
      assert.deepEqual(reader.state.storm,room.game.storm);
      assert.deepEqual(reader.state.tanks.map(t=>t.stormTicks),room.game.tanks.map(t=>t.stormTicks));
    }
    await tickUntil(()=>room.game.storm.phase==='warning');
    for(const p of [host,guest])await p.waitForSelector('#zone-status[data-phase=warning]:visible');
    await tickUntil(()=>room.game.tanks.some(t=>t.stormTicks>=18));
    const sampled=room.game.tick;
    const frame=reader.state;
    assert.equal(frame.storm.phase,'shrinking');
    for(const [id,p] of [['p1',host],['p2',guest]]) {
      const phase=frame.tanks.find(t=>t.id===id).stormTicks?'outside':'shrinking';
      await p.waitForSelector('#zone-status[data-phase='+phase+']:visible');
      assert.match(await p.locator('#game-board').getAttribute('aria-label'),id==='p1'?/2D 全图/:/2.5D 跟车/);
      await p.locator('.game-field').screenshot({path:evidence+'/'+(id==='p1'?'毒圈全图':'毒圈跟车')+'.png'});
    }
    // 在两个正式渲染入口重画同一帧，移除毒圈后比较整个画布。可发现 HUD 正常但某个视角漏画的回归。
    const diff=await host.evaluate(async state=>{
      const {drawBoard}=await import('./board.js');
      const {artworkReady}=await import('./board-art.js');
      await artworkReady;
      const parent=document.createElement('div');
      parent.style.cssText='position:fixed;left:-2000px;top:0;width:640px';
      document.body.append(parent);
      try {
        return ['top','chase'].map(mode=>{
          const board=document.createElement('canvas');parent.append(board);
          const view={mode,instant:true,focusId:'p2'},ctx=board.getContext('2d',{willReadFrequently:true});
          function pixels(snapshot) {
            drawBoard(board,snapshot,undefined,false,view);
            return ctx.getImageData(0,0,board.width,board.height).data;
          }
          const normal=pixels({...state,storm:null}), storm=pixels(state);
          let changed=0;
          for(let i=0;i<normal.length;i+=4) {
            if(normal[i]!==storm[i]||normal[i+1]!==storm[i+1]||normal[i+2]!==storm[i+2])changed++;
          }
          board.remove();
          return changed;
        });
      } finally {parent.remove();}
    },frame);
    assert.ok(diff.every(n=>n>250),'两个视角都应画出可见毒区，差异像素为 '+diff);
    await tickUntil(()=>room.phase==='finished');
    assert.ok(deltas>4);
    assert.ok(wireEvents.some(e=>e.type==='stormElimination'));
    assert.deepEqual(reader.state.winners,room.game.winners);
    assert.equal(room.game.winners.length,1);
    const recorded=svc.store.frames(room.rec.id,sampled,1).state;
    assert.deepEqual(recorded.storm,frame.storm);
    assert.deepEqual(recorded.tanks.map(t=>t.stormTicks),frame.tanks.map(t=>t.stormTicks));

    const replay=await client(main);
    await replay.locator('.navbtn[data-go=history]').click();
    await replay.locator('[data-replay="'+room.rec.id+'"]').click();
    const range=replay.locator('#replay-range');
    await until(async()=>Number(await range.getAttribute('max'))>=sampled,'回放应载入');
    async function seek(tick) {
      await range.evaluate((input,value)=>{input.value=String(value);input.dispatchEvent(new Event('change',{bubbles:true}));},tick);
    }
    await seek(sampled);
    await replay.waitForSelector('#replay-zone-status:visible');
    await seek(0);
    await replay.waitForSelector('#replay-zone-status',{state:'hidden'});
    assert.deepEqual(errors,[]);
  } finally {
    await browser?.close();
    await svc.close();
  }
});
