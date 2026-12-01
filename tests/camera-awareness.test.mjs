import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {existsSync,mkdirSync,writeFileSync} from 'node:fs';
import {chromium} from 'playwright-core';
import {createGame,snapshot,step} from '../engine/index.mjs';
import {startServer} from '../server/main.mjs';
import {chaseLens,project,shotHeight} from '../web/chase-camera.js';

const maze={width:640,height:448};
const sizes=[[320,280],[950,580],[1920,1040]];

test('高位跟车保留车身四周的反应空间，转身面墙和窄屏时来弹仍在画面内',()=>{
  for(const [width,height] of sizes) {
    for(const [x,y] of [[320,224],[14,14],[626,434],[626,14],[14,434]]) {
      for(let heading=0;heading<16;heading++) {
        const angle=heading*Math.PI/8;
        const lens=chaseLens({x,y,angle},width,height,maze);
        for(let bearing=0;bearing<32;bearing++) {
          const a=bearing*Math.PI/16;
          const p=project(lens,x+95*Math.cos(a),y+95*Math.sin(a),shotHeight);
          assert.ok(p && p.x>=4 && p.x<=width-4 && p.y>=4 && p.y<=height-4);
        }
        const ahead=project(lens,x+225*Math.cos(angle),y+225*Math.sin(angle),shotHeight);
        assert.ok(ahead && ahead.y>=4 && ahead.y<height/2);
      }
    }
  }
});

// 保留附近巷墙，清出四条直射通道。相机验证用的弹体通过正常开火、推进和命中产生。
function incoming(bearing) {
  const game=createGame({cols:10,rows:7,targetScore:1},[
    {id:'p1',type:'local',name:'试车员',color:'#edbe63',barrel:'#ffe3a1'},
    {id:'p2',type:'remote',name:'对手',color:'#de957c'}
  ],236);
  const [car,opponent]=game.tanks;
  Object.assign(car,{x:352,y:224,angle:.32});
  const angle=car.angle+bearing;
  Object.assign(opponent,{x:car.x+116*Math.cos(angle),y:car.y+116*Math.sin(angle),angle:angle+Math.PI});
  const walls=game.maze.walls.filter(w=>{
    const dx=car.x-Math.max(w.x1,Math.min(car.x,w.x2)),dy=car.y-Math.max(w.y1,Math.min(car.y,w.y2));
    return Math.hypot(dx,dy)>122;
  });
  game.maze={...game.maze,walls};
  const frames=[];
  for(let tick=0;tick<60 && car.alive;tick++) {
    step(game,tick===0?{p2:{fire:true}}:{});
    if(game.bullets.length)frames.push(snapshot(game));
  }
  assert.equal(car.alive,false);
  assert.ok(frames.length>=28);
  return frames;
}

