import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdirSync} from 'node:fs';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {startServer} from '../server/main.mjs';

const act=(page,name)=>page.locator('[data-act="'+name+'"]:visible').first();
const tank=(frame,id)=>frame.tanks.find(t=>t.id===id);
const events=(frame,type,id)=>frame.events.filter(e=>e.type===type && e.id===id);
async function waitFor(check,description) {
  for(let i=0;i<240;i++){const value=await check();if(value)return value;await delay(20);}
  assert.fail(description);
}

// 在种子生成的原地图上找靠近场地中心的两格直道，保留客户端实际绘制和裁判使用的墙体。
function testLane({cell,cols,rows,walls}) {
  const paths=[];
  for(let row=0;row<rows;row++)for(let col=0;col<cols-1;col++){
    const seam=(col+1)*cell,y=(row+.5)*cell;
    if(!walls.some(w=>w.x1===seam && w.x2===seam && w.y1<=y && w.y2>=y))
      paths.push({x:col*cell+20,y,distance:Math.hypot(col+1-cols/2,row+.5-rows/2)});
  }
  assert.ok(paths.length,'测试地图需要一段直道');
  return paths.sort((a,b)=>a.distance-b.distance)[0];
}

// 核对数个相邻广播间的位置差，同时排除按键起步/停下时只运动了半个采样窗口的帧。
function assertSpeed(frames,id,start,end,boosted,perTick) {
  const samples=frames.filter(f=>f.tick>=start && f.tick<=end);
  let matching=0;
  for(let i=1;i<samples.length;i++) {
    const a=samples[i-1],b=samples[i],from=tank(a,id),to=tank(b,id);
    if(!!from.boost!==boosted || !!to.boost!==boosted || b.tick===a.tick)continue;
    const measured=(to.x-from.x)/(b.tick-a.tick);
    if(Math.abs(measured-perTick)<.001 && Math.abs(to.y-from.y)<.001)matching++;
  }
  assert.ok(matching>=2,'连续位置广播应显示每帧移动 '+perTick.toFixed(3)+'，符合的区段数 '+matching);
}

