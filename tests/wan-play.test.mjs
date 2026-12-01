import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {existsSync,mkdirSync,mkdtempSync,writeFileSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import {resolve,join} from 'node:path';
import {pathToFileURL} from 'node:url';
import {chromium} from 'playwright-core';
import {network,startTestRelay} from './wan-relay.mjs';

const baseline=process.env.ARENA_WAN_REFERENCE;
const {startServer}=await import(baseline?pathToFileURL(join(resolve(baseline),'server/main.mjs')):new URL('../server/main.mjs',import.meta.url));
const button=(page,act)=>page.locator('[data-act="'+act+'"]:visible').first();
const rounded=x=>Math.round(x*10)/10;
const median=samples=>{const n=samples.length,s=[...samples].sort((a,b)=>a-b);return (s[(n-1)>>1]+s[n>>1])/2;};
async function until(check,message,ms=7000) {
  const end=performance.now()+ms;
  while(performance.now()<end){const value=await check();if(value)return value;await delay(25);}
  throw Error('等待超时：'+message);
}

// 从实际 2D 战场画布上读取坦克贴图中心和朝向、实弹芯的绘图坐标。此探针只旁听原有绘图调用。
function watchCanvas() {
  const watched=window.wan={poses:[],counts:[0,0],bulletCount:0,probe:null};
  let seat=0;
  const original=CanvasRenderingContext2D.prototype.drawImage,fill=CanvasRenderingContext2D.prototype.fill;
  function pose(c) {
    const m=c.getTransform(),scale=Math.hypot(m.a,m.b);
    return {x:m.e/scale-12,y:m.f/scale-12,angle:Math.atan2(m.b,m.a)};
  }
  CanvasRenderingContext2D.prototype.drawImage=function(...args) {
    const result=original.apply(this,args);
    if(this.canvas.id!=='game-board')return result;
    if(args.length===3 && args[1]===0 && args[2]===0)seat=0;
    if(args[1]===-20 && args[2]===-20 && args[3]===40 && args[4]===40) {
      const p=pose(this);watched.poses[seat]=p;watched.counts[seat]++;
      const test=watched.probe;
      if(seat===1 && test?.start!=null && test.elapsed==null){
        const deltaAngle=Math.abs(Math.atan2(Math.sin(p.angle-test.base.angle),Math.cos(p.angle-test.base.angle)));
        const moved=Math.hypot(p.x-test.base.x,p.y-test.base.y);
        if(test.turn?deltaAngle>.014:moved>.38)test.elapsed=performance.now()-test.start;
      }
      seat++;
    }
    return result;
  };
  CanvasRenderingContext2D.prototype.fill=function(...args){
    const result=fill.apply(this,args);
    if(this.canvas.id==='game-board' && this.fillStyle==='#ffe4ac' && watched.fire?.start!=null && watched.fire.elapsed==null)
      watched.fire.elapsed=performance.now()-watched.fire.start;
    if(this.canvas.id==='game-board' && this.fillStyle==='#ffe3a1') {
      const p=pose(this);
      if(!watched.bullet || Math.hypot(watched.bullet.x-p.x,watched.bullet.y-p.y)>.38)watched.bulletCount++;
      watched.bullet=p;
    }
    return result;
  };
  window.addEventListener('keydown',e=>{
    if(e.code==='Space' && watched.fire && !e.repeat && watched.fire.start==null)watched.fire.start=performance.now();
    const p=watched.probe;
    if(p && !e.repeat && e.key===p.key && p.start==null) {
      p.base={...watched.poses[1]};p.start=performance.now();
    }
  },true);
}
function trafficSince(relay,start,from) {
  const elapsed=performance.now()-from;
  const frames=relay.traffic.slice(start).filter(m=>m.type==='state'||m.type==='delta');
  const bytes=frames.reduce((sum,m)=>sum+m.bytes,0);
  return {messages:frames.length,bytes,bytesPerSecond:rounded(bytes*1000/elapsed)};
}
async function settled(page,index,tank) {
  await until(()=>page.evaluate(({index,x,y,angle})=>{
    const p=window.wan.poses[index];
    return p && Math.hypot(p.x-x,p.y-y)<.65 &&
      Math.abs(Math.atan2(Math.sin(p.angle-angle),Math.cos(p.angle-angle)))<.022;
  },{index,x:tank.x,y:tank.y,angle:tank.angle}),'战场绘图收敛至裁判');
}

test('异地专属入口双浏览器：受限链路上的驾驶首帧、断流恢复、重连和同场击毁', {timeout:65000},async()=>{
  const exe=[process.env.ARENA_BROWSER,'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/google-chrome','/usr/bin/chromium'].find(p=>p&&existsSync(p));
  const data='.cache/wan-play';mkdirSync(data,{recursive:true});
  let gateway,relay,browser;
  const svc=startServer({port:0,host:'127.0.0.1',dataDir:mkdtempSync(join(data,'run-')),
    tunnelProvider:async opts=>{gateway=opts.port;return {provider:'受控链路',url:'https://wan.invalid',close:async()=>{}};}});
  await once(svc.server,'listening');
  const errors=[],origin='http://127.0.0.1:'+svc.server.address().port;
  const checks={version:(await(await fetch(origin+'/api/info')).json()).release,browser:null,network,
    measurement:'两独立浏览器页面，访客经过专属网关。时延为真实 DOM 按键至战场首个可辨姿态的绘图时间。空场带宽连续取样三秒，驾驶带宽覆盖六次按键与松开，均统计下行游戏状态消息的应用负载，不含握手及帧头。单发炮口延迟为固定靶位的空格至第一帧炮口火光。',
    samples:[]};
  try {
    browser=await chromium.launch({executablePath:exe,headless:true,args:['--no-proxy-server','--disable-background-timer-throttling','--disable-renderer-backgrounding']});
    checks.browser=browser.version();
    const host=await browser.newPage({viewport:{width:1152,height:800}}),guest=await browser.newPage({viewport:{width:1152,height:800}});
    for(const p of [host,guest])p.on('pageerror',e=>errors.push(e.message));
    // 模拟两端无法建立 UDP 直连的线路，确保游戏流量都经过受控的异地中继。
    for(const p of [host,guest])await p.addInitScript(()=>{Object.defineProperty(window,'RTCPeerConnection',{value:undefined,configurable:true});});
    await guest.addInitScript(watchCanvas);
    await host.goto(origin);await button(host,'mode-online').click();
    const form=host.locator('#config-form');
    await form.locator('[name="seed"]').fill('317');
    await form.locator('[name="selfDamage"]').uncheck();await form.locator('[name="targetScore"]').fill('1');
    await form.locator('[data-test="create-room"]').click();
    const code=(await host.locator('#room-code').innerText()).trim(),room=svc.rooms.rooms.get(code);
    await host.locator('[data-internet-action="open"]').click();await until(()=>gateway,'异地专用入口');
    relay=await startTestRelay(gateway);await guest.goto(relay.origin+'/?room='+code);
    await guest.locator('#join-form [type=submit]').click();await button(guest,'ready').click();
    await until(()=>svc.rooms.view(room).seats[1].ready,'访客确认参与');await button(host,'start').click();
    await until(()=>room.game?.tick>4 && !room.countdownTicks,'实际开始');
    const g=room.game,[enemy,me]=g.tanks;
    // 两车相距数格且均在真实格心。先让首帧稳定，避免初始贴墙妨碍正反方向的计时。
    Object.assign(me,{x:224,y:224,angle:0});Object.assign(enemy,{x:96,y:96,angle:0});
    await settled(guest,1,me);await delay(120);
    const from=performance.now(),start=relay.traffic.length;
    await delay(3000);
    checks.idleTraffic=trafficSince(relay,start,from);
    assert.ok(checks.idleTraffic.messages>=20);
    if(!baseline)assert.ok(checks.idleTraffic.bytesPerSecond<20*1024,'静止状态应只传变化字段');
    const movingAt=performance.now(),movingMark=relay.traffic.length;
    for(const key of ['w','s','d','a','w','s']) {
      await guest.evaluate(key=>{window.wan.probe={key,turn:key==='d'||key==='a'};},key);
      await guest.keyboard.down(key);await delay(170);await guest.keyboard.up(key);
      const elapsed=await until(()=>guest.evaluate(()=>window.wan.probe.elapsed),'按键后可见姿态变化');
      checks.samples.push({key,ms:rounded(elapsed)});
      await delay(360);await settled(guest,1,me);
    }
    checks.drivingTraffic=trafficSince(relay,movingMark,movingAt);
    if(!baseline)assert.ok(checks.drivingTraffic.bytesPerSecond<28*1024,'驾驶期间不应重复传输整张地图');
    const durations=checks.samples.map(s=>s.ms);
    checks.medianInputMs=rounded(median(durations));
    for(const [name,keys] of [['move','ws'],['turn','ad']])checks[name+'MedianMs']=rounded(median(checks.samples.filter(s=>keys.includes(s.key)).map(s=>s.ms)));
    if(!baseline)assert.ok(checks.medianInputMs<110,JSON.stringify(checks.samples));
    const bullet=await guest.evaluate(()=>window.wan.bulletCount),enemyStart=enemy.x;
    relay.stall(420);
    await host.keyboard.down('w');await host.keyboard.press('Space');await delay(380);await host.keyboard.up('w');
    await until(()=>enemy.x>enemyStart+2 && enemy.stats.shots>0,'主机位置及实弹');
    await until(()=>guest.evaluate(mark=>window.wan.bulletCount>=mark+2,bullet),'中断下行后恢复在途弹绘制');
    await settled(guest,0,enemy);checks.stallRecovered={blockMs:420,enemyAndProjectileDrawn:true};
    await button(host,'pause').click();await until(async()=>/已暂停/.test(await guest.locator('#game-meta, #field-status').allTextContents().then(v=>v.join(' '))),'访客收到暂停状态');
    const frozen=g.tick;
    await guest.keyboard.down('w');await delay(240);await guest.keyboard.up('w');
    assert.equal(g.tick,frozen);await settled(guest,1,me);
    const before=await guest.evaluate(()=>window.wan.counts[1]);
    relay.disconnect();
    await until(()=>!svc.rooms.view(room).seats[1].connected,'远端连接关闭');
    await until(()=>svc.rooms.view(room).seats[1].connected,'同一席位重新连接');
    await until(()=>guest.evaluate(n=>window.wan.counts[1]>n,before),'重连后的画布重建');
    await settled(guest,1,me);checks.resumedSeat=me.id;
    // 固定结算靶位在同一格内，两人间没有内墙；按键、命中、记分和保存均经过正常比赛逻辑。
    Object.assign(me,{x:208,y:224,angle:0});Object.assign(enemy,{x:240,y:224,angle:Math.PI});
    await button(host,'pause').click();await settled(guest,1,me);await delay(100);
    await guest.evaluate(()=>{window.wan.fire={};});await guest.keyboard.press('Space');
    checks.muzzleMs=rounded(await until(()=>guest.evaluate(()=>window.wan.fire.elapsed),'按键后炮口火光的实际绘制'));
    await until(()=>g.phase==='finished','访客按键击毁');
    for(const page of [host,guest])await until(async()=>/获胜/.test(await page.locator('#game-overlay').innerText()),'收到相同获胜结算');
    assert.deepEqual(g.winners,[me.id]);assert.equal(me.stats.kills,1);assert.equal(me.score,1);
    const scoreTexts=await Promise.all([host,guest].map(p=>p.locator('#game-overlay').innerText()));
    assert.ok(scoreTexts.every(text=>text.includes(me.name)));
    assert.equal(await guest.locator('.score-row.self > b').textContent(),'1');
    checks.final={winner:me.id,score:me.score,kills:me.stats.kills,clientsAgree:true};assert.deepEqual(errors,[]);
    if(process.env.ARENA_WAN_EVIDENCE) {
      const folder='docs/evidence/1.8';mkdirSync(folder,{recursive:true});
      writeFileSync(join(folder,baseline?'异地弱网-更新前.json':'异地弱网-更新后.json'),JSON.stringify(checks,null,2)+'\n');
    }
    console.log('异地访客操作中位耗时',checks.medianInputMs,'毫秒，空场每秒状态字节数',checks.idleTraffic.bytesPerSecond);
  }finally{await browser?.close();await relay?.close();await svc.close();}
});
