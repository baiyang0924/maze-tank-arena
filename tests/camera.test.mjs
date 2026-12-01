import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync, mkdirSync, writeFileSync} from 'node:fs';
import {once} from 'node:events';
import {chromium} from 'playwright-core';
import {startServer} from '../server/main.mjs';
import {createGame, snapshot} from '../engine/index.mjs';
import {chasePose, chaseLens, project, eyePoint, clipLine, nearPlane, shotHeight, wallHeight} from '../web/chase-camera.js';

const area={width:640,height:448};
test('追车镜头将驾驶方向投向屏幕上方，边线、窄屏和裁剪面的坐标保持可用',()=>{
  for(const [w,h] of [[980,700],[320,260],[1600,820]])for(const angle of [0,.63,2.7,-3.12]) {
    const pose={x:30,y:40,angle},k=chaseLens(pose,w,h,area),p=project(k,pose.x,pose.y);
    const f=project(k,pose.x+50*Math.cos(angle),pose.y+50*Math.sin(angle));
    const r=project(k,pose.x-25*Math.sin(angle),pose.y+25*Math.cos(angle));
    assert.ok(Math.abs(p.x-f.x)<1e-6 && f.y<p.y && r.x>p.x);
    assert.ok(p.y>=h*.5 && p.y<=h*.7 && f.scale<p.scale);
    assert.ok(project(k,pose.x,pose.y,shotHeight).y<project(k,pose.x,pose.y,wallHeight).y);
    const behind=eyePoint(k,pose.x-430*Math.cos(angle),pose.y-430*Math.sin(angle));
    const clipped=clipLine(k,behind,eyePoint(k,pose.x,pose.y));
    assert.equal(clipped[0].depth,nearPlane);
    assert.ok(Number.isFinite(clipped[0].x) && Number.isFinite(clipped[0].y));
    assert.equal(clipLine(k,behind,behind),null);
  }
});
test('跟车转向取最短弧，同帧暂停重画稳定，换回合和倒带立即重新锁定',()=>{
  const canvas={},s={seed:'garage',round:1,tick:30},t={id:'p1',x:70,y:90,angle:3.13};
  chasePose(canvas,s,t,500);
  Object.assign(t,{x:73,angle:-3.12});s.tick++;
  const p=chasePose(canvas,s,t,530);
  assert.ok(p.x>70 && p.x<73 && Math.abs(p.angle-3.13)<.03);
  const x=p.x,a=p.angle;
  assert.equal(chasePose(canvas,s,t,2200).x,x);assert.equal(p.angle,a);
  s.tick=3;assert.equal(chasePose(canvas,s,t,2300).x,73);
  s.round++;t.x=81;assert.equal(chasePose(canvas,s,t,2316).x,81);
});

function scene() {
  const g=createGame({cols:8,rows:6,teams:true,powerups:true},[
    {name:'星火',team:1,color:'#cdaa68',skin:'heavy',barrel:'#809694'},
    {name:'峡湾',team:1,color:'#739c98',skin:'scout',barrel:'#81918b'},
    {name:'赤岩',team:2,color:'#ba7867',skin:'heavy',barrel:'#82766b'},
    {name:'暮色',team:2,color:'#9c95b5',barrel:'#77878a'}],6821);
  const s=snapshot(g);
  const positions=[[160,160,.32],[224,224,-.69],[352,224,2.7],[352,96,2.1]];
  for(const [i,t] of s.tanks.entries())Object.assign(t,{x:positions[i][0],y:positions[i][1],angle:positions[i][2]});
  s.tick=50;
  s.items=[{type:'rail',x:225,y:158,id:4},{type:'missile',x:291,y:220,id:6}];
  s.bullets=[{kind:'shell',x:184,y:168,vx:2.3,vy:.77,id:10},{kind:'missile',x:292,y:187,vx:-1,vy:-.2,id:12}];
  return s;
}