test('两位真人通过联机键盘验证涡轮双向速度、脉冲拦截来袭导弹和转向三连发，双方同步拾取与弹道',
  {timeout:60000},async()=>{
  const svc=startServer({port:0,host:'127.0.0.1',dataDir:'.cache/supply-live'});
  await once(svc.server,'listening');
  const origin='http://127.0.0.1:'+svc.server.address().port;
  const executablePath=[process.env.ARENA_BROWSER,'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/google-chrome','/usr/bin/chromium']
    .find(p=>p && existsSync(p));
  const errors=[];
  let browser;
  try {
    browser=await chromium.launch({executablePath,headless:true,args:[
      '--no-proxy-server','--disable-renderer-backgrounding','--disable-background-timer-throttling','--disable-backgrounding-occluded-windows']});
    async function client(suffix=''){
      const page=await browser.newPage({viewport:{width:1440,height:1000}}),frames=[];
      page.on('pageerror',e=>errors.push(e.message));
      page.on('websocket',ws=>ws.on('framereceived',({payload})=>{
        const msg=JSON.parse(payload);if(msg.type==='state')frames.push(msg.state);
      }));
      await page.goto(origin+suffix);await page.locator('#service.online').waitFor();return {page,frames};
    }
    const host=await client();
    await act(host.page,'mode-online').click();
    const form=host.page.locator('#config-form');
    await form.locator('[name="powerups"]').check();
    await form.locator('[name="powerupSeconds"]').fill('60');
    await form.locator('[name="selfDamage"]').uncheck();
    await form.locator('[name="seed"]').fill('317');
    await form.locator('[data-test="create-room"]').click();
    const code=(await host.page.locator('#room-code').innerText()).trim(),room=svc.rooms.rooms.get(code);
    const guest=await client('/?room='+code),clients=[host,guest];
    await guest.page.locator('#join-form [type="submit"]').click();
    await act(guest.page,'ready').click();await act(host.page,'start').click();
    await Promise.all(clients.map(async({page})=>{
      await act(page,'items').click();
      const guide=page.locator('.guide-items article');
      for(const [name,usage,details] of [
        ['涡轮推进器','自动生效',/5 秒.*前进和倒车.*1\.5 倍/],
        ['拦截脉冲','主动拦截',/按开火键.*80 单位.*墙.*追踪导弹/],
        ['三连发炮','一次三连发',/按一次开火键.*三发.*0\.13 秒.*转向/]]) {
        const card=guide.filter({has:page.getByRole('heading',{name,exact:true})});
        assert.match(await card.locator('small').innerText(),new RegExp(usage));
        assert.match(await card.locator('p').innerText(),details);
      }
      await page.click('#modal-close');
    }));
    await waitFor(()=>room.game?.tick>2 && !room.countdownTicks,'双人比赛开始');
    const g=room.game,[me,other]=g.tanks,lane=testLane(g.maze);
    const drop=(kind,t,dx=0)=>{const id=g.nextObject++;g.items.push({id,type:kind,x:t.x+dx,y:t.y});return id;};
    async function sharedFrame(match,description){
      const [a,b]=await Promise.all(clients.map(c=>waitFor(()=>c.frames.find(match),description)));
      assert.equal(a.tick,b.tick,description+'应在同一帧');
      assert.deepEqual(a.events,b.events);assert.deepEqual(a.bullets,b.bullets);assert.deepEqual(a.tanks,b.tanks);
      return a;
    }
    const picked=(id,owner)=>sharedFrame(f=>events(f,'pickup',owner.id).some(e=>e.itemId===id),'双方收到真实拾取');
    async function hostHud(selector,pattern) {
      await Promise.all(clients.map(({page},i)=>waitFor(async()=>{
        const el=page.locator('.score-row.'+(i?'enemy':'self')+' '+selector).first();
        return await el.count() && pattern.test(await el.innerText());
      },'双方显示房主状态 '+pattern)));
    }

    Object.assign(me,{x:lane.x,y:lane.y,angle:0});
    Object.assign(other,{x:32,y:32,angle:Math.PI});
    const boost=drop('boost',me,52),start=g.tick;
    await host.page.keyboard.down('w');
    try {
      const pick=await picked(boost,me);
      assert.equal(tank(pick,me.id).boost,150);
      await waitFor(()=>me.x>lane.x+67,'驶过推进器后持续加速');
    } finally {await host.page.keyboard.up('w');}
    await hostHud('.fx-chip.boost',/涡轮.*秒/);
    const reverse=g.tick;
    await host.page.keyboard.down('s');
    try {await waitFor(()=>me.x<lane.x+36,'真实倒车按键生效');}
    finally {await host.page.keyboard.up('s');}
    const end=g.tick+2;
    await sharedFrame(f=>f.tick>=end,'两端收到倒车后的坐标');
    for(const {frames} of clients) {
      const normal=g.config.tankSpeed/30;
      assertSpeed(frames,me.id,start,reverse,false,normal);
      assertSpeed(frames,me.id,start,reverse,true,normal*1.5);
      assertSpeed(frames,me.id,reverse,end,true,-normal*1.5);
    }

    // 布置对射位置和待拾取的地面武器。按键、武器弹体及其消除全部由真实房间处理。
    Object.assign(me,{x:lane.x,y:lane.y,angle:0});
    Object.assign(other,{x:lane.x+88,y:lane.y,angle:Math.PI});
    const pulse=drop('pulse',me),missile=drop('missile',other);
    await Promise.all([picked(pulse,me),picked(missile,other)]);
    await hostHud('.loadout',/拦截脉冲/);
    await guest.page.keyboard.press('Space');
    const incoming=await sharedFrame(f=>events(f,'shot',other.id).some(e=>e.kind==='missile'),'客方真实导弹射出');
    const rocket=incoming.bullets.find(b=>b.owner===other.id && b.kind==='missile');
    assert.ok(rocket);
    await host.page.keyboard.press('Space');
    const intercepted=await sharedFrame(f=>events(f,'pulse',me.id).length,'房主真实脉冲开火');
    assert.equal(events(intercepted,'pulse',me.id)[0].removed,1);
    assert.ok(!intercepted.bullets.some(b=>b.id===rocket.id));
    assert.ok(intercepted.events.some(e=>e.type==='missileBurst' && e.reason==='intercepted' && e.projectileId===rocket.id));
    assert.ok(intercepted.flashes.some(f=>f.kind==='pulse' && f.tankId===me.id));
    assert.ok(intercepted.tanks.every(t=>t.alive && t.score===0));
    assert.equal(tank(intercepted,me.id).weapon,null);
    await Promise.all(clients.map(({page})=>waitFor(async()=>/清除 1 枚来弹/.test(await page.locator('#supply-feed').innerText()),'双方收到拦截结果')));
    const evidence='docs/evidence/1.7';mkdirSync(evidence,{recursive:true});
    await host.page.screenshot({path:evidence+'/双端实战-拦截客方导弹.png'});

    Object.assign(other,{x:32,y:32});
    const burst=await picked(drop('burst',me),me);
    assert.equal(tank(burst,me.id).weaponAmmo,3);
    await hostHud('.loadout',/三连发炮/);
    await waitFor(()=>!me.cooldown,'等待脉冲后装填');
    await host.page.keyboard.down('d');
    try {
      await host.page.keyboard.press('Space');
      await waitFor(()=>clients.every(c=>c.frames.filter(f=>events(f,'shot',me.id).some(e=>e.kind==='burst')).length===3),'一次开火在两端产生三发');
    } finally {await host.page.keyboard.up('d');}
    const shots=clients.map(c=>c.frames.filter(f=>events(f,'shot',me.id).some(e=>e.kind==='burst')));
    assert.deepEqual(shots[0],shots[1]);
    const [first,second,third]=shots[0];
    assert.deepEqual([second.tick-first.tick,third.tick-second.tick],[4,4]);
    const headings=shots[0].map((s,i)=>{
      const rounds=s.bullets.filter(b=>b.owner===me.id && b.kind==='burst').sort((a,b)=>b.id-a.id);
      assert.equal(rounds.length,i+1);
      assert.equal(tank(s,me.id).weaponAmmo,2-i);
      return Math.atan2(rounds[0].vy,rounds[0].vx);
    });
    assert.ok(headings[1]-headings[0]>.2 && headings[2]-headings[1]>.2,'后两发跟随真实转向按键');
    assert.equal(tank(third,me.id).weapon,null);
    assert.deepEqual(errors,[]);
  } finally {await browser?.close();await svc.close();}
});
