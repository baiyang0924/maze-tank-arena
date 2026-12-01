import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {existsSync, mkdirSync, writeFileSync} from 'node:fs';
import {chromium} from 'playwright-core';
import {createGame, step, snapshot} from '../engine/index.mjs';
import {MUZZLE_TRAVEL, shotOffsets, traceShell} from '../engine/shot-path.mjs';
import {spawnShots} from '../engine/weapons.mjs';
import {startServer} from '../server/main.mjs';

function scene(options={}) {
  const g=createGame({cols:4,rows:4,selfDamage:false,...options},[{id:'p1'},{id:'p2'}],103);
  g.maze={...g.maze,walls:[
    {x1:0,y1:0,x2:256,y2:0}, {x1:0,y1:256,x2:256,y2:256},
    {x1:0,y1:0,x2:0,y2:256}, {x1:256,y1:0,x2:256,y2:256},
    {x1:160,y1:0,x2:160,y2:256}
  ]};
  Object.assign(g.tanks[0],{x:56,y:90,angle:-.23});
  Object.assign(g.tanks[1],{x:212,y:235,angle:Math.PI});
  return g;
}
function near(a,b,reason) {
  assert.ok(Math.hypot(a.x-b.x,a.y-b.y)<.002,reason+' '+JSON.stringify([a,b]));
}
test('普通弹辅助线的弹芯、每一折点与终点，逐帧吻合裁判的实弹',()=>{
  for(const rules of [
    {bulletSpeed:90,bulletLife:6,maxBounces:7},
    {bulletSpeed:60,bulletLife:1,maxBounces:3},
    {bulletSpeed:370,bulletLife:4,maxBounces:0},
    {bulletSpeed:900,bulletLife:20,maxBounces:30},
  ]) {
    const g=scene(rules), t=g.tanks[0];
    const path=traceShell(g.maze,t,g.config);
    near(path[0],{x:t.x+Math.cos(t.angle)*MUZZLE_TRAVEL,y:t.y+Math.sin(t.angle)*MUZZLE_TRAVEL},'炮口');
    step(g,{p1:{fire:true}});
    const b=g.bullets[0];
    let count=0;
    do {
      const start=path[b.bounces],end=path[b.bounces+1];
      const dx=end.x-start.x,dy=end.y-start.y;
      const u=Math.max(0,Math.min(1,((b.x-start.x)*dx+(b.y-start.y)*dy)/(dx*dx+dy*dy)));
      near(b,{x:start.x+dx*u,y:start.y+dy*u},'实弹偏离当前折线');
      for(const f of g.flashes) if(f.kind==='bounce' && f.born===g.tick)
        near(f,path[++count],'实际反弹点');
      if(!g.bullets.length)break;
      step(g,{});
    } while(true);
    assert.equal(count,path.length-2);
    near(b,path.at(-1),'末次墙击或到期坐标');
  }
});

test('散射按剩余真实弹位预告零至三枚，两弹位只画两条侧线',()=>{
  for(let slots=0;slots<=3;slots++) {
    const g=scene(),t=g.tanks[0];
    Object.assign(t,{weapon:'spread',weaponAmmo:1});
    const offsets=shotOffsets('spread',slots);
    assert.equal(offsets.length,slots);
    if(slots===2) assert.deepEqual([...offsets],[-.12,.12]);
    if(!slots) continue;
    spawnShots(g,t,slots);
    const fired=[...g.bullets];
    step(g,{});
    for(const [i,b] of fired.entries()) {
      const guide=traceShell(g.maze,t,g.config,offsets[i]);
      const angle=t.angle+offsets[i],d=MUZZLE_TRAVEL+g.config.bulletSpeed/30;
      near(b,{x:t.x+d*Math.cos(angle),y:t.y+d*Math.sin(angle)},'散射实际出膛');
      near(guide[0],{x:t.x+MUZZLE_TRAVEL*Math.cos(angle),y:t.y+MUZZLE_TRAVEL*Math.sin(angle)},'散射瞄准起点');
    }
  }
});

test('炮口几乎抵墙时标记第一次接触，允许反弹则自该处返程',()=>{
  for(const limit of [0,1]) {
    const g=scene({maxBounces:limit}),t=g.tanks[0];
    Object.assign(t,{x:146,y:72,angle:0});
    const points=traceShell(g.maze,t,g.config);
    near(points[0],{x:155,y:72},'可见炮口截在墙前');
    near(points[1],points[0],'第一接触点');
    spawnShots(g,t,1);
    const b=g.bullets[0];
    do {step(g,{});} while(g.bullets.length);
    near(b,points.at(-1),'点接触或返程');
  }
});