test('真实浏览器绘制双视角、近墙弹芯、队色尾带、导轨折线、火箭尾爆和窄屏',
  {timeout:45000},async()=>{
  const s=scene(),out='docs/evidence/1.7';
  const svc=startServer({port:0,host:'127.0.0.1',dataDir:'.cache/camera-test'});
  await once(svc.server,'listening');
  let browser;
  try {
    const bin=[process.env.ARENA_BROWSER,'C:/Program Files/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/chromium','/usr/bin/google-chrome'].find(p=>p&&existsSync(p));
    browser=await chromium.launch({executablePath:bin,headless:true,args:['--no-proxy-server']});
    const page=await browser.newPage({viewport:{width:1024,height:760},deviceScaleFactor:1});
    // 独立画布使用游戏的真实样式、贴图和渲染模块，避免大厅动画及网络重连参与这个固定场景。
    await page.route('**/camera-fixture',route=>route.fulfill({contentType:'text/html; charset=utf-8',
      body:'<!doctype html><meta charset="utf-8"><link rel="stylesheet" href="/style.css"><body></body>'}));
    await page.goto('http://127.0.0.1:'+svc.server.address().port+'/camera-fixture');
    await page.evaluate(async()=>{
      const {drawBoard}=await import('/board.js'),{tankRoles}=await import('/perspective.js');
      await (await import('/board-art.js')).artworkReady;
      const parent=document.createElement('div'),canvas=document.createElement('canvas');
      parent.className='live-board';parent.style.cssText='width:960px;height:700px;display:grid;place-items:center';
      canvas.id='camera-proof';canvas.getContext('2d',{willReadFrequently:true});
      parent.append(canvas);document.body.replaceChildren(parent);
      const {chaseLens,project,shotHeight}=await import('/chase-camera.js');
      window.draw=(s,mode='chase')=>drawBoard(canvas,s,tankRoles(s.tanks,['p1'],true),false,{mode,focusId:'p1',instant:true});
      window.xy=(s,x,y,z=shotHeight)=>{
        const k=chaseLens(s.tanks[0],canvas.width,canvas.height,s.maze);
        return project(k,x,y,z);
      };
    });
    mkdirSync(out,{recursive:true});
    await page.evaluate(s=>window.draw(s),s);
    const proof=page.locator('#camera-proof');
    await proof.screenshot({path:out+'/追车-装甲与弹道.png'});
    const timing=await page.evaluate(s=>{
      const canvas=document.querySelector('#camera-proof'),c=canvas.getContext('2d');
      const rgba=()=>new Uint32Array(c.getImageData(0,0,canvas.width,canvas.height).data.buffer);
      const clean=rgba(),width=canvas.width,height=canvas.height;
      window.draw(s);
      if(canvas.width!==width || canvas.height!==height)throw Error('冻结画布尺寸发生变化');
      const repaint=rgba(),pixel=clean.findIndex((color,i)=>color!==repaint[i]);
      if(pixel>=0)throw Error('冻结画面像素发生变化 '+(pixel%width)+','+Math.floor(pixel/width)+
        ' RGBA '+clean[pixel].toString(16)+' → '+repaint[pixel].toString(16));
      window.draw(s,'top');
      const plan=rgba();
      if(canvas.width===width && canvas.height===height && clean.every((color,i)=>color===plan[i]))throw Error('视角未变化');
      window.draw(s);
      const pixels=c.getImageData(0,0,canvas.width,canvas.height).data;
      const count=(r,g,b)=>{let n=0;for(let i=0;i<pixels.length;i+=4)if(pixels[i]===r&&pixels[i+1]===g&&pixels[i+2]===b)n++;return n;};
      const roster={friendly:count(101,220,255),hostile:count(255,140,121)};
      const wall=s.maze.walls.find(w=>w.x1===w.x2 && w.x1>=128 && w.x1<=256 && w.y1>=64 && w.y1<=192);
      Object.assign(s.tanks[0],{x:wall.x1-26,y:(wall.y1+wall.y2)/2,angle:0});
      s.bullets=[{kind:'shell',x:wall.x1+3,y:s.tanks[0].y,vx:1,vy:0,id:1}];
      window.draw(s);
      const bullet=s.bullets[0],p=window.xy(s,bullet.x,bullet.y),rgb=Array.from(c.getImageData(Math.round(p.x),Math.round(p.y),1,1).data).slice(0,3);
      const samples=[];
      for(let i=0;i<45;i++) {
        s.tick++;s.tanks[0].angle=i*.035;
        const start=performance.now();window.draw(s);c.getImageData(0,0,1,1);
        samples.push(performance.now()-start);
      }
      samples.sort((a,b)=>a-b);
      return {roster,nearWallCore:rgb,width:canvas.width,height:canvas.height,
        frames:samples.length,medianMs:+samples[22].toFixed(2),p90Ms:+samples[40].toFixed(2)};
    },s);
    assert.deepEqual(timing.nearWallCore,[255,227,161]);
    assert.ok(timing.roster.friendly>=10 && timing.roster.hostile>=3,JSON.stringify(timing.roster));
    const beamState=structuredClone(s);
    const t=beamState.tanks[0];t.weapon='rail';t.aimPath=[{x:175,y:164},{x:244,y:188},{x:323,y:153}];
    const beamVisible=await page.evaluate(s=>{
      const canvas=document.querySelector('#camera-proof'),c=canvas.getContext('2d'),copy=structuredClone(s);
      delete copy.tanks[0].aimPath;
      window.draw(copy);const base=c.getImageData(0,0,canvas.width,canvas.height).data;
      window.draw(s);const lit=c.getImageData(0,0,canvas.width,canvas.height).data;
      return s.tanks[0].aimPath.slice(1).map((end,index)=>{
        let hits=0;const start=s.tanks[0].aimPath[index];
        for(let i=10;i<90;i++){const u=i/100,p=window.xy(s,start.x*(1-u)+end.x*u,start.y*(1-u)+end.y*u);
          const n=(Math.round(p.y)*canvas.width+Math.round(p.x))*4;if(Math.abs(lit[n+2]-base[n+2])>14)hits++;}
        return hits;
      });
    },beamState);
    assert.ok(beamVisible.every(count=>count>10),String(beamVisible));
    const blast=structuredClone(s);
    blast.flashes=[{kind:'missileBurst',id:93,x:216,y:179,angle:-2.9,born:blast.tick,until:blast.tick+18,reason:'expired'}];
    const heat=await page.evaluate(s=>{
      const canvas=document.querySelector('#camera-proof'),ctx=canvas.getContext('2d'),f=s.flashes[0],p=window.xy(s,f.x,f.y);
      window.draw(s);
      const data=ctx.getImageData(Math.round(p.x-12),Math.round(p.y-12),24,24).data;
      let n=0;for(let i=0;i<data.length;i+=4)if(data[i]>220 && data[i+1]>140)n++;
      return n;
    },blast);
    assert.ok(heat>20,'火箭尾爆要有亮芯');
    await proof.screenshot({path:out+'/追车-火箭尾爆.png'});
    await page.evaluate(()=>{document.querySelector('.live-board').style.width='340px';});
    await page.evaluate(s=>window.draw(s),s);
    await proof.screenshot({path:out+'/追车-窄屏.png'});
    const viewport=await proof.boundingBox();
    assert.ok(viewport.width<=340 && viewport.height>=180);
    const large=snapshot(createGame({maxSeats:16,cols:20,rows:16,teams:true},
      Array.from({length:16},(_,i)=>({name:'车'+(i+1),team:i%2+1})),1300));
    // 从地图中央看向拥挤区域，在 16 个可见/可裁剪的车体与 80 发在场炮弹下采样。
    const centerX=10*64+32,centerY=8*64+32;
    Object.assign(large.tanks[0],{x:centerX,y:centerY,angle:0});
    for(let i=1;i<16;i++){
      const t=large.tanks[i];t.x=centerX+(i%4+1)*64;t.y=centerY+(Math.floor(i/4)-2)*64;
    }
    large.bullets=large.tanks.flatMap((t,i)=>Array.from({length:5},(_,j)=>({kind:'shell',
      id:i*5+j+1,x:t.x+16+j*5,y:t.y+j*3,vx:1,vy:.4})));
    const loaded=await page.evaluate(s=>{
      const el=document.querySelector('.live-board');el.style.cssText='width:960px;height:680px;max-height:none;max-width:none';
      const canvas=document.querySelector('#camera-proof'),ctx=canvas.getContext('2d'),times=[];
      window.draw(s);
      for(let i=0;i<40;i++){
        s.tanks[0].angle=i*.02;const start=performance.now();
        window.draw(s);ctx.getImageData(0,0,1,1);
        times.push(performance.now()-start);
      }
      times.sort((a,b)=>a-b);
      return {seats:s.tanks.length,activeShells:s.bullets.length,cols:s.maze.cols,rows:s.maze.rows,width:canvas.width,height:canvas.height,
        frames:times.length,medianMs:+times[20].toFixed(2),p90Ms:+times[36].toFixed(2)};
    },large);
    assert.equal(loaded.seats,16);
    writeFileSync(out+'/追车渲染.json',JSON.stringify({headlessChromium:browser.version(),...timing,
      loaded,reflectedAimSamples:beamVisible,burstHotPixels:heat,narrowWidth:viewport.width},null,2)+'\n');
  }finally{await browser?.close();await svc.close();}
});
