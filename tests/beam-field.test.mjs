import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdirSync,writeFileSync,existsSync} from 'node:fs';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {startServer} from '../server/main.mjs';
import {beamPath,beamImpact} from '../engine/weapons.mjs';
import {canStand} from '../engine/physics.mjs';

async function wait(check,description) {
  for(let i=0;i<200;i++) {const result=await check();if(result)return result;await delay(25);}
  throw Error('等待超时：'+description);
}

// 从真实种子地图找一段足够长的折线，将第二辆坦克置于第一折之后。后续动作都走普通联网入口。
function bankScene(g) {
  const m=g.maze,[own,opponent]=g.tanks;let best=null;
  for(let y=1;y<m.rows-1;y++)for(let x=1;x<m.cols-1;x++)for(const angle of [.31,.59,.84,-.45,1.17,2.43]) {
    const pose={x:(x+.5)*m.cell,y:(y+.5)*m.cell,angle};
    const points=beamPath(m,pose,'rail',3),[a,b,c]=points;
    const target={x:b.x+(c.x-b.x)*.64,y:b.y+(c.y-b.y)*.64};
    if(!canStand(m,target.x,target.y) || Math.hypot(pose.x-target.x,pose.y-target.y)<65)continue;
    const victim={...opponent,...target},source={...own,...pose},shot={owner:own.id,team:own.team,bounces:0};
    if(beamImpact({...g,tanks:[source,victim]},shot,points)?.index!==2)continue;
    const length=Math.hypot(b.x-a.x,b.y-a.y)+Math.hypot(c.x-b.x,c.y-b.y);
    if(!best || length>best.length)best={pose,target,length};
  }
  assert.ok(best);return best;
}

test('同房两端看见转动的折射预瞄、锁定和命中，穿墙脉冲穿过内墙击中持盾玩家', {timeout:45000},async()=>{
  const bin=[process.env.ARENA_BROWSER,'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/google-chrome','/usr/bin/chromium'].find(p=>p && existsSync(p));
  const svc=startServer({host:'127.0.0.1',port:0,dataDir:'.cache/beam-field'});
  await once(svc.server,'listening');const errors=[];
  let browser;
  try {
    browser=await chromium.launch({executablePath:bin,headless:true,args:['--no-proxy-server','--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows']});
    const url='http://127.0.0.1:'+svc.server.address().port;
    async function client(suffix=''){
      const page=await browser.newPage({viewport:{width:1440,height:900}}),states=[];
      page.on('pageerror',e=>errors.push(e.message));
      page.on('websocket',ws=>ws.on('framereceived',raw=>{
        const m=JSON.parse(raw.payload);if(m.type==='state')states.push(m.state);
      }));
      await page.goto(url+suffix);await page.waitForSelector('#service.online');
      return {page,states,last:()=>states.at(-1)};
    }
    const h=await client(),host=h.page;
    await host.click('[data-act=mode-online]');await host.fill('[name=seed]','317');
    await host.check('[name=powerups]');await host.uncheck('[name=selfDamage]');
    await host.click('[data-test=create-room]');await host.waitForSelector('#room-code');
    const code=(await host.locator('#room-code').innerText()).trim();
    const v=await client('?room='+code);
    await v.page.locator('#join-form [type=submit]').click();
    await v.page.click('[data-act=ready]');await host.click('[data-act=start]');
    const r=svc.rooms.rooms.get(code);await wait(()=>r.game && !r.countdownTicks && r.game.tick>1,'倒数');
    const g=r.game,[me,enemy]=g.tanks,evidence='docs/evidence/1.6';mkdirSync(evidence,{recursive:true});
    const {pose,target}=bankScene(g);Object.assign(me,pose);Object.assign(enemy,target,{shield:true});
    function equip(kind){g.items.push({type:kind,id:g.nextObject++,x:me.x,y:me.y});}
    const aim=client=>client.last()?.tanks[0].aimPath;
    equip('rail');await wait(()=>aim(h)?.length===5 && aim(v)?.length===5,'两端显示完整电磁折线');
    const original=aim(h);assert.deepEqual(aim(v),original);
    await host.keyboard.press('d');await wait(()=>aim(h)?.length===5 && JSON.stringify(aim(h))!==JSON.stringify(original),'转向带动准线');
    // 回到测试选定的瞄点，锁线后使用真实键盘转动炮口。
    Object.assign(me,pose);
    await wait(()=>JSON.stringify(aim(h))===JSON.stringify(original),'恢复折射瞄点');
    await host.screenshot({path:evidence+'/电磁炮折射预瞄.png'});
    const from=g.tick;
    await host.keyboard.press('Space');await wait(()=>h.last().bullets.some(b=>b.kind==='rail'),'开火锁线');
    await host.keyboard.down('a');await delay(145);await host.keyboard.up('a');
    const locked=h.states.filter(s=>s.tick>from).flatMap(s=>s.bullets.filter(b=>b.kind==='rail'));
    assert.ok(locked.length>=2);assert.ok(locked.every(b=>JSON.stringify(b.path)===JSON.stringify(original)));
    const railEnd=await wait(()=>h.states.find(s=>s.tick>from && s.events.some(e=>e.type==='shield' && e.id===enemy.id)),'折射打中对手护盾');
    const remoteEnd=await wait(()=>v.states.find(s=>s.tick===railEnd.tick),'远端同帧收到命中');
    assert.deepEqual(remoteEnd.flashes,railEnd.flashes);
    const rail=railEnd.flashes.find(f=>f.kind==='rail');assert.ok(rail.path.length>=3);
    assert.deepEqual(rail.path[1],original[1]);
    const m=g.maze, wall=m.walls.find(w=>w.x1===w.x2 && w.x1>=m.cell*2 && w.x1<m.width-m.cell &&
      Math.min(w.y1,w.y2)>=m.cell && Math.min(w.y1,w.y2)<m.height-m.cell);
    assert.ok(wall);const y=(wall.y1+wall.y2)/2;
    Object.assign(me,{x:wall.x1-32,y,angle:0});Object.assign(enemy,{x:wall.x1+32,y,shield:true});
    equip('phase');await wait(()=>aim(h)?.length===2 && aim(v)?.length===2,'两端显示穿墙直线');
    const straight=aim(h);assert.deepEqual(straight,aim(v));assert.ok(straight[0].x<wall.x1 && straight[1].x>wall.x1);
    await host.keyboard.press('Space');await wait(()=>h.last().bullets.some(b=>b.kind==='phase'),'穿墙预警');
    await host.screenshot({path:evidence+'/穿墙脉冲锁定.png'});
    const phaseEnd=await wait(()=>h.states.find(s=>s.flashes.some(f=>f.kind==='phase') && s.events.some(e=>e.type==='shield')),'光束穿墙命中');
    const phase=phaseEnd.flashes.find(f=>f.kind==='phase');assert.ok(phase.path.at(-1).x>wall.x1);
    await wait(()=>v.states.some(s=>s.tick===phaseEnd.tick && !s.tanks[1].shield),'远端结算');
    assert.deepEqual(errors,[]);writeFileSync(evidence+'/折射与穿墙双端.json',JSON.stringify({
      browser:browser.version(),clients:2,seed:g.seed,preview:original,lockedSamples:locked.length,
      railImpact:rail.path,internalWallX:wall.x1,phaseImpact:phase.path,errors
    },null,2)+'\n');
  } finally {await browser?.close();await svc.close();}
});