test('真实画布逐帧检查来自四面的炮弹，直到判定命中前一帧都能看见弹芯',{timeout:60000},async()=>{
  const evidence='docs/evidence/1.7';
  mkdirSync(evidence,{recursive:true});
  const server=startServer({port:0,host:'127.0.0.1',dataDir:'.cache/camera-awareness'});
  await once(server.server,'listening');
  let browser;
  try {
    const bin=[process.env.ARENA_BROWSER,'C:/Program Files/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/chromium','/usr/bin/google-chrome'].find(path=>path && existsSync(path));
    browser=await chromium.launch({executablePath:bin,headless:true,args:['--no-proxy-server']});
    const page=await browser.newPage({viewport:{width:1024,height:760},deviceScaleFactor:1});
    await page.goto('http://127.0.0.1:'+server.server.address().port);
    await page.evaluate(async()=>{
      const {drawBoard}=await import('/board.js'),{tankRoles}=await import('/perspective.js');
      const {chaseLens,project,shotHeight}=await import('/chase-camera.js');
      await (await import('/board-art.js')).artworkReady;
      const board=document.createElement('div'),canvas=document.createElement('canvas');
      const c=canvas.getContext('2d',{willReadFrequently:true});
      canvas.id='shell-check';board.className='live-board';board.append(canvas);document.body.replaceChildren(board);
      window.testApproach=({width,height,frames})=>{
        board.style.cssText='width:'+width+'px;height:'+height+'px;max-width:none;max-height:none;display:grid;place-items:center';
        const roles=tankRoles(frames[0].tanks,['p1'],false);
        let visible=0,firstDistance,lastDistance,rimPixels=0;
        for(const frame of frames) {
          drawBoard(canvas,frame,roles,false,{mode:'chase',focusId:'p1',instant:true});
          const self=frame.tanks[0],b=frame.bullets[0],lens=chaseLens(self,canvas.width,canvas.height,frame.maze);
          const p=project(lens,b.x,b.y,shotHeight);
          const pix=c.getImageData(Math.round(p.x)-1,Math.round(p.y)-1,3,3).data;
          let core=false;
          for(let i=0;i<pix.length;i+=4) {
            if(pix[i]===255 && pix[i+1]===227 && pix[i+2]===161)core=true;
          }
          if(core)visible++;
          lastDistance=Math.hypot(self.x-b.x,self.y-b.y);
          firstDistance??=lastDistance;
          if(frame===frames.at(-1) && width===940) {
            const x=Math.round(p.x)-10,y=Math.round(p.y)-10;
            const lit=c.getImageData(x,y,21,21).data;
            drawBoard(canvas,{...frame,bullets:[]},roles,false,{mode:'chase',focusId:'p1',instant:true});
            const unlit=c.getImageData(x,y,21,21).data;
            for(let i=0;i<lit.length;i+=4) {
              if(Math.abs(lit[i]-56)<12 && Math.abs(lit[i+1]-47)<12 && Math.abs(lit[i+2]-33)<12 &&
                 Math.abs(lit[i]-unlit[i])+Math.abs(lit[i+1]-unlit[i+1])+Math.abs(lit[i+2]-unlit[i+2])>35)rimPixels++;
            }
            drawBoard(canvas,frame,roles,false,{mode:'chase',focusId:'p1',instant:true});
          }
        }
        return {width:canvas.width,height:canvas.height,frames:frames.length,visible,rimPixels:width===940?rimPixels:undefined,
          firstDistance:+firstDistance.toFixed(2),lastDistance:+lastDistance.toFixed(2)};
      };
    });
    const coverage=[];
    for(const [bearing,direction] of [[0,'车头'],[Math.PI/2,'右侧'],[Math.PI,'车尾'],[-Math.PI/2,'左侧']]) {
      const frames=incoming(bearing);
      for(const [width,height] of [[940,660],[340,305]]) {
        const sample=await page.evaluate(options=>window.testApproach(options),{width,height,frames});
        assert.equal(sample.visible,sample.frames,JSON.stringify({direction,...sample}));
        assert.ok(sample.firstDistance>=95 && sample.lastDistance<=16);
        if(direction==='车头' && width===940)assert.ok(sample.rimPixels>=4,'同色炮口前的弹体边缘要能区别出来');
        coverage.push({direction,...sample});
        if(direction==='车头' && width===940 || direction==='车尾' && width===340) {
          const index=direction==='车头'?frames.length-1:Math.floor(frames.length/3);
          await page.evaluate(options=>window.testApproach(options),{width,height,frames:[frames[index]]});
          await page.locator('#shell-check').screenshot({path:evidence+'/高位跟车-'+direction+'来弹.png'});
        }
      }
    }
    // 在地图中央量到画面边缘；距离使用与裁判相同的地图单位。
    const car={x:320,y:224,angle:0},lens=chaseLens(car,940,660,maze);
    const reaches={};
    for(const [name,bearing] of [['front',0],['right',Math.PI/2],['rear',Math.PI],['left',-Math.PI/2]]) {
      let distance=0;
      for(;distance<1000;distance++){
        const p=project(lens,car.x+distance*Math.cos(bearing),car.y+distance*Math.sin(bearing),shotHeight);
        if(!p || p.x<0 || p.y<0 || p.x>lens.width || p.y>lens.height)break;
      }
      reaches[name]=distance-1;
    }
    writeFileSync(evidence+'/跟车来弹实测.json',JSON.stringify({browser:browser.version(),
      tiltDegrees:Math.round(Math.asin(lens.sinTilt)*180/Math.PI),eyeHeight:+(lens.distance*lens.sinTilt).toFixed(2),
      shotVisibilityFromCenter:reaches,coverage},null,2)+'\n');
  } finally {await browser?.close();await server.close();}
});