test('两个视角逐段绘出本地弹路，静止帧首次开启立即显形，观众、远端和特殊武器保持自己的显示',
  {timeout:45000},async()=>{
  const g=scene({bulletLife:3,maxBounces:2});
  Object.assign(g.tanks[0],{x:111,y:158,angle:-.3});
  const source=snapshot(g), route=traceShell(g.maze,g.tanks[0],g.config);
  step(g,{p1:{fire:true}});
  for(let i=0;i<4;i++)step(g,{});
  const liveShot=g.bullets[0];
  assert.ok(liveShot);
  const server=startServer({port:0,host:'127.0.0.1',dataDir:'.cache/aim-path'});
  await once(server.server,'listening');
  const bin=[process.env.ARENA_BROWSER,'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/google-chrome','/usr/bin/chromium'].find(p=>p&&existsSync(p));
  let browser;
  try {
    browser=await chromium.launch({executablePath:bin,headless:true,args:['--no-proxy-server']});
    const page=await browser.newPage({viewport:{width:990,height:770},deviceScaleFactor:1});
    await page.goto('http://127.0.0.1:'+server.server.address().port);
    await page.evaluate(async({state,rules})=>{
      const {drawBoard}=await import('/board.js'),{tankRoles}=await import('/perspective.js');
      const {project,chaseLens,shotHeight}=await import('/chase-camera.js');
      await (await import('/board-art.js')).artworkReady;
      const canvas=document.createElement('canvas'),wrap=document.createElement('div');
      wrap.className='live-board';wrap.style.cssText='width:800px;height:650px;display:grid;place-items:center';
      wrap.append(canvas);document.body.replaceChildren(wrap);
      const c=canvas.getContext('2d',{willReadFrequently:true});
      window.draw=(mode,on,owners=['p1'],weapon=null,slots=3,maxBounces=rules.maxBounces,bullet=null)=>{
        const frame=structuredClone(state);
        if(bullet)frame.bullets=[bullet];
        const driver=frame.tanks.find(t=>t.id==='p1');
        driver.weapon=weapon;
        driver.bulletsInFlight=driver.ammoLimit-slots;
        drawBoard(canvas,frame,tankRoles(frame.tanks,owners,false),false,
          {mode,focusId:'p1',instant:true,aimAssist:on,rules:{...rules,maxBounces}});
      };
      window.pixels=()=>c.getImageData(0,0,canvas.width,canvas.height).data;
      window.point=(mode,point)=>{
        if(mode==='chase')return project(chaseLens(state.tanks[0],canvas.width,canvas.height,state.maze),point.x,point.y,shotHeight);
        const scale=canvas.width/(state.maze.width+24);
        return {x:(12+point.x)*scale,y:(12+point.y)*scale};
      };
      window.draw('top',false);
      window.baseline=canvas.toDataURL();
      window.draw('top',true);
    },{state:source,rules:g.config});
    await page.waitForFunction(()=>document.querySelector('canvas').toDataURL()!==window.baseline);
    const out='docs/evidence/1.7';mkdirSync(out,{recursive:true});
    const measurements={};
    for(const mode of ['top','chase']) {
      const result=await page.evaluate(({mode,route,liveShot})=>{
        const canvas=document.querySelector('canvas'),digest=()=>canvas.toDataURL();
        window.draw(mode,false); const baseline=window.pixels();
        window.draw(mode,true);const after=window.pixels();
        const hits=route.slice(1).map((end,i)=>{
          let visible=0,changed=0;
          const start=route[i];
          for(let n=8;n<=94;n++){
            const u=n/100,p=window.point(mode,{x:start.x*(1-u)+end.x*u,y:start.y*(1-u)+end.y*u});
            if(!p||p.x<1||p.x>=canvas.width-1||p.y<1||p.y>=canvas.height-1)continue;
            visible++;
            const index=4*(Math.round(p.y)*canvas.width+Math.round(p.x));
            if(after[index+1]>baseline[index+1]+12)changed++;
          }
          return {visible,changed};
        });
        function lightChange(before,lit,center) {
          const area=center?{x0:Math.floor(center.x)-3,x1:Math.ceil(center.x)+3,
            y0:Math.floor(center.y)-3,y1:Math.ceil(center.y)+3}:{x0:0,x1:canvas.width-1,y0:0,y1:canvas.height-1};
          let peak=0,contrastSum=0,areaOver16=0;
          for(let y=Math.max(0,area.y0);y<=Math.min(area.y1,canvas.height-1);y++) {
            for(let x=Math.max(0,area.x0);x<=Math.min(area.x1,canvas.width-1);x++) {
              const i=(y*canvas.width+x)*4;
              // 8 位 sRGB 上的 Rec.709 亮度分量，与同一张没有画线的画面对比。
              const change=Math.abs((lit[i]-before[i])*.2126+(lit[i+1]-before[i+1])*.7152+(lit[i+2]-before[i+2])*.0722);
              contrastSum+=change;
              if(change>16)areaOver16++;
              peak=Math.max(peak,change);
            }
          }
          return {peak:+peak.toFixed(1),contrastSum:Math.round(contrastSum),areaOver16};
        }
        const metrics={shellGuide:lightChange(baseline,after),fold:lightChange(baseline,after,window.point(mode,route[1]))};
        window.draw(mode,true,['p1'],null,3,0);
        metrics.endAtWall=lightChange(baseline,window.pixels(),window.point(mode,route[1]));
        window.draw(mode,false,['p1'],'spread',3);
        const noFan=window.pixels();
        window.draw(mode,true,['p1'],'spread',3);
        metrics.spread=lightChange(noFan,window.pixels());
        window.draw(mode,true,['p1'],null,3,undefined,liveShot);
        metrics.projectile=lightChange(after,window.pixels(),window.point(mode,liveShot));
        const gated=[];
        for(const [owners,weapon] of [[[],null],[['p1'],'missile'],[['p1'],'phase'],[['p1'],'mine'],[['p1'],'rail']]) {
          window.draw(mode,false,owners,weapon);const before=window.pixels();
          window.draw(mode,true,owners,weapon);const after=window.pixels();
          let changed=0;
          for(let i=0;i<before.length;i+=4)if(Math.abs(before[i+1]-after[i+1])>5)changed++;
          gated.push(changed);
        }
        // 若错误地给远端车也画线，下列两幅图将相同。
        window.draw(mode,true,['p1']); const one=digest();
        window.draw(mode,true,['p1','p2']);const both=digest();
        window.draw(mode,true,['p1']);
        return {hits,gated,different:one!==both,metrics};
      },{mode,route,liveShot});
      measurements[mode]=result.metrics;
      const {shellGuide,spread,fold,endAtWall,projectile}=result.metrics;
      assert.ok(shellGuide.peak<125 && spread.peak<115,'辅助线亮度 '+JSON.stringify(result.metrics));
      assert.ok(projectile.peak>1.3*shellGuide.peak,'实弹在虚线上保持更高对比');
      for(const mark of [fold,endAtWall])
        assert.ok(mark.peak>12 && mark.peak<110 && mark.areaOver16>0,'墙边标记 '+JSON.stringify(mark));
      assert.ok(result.hits.filter(s=>s.visible>8).length>=2,JSON.stringify(result));
      for(const part of result.hits.filter(s=>s.visible>8))
        assert.ok(part.changed>=part.visible*.18,JSON.stringify(result));
      assert.ok(result.gated.every(n=>n===0), mode+' 显示范围 '+JSON.stringify(result));
      if(mode==='top')assert.ok(result.different);
      await page.locator('canvas').screenshot({path:out+'/反弹辅助线-'+(mode==='top'?'全图':'跟车')+'.png'});
    }
    writeFileSync(out+'/瞄准线实测.json',JSON.stringify(measurements,null,2)+'\n');
    const branches=await page.evaluate(t=>{
      const canvas=document.querySelector('canvas');
      window.draw('top',false,['p1'],'spread',2,0);const before=window.pixels();
      window.draw('top',true,['p1'],'spread',2,0);const after=window.pixels();
      return [-.12,0,.12].map(offset=>{
        let hits=0;
        for(let d=19;d<39;d+=.25) {
          const angle=t.angle+offset;
          const p=window.point('top',{x:t.x+d*Math.cos(angle),y:t.y+d*Math.sin(angle)});
          // 亚像素虚线覆盖相邻像素。对最近两个像素测量开关前后的颜色差，
          // 这样在浅灰水泥与深色地砖上均可识别同一条低亮度侧线。
          const near=[[Math.floor(p.x),Math.floor(p.y)],[Math.ceil(p.x),Math.floor(p.y)],
            [Math.floor(p.x),Math.ceil(p.y)],[Math.ceil(p.x),Math.ceil(p.y)]]
            .sort(([ax,ay],[bx,by])=>(ax-p.x)**2+(ay-p.y)**2-(bx-p.x)**2-(by-p.y)**2).slice(0,2);
          if(near.some(([x,y])=>{
            const i=4*(y*canvas.width+x);
            return Math.abs(after[i]-before[i])+Math.abs(after[i+1]-before[i+1])+Math.abs(after[i+2]-before[i+2])>20;
          }))hits++;
        }
        return hits;
      });
    },source.tanks[0]);
    assert.ok(branches[0]>15 && branches[1]===0 && branches[2]>15,'两条侧线与空的中线 '+branches);
  } finally {await browser?.close();await server.close();}
});
