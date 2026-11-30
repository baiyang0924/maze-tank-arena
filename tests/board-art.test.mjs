import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdirSync,writeFileSync} from 'node:fs';
import {once} from 'node:events';
import path from 'node:path';
import {chromium} from 'playwright-core';
import {startServer} from '../server/main.mjs';
import {createGame,step,snapshot} from '../engine/index.mjs';
import {beamImpact,beamPath} from '../engine/weapons.mjs';
import {canStand,firstWall} from '../engine/physics.mjs';

function scenario(kind) {
  const g=createGame({cols:7,rows:5,maxSeats:8,teams:true,targetScore:1,powerups:true,selfDamage:false},
    [{team:1,name:'曙光',color:'#ecc878'},{team:1,name:'青岚',color:'#80bbb2',skin:'scout'},
      {team:2,name:'绯焰',color:'#d68274',skin:'heavy'},{team:2,name:'余烬',color:'#9da5d4'}],2048);
  const [source,,target]=g.tanks;
  source.weapon=kind;source.weaponAmmo=1;
  let best,score=0;
  // 固定种子，选择一个能在真实迷宫中画出多段长折线的靶位，击发与受击仍由引擎执行。
  for(let i=0;i<180;i++) {
    const angle=(i+.32)*Math.PI/90;
    const route=beamPath(g.maze,{...source,angle},kind,g.config.maxBounces);
    const last=route.at(-1),start=route.at(-2);
    const x=start.x+(last.x-start.x)*.64,y=start.y+(last.y-start.y)*.64;
    if(!canStand(g.maze,x,y,g.tanks,target.id))continue;
    if(kind==='phase' && !firstWall(g.maze,source.x,source.y,x-source.x,y-source.y))continue;
    Object.assign(target,{x,y});
    const impact=beamImpact(g,{owner:source.id,team:source.team},route);
    if(impact?.victim.id!==target.id || impact.index!==route.length-1)continue;
    const lengths=route.slice(1).map((p,index)=>Math.hypot(p.x-route[index].x,p.y-route[index].y));
    const quality=Math.min(...lengths)*3+lengths.reduce((a,b)=>a+b,0);
    if(quality>score){score=quality;best={angle,x,y};}
  }
  assert.ok(best,'找到合规发射角及靶位');
  source.angle=best.angle;Object.assign(target,{x:best.x,y:best.y});
  const supplies=['shield','rapid','rail','phase','mine','missile','spread'];
  for(let i=0;i<g.maze.rows*g.maze.cols && supplies.length;i++) {
    const cell=(i*11+16)%(g.maze.rows*g.maze.cols);
    const x=(cell%g.maze.cols+.5)*64,y=(Math.floor(cell/g.maze.cols)+.5)*64;
    if(g.tanks.some(t=>Math.hypot(t.x-x,t.y-y)<31))continue;
    g.items.push({type:supplies.pop(),x,y,id:g.nextObject++});
  }
  const aim=snapshot(g);
  step(g,{p1:{fire:true}});const warning=snapshot(g);
  while(!g.flashes.some(f=>f.kind===kind) && g.tick<25)step(g);
  assert.equal(target.alive,false);
  step(g);step(g);
  return {aim,warning,fire:snapshot(g)};
}

test('三段折射和相位光束在装填、蓄能及实际命中时逐段可见，重画同一帧像素一致',{timeout:30000},async()=>{
  const phases={rail:scenario('rail'),phase:scenario('phase')};
  const svc=startServer({port:0,host:'127.0.0.1',dataDir:'.cache/board-art'});
  await once(svc.server,'listening');
  let browser;
  try {
    const bin=[process.env.ARENA_BROWSER,'C:/Program Files/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/chromium','/usr/bin/google-chrome'].find(p=>p&&existsSync(p));
    browser=await chromium.launch({executablePath:bin,headless:true,args:['--no-proxy-server']});
    const page=await browser.newPage({viewport:{width:1080,height:860},deviceScaleFactor:1});
    await page.goto('http://127.0.0.1:'+svc.server.address().port);
    await page.evaluate(async()=>{
      const [{drawBoard},{tankRoles}]=await Promise.all([import('/board.js'),import('/perspective.js')]);
      const parent=document.createElement('div'), canvas=document.createElement('canvas');
      parent.className='live-board';parent.style.cssText='width:1020px;height:760px;background:#10191e;display:grid;place-items:center;';
      canvas.id='render-proof';canvas.getContext('2d',{willReadFrequently:true});parent.append(canvas);document.body.replaceChildren(parent);
      window.paint=s=>drawBoard(canvas,s,tankRoles(s.tanks,['p1'],true));
      window.segmentPixels=(s,kind,stage)=>{
        const context=canvas.getContext('2d'), pixels=()=>context.getImageData(0,0,canvas.width,canvas.height).data;
        const base=structuredClone(s);
        for(const t of base.tanks)delete t.aimPath;
        base.bullets=base.bullets.filter(b=>b.kind!==kind);base.flashes=base.flashes.filter(f=>f.kind!==kind);
        window.paint(base);const clear=pixels();
        window.paint(s);const lit=pixels(), matrix=context.getTransform();
        window.paint(s);const second=pixels();
        if(lit.some((v,i)=>v!==second[i]))throw Error('相同逻辑帧画面变化');
        const points=stage==='aim'?s.tanks[0].aimPath:stage==='warning'?s.bullets.find(b=>b.kind===kind).path:s.flashes.find(f=>f.kind===kind).path;
        return points.slice(1).map((p,i)=>{
          let count=0;
          for(let n=10;n<90;n++){
            const t=n/100, pos=new DOMPoint(points[i].x*(1-t)+p.x*t,points[i].y*(1-t)+p.y*t).matrixTransform(matrix);
            const index=(Math.round(pos.y)*canvas.width+Math.round(pos.x))*4;
            if(Math.max(...[0,1,2].map(k=>Math.abs(lit[index+k]-clear[index+k])))>8)count++;
          }
          return count;
        });
      };
    });
    await page.evaluate(s=>window.paint(s),phases.rail.aim);
    await page.waitForFunction(async()=>{const a=await import('/board-art.js');await a.artworkReady;return a.textureReady();});
    const out='docs/evidence/1.6';mkdirSync(out,{recursive:true});
    const measures={};
    for(const [kind,states] of Object.entries(phases)) {
      measures[kind]={};
      for(const [stage,state] of Object.entries(states)){
        const hits=await page.evaluate(({state,kind,stage})=>window.segmentPixels(state,kind,stage),{state,kind,stage});
        assert.equal(hits.length,kind==='rail'?4:1);
        assert.ok(hits.every(n=>n>9),kind+' '+stage+' 每段都应出现可见像素：'+hits);
        measures[kind][stage]=hits;
        if(stage==='fire' || stage==='aim' && kind==='rail')
          await page.locator('#render-proof').screenshot({path:path.join(out,(kind==='rail'?'电磁':'相位')+(stage==='aim'?'预瞄':'命中')+'.png')});
      }
    }
    writeFileSync(path.join(out,'逐段渲染像素.json'),JSON.stringify(measures,null,2)+'\n');
  } finally {await browser?.close();await svc.close();}
});
