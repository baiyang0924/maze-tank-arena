import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdirSync,writeFileSync} from 'node:fs';
import {once} from 'node:events';
import path from 'node:path';
import {chromium} from 'playwright-core';
import {createGame,step,snapshot} from '../engine/index.mjs';
import {startServer} from '../server/main.mjs';

function flight() {
  const g=createGame({cols:4,rows:4,bulletSpeed:180,maxBounces:0,bulletLife:2,selfDamage:false},
    [{id:'p1',type:'local'},{id:'p2',type:'local'}],41);
  // 固定一条有障碍遮挡敌车的试音走廊；开火、飞行和结束均由正式引擎推进。
  g.maze={...g.maze,walls:[{x1:236,y1:0,x2:236,y2:256}]};
  Object.assign(g.tanks[0],{x:30,y:100,angle:0,weapon:'missile',weaponAmmo:1});
  Object.assign(g.tanks[1],{x:252,y:100});
  const frames=[snapshot(g)];
  do {
    step(g,g.tick===0?{p1:{fire:true}}:{});
    frames.push(snapshot(g));
  } while(g.bullets.length);
  assert.equal(frames.at(-1).events.find(e=>e.type==='missileBurst')?.reason,'wall');
  const after=[];
  for(let i=1;i<=18;i++){
    step(g);
    if([5,13,18].includes(i))after.push(snapshot(g));
  }
  return {frames,after};
}
async function measureFlashes(page,states) {
  return page.evaluate(async states=>{
    const [{drawBoard},{artworkReady},{tankRoles}]=await Promise.all([
      import('/board.js'),import('/board-art.js'),import('/perspective.js')]);
    await artworkReady;
    const wrap=document.createElement('div'),canvas=document.createElement('canvas');
    wrap.className='live-board';wrap.style.cssText='width:900px;height:900px';
    wrap.append(canvas);document.body.replaceChildren(wrap);
    const ctx=canvas.getContext('2d',{willReadFrequently:true});
    const gallery=document.createElement('canvas');gallery.width=1050;gallery.height=438;
    const g=gallery.getContext('2d'),pixels={};
    g.fillStyle='#142026';g.fillRect(0,0,1050,438);
    g.font='16px "Microsoft YaHei UI",sans-serif';g.fillStyle='#e9eeea';
    ['飞行','弹头解体','火光消退','余烟','烟尘散尽'].forEach((t,i)=>g.fillText(t,i*200+94,26));
    for(const [row,mode] of ['top','chase'].entries()) {
      pixels[mode]=[];
      let cx,cy;
      for(const [column,state] of states.entries()) {
        const roles=tankRoles(state.tanks,['p1'],false),camera={mode,focusId:'p1',instant:true};
        const clear={...state,bullets:[],flashes:state.flashes.filter(f=>f.kind!=='missileBurst')};
        drawBoard(canvas,clear,roles,false,camera);
        const base=ctx.getImageData(0,0,canvas.width,canvas.height).data;
        drawBoard(canvas,state,roles,false,camera);
        const seen=ctx.getImageData(0,0,canvas.width,canvas.height).data;
        let count=0,xSum=0,ySum=0;
        for(let i=0;i<base.length;i+=4) {
          if(Math.max(Math.abs(base[i]-seen[i]),Math.abs(base[i+1]-seen[i+1]),Math.abs(base[i+2]-seen[i+2]))<12)continue;
          count++;xSum+=(i/4)%canvas.width;ySum+=Math.floor(i/4/canvas.width);
        }
        pixels[mode].push(count);
        if(count && column<2){cx=xSum/count;cy=ySum/count;}
        const left=Math.min(canvas.width-195,Math.max(0,cx-97.5)),top=Math.min(canvas.height-190,Math.max(0,cy-95));
        g.drawImage(canvas,left,top,195,190,50+column*200,36+row*200,195,190);
      }
      g.save();g.fillStyle='#b9cac4';g.translate(26,143+row*200);g.rotate(-Math.PI/2);
      g.textAlign='center';g.fillText(row?'2.5D 跟车':'2D 全图',0,0);g.restore();
    }
    return {gallery:gallery.toDataURL(),pixels};
  },states);
}
function wav(rate,bytes) {
  const header=Buffer.alloc(44),n=bytes.length;
  header.write('RIFF');header.writeUInt32LE(n+36,4);header.write('WAVEfmt ',8);
  header.writeUInt32LE(16,16);header.writeUInt16LE(1,20);header.writeUInt16LE(2,22);
  header.writeUInt32LE(rate,24);header.writeUInt32LE(rate*4,28);
  header.writeUInt16LE(4,32);header.writeUInt16LE(16,34);header.write('data',36);
  header.writeUInt32LE(n,40);return Buffer.concat([header,bytes]);
}
test('浏览器真实立体声混音可分辨发射、持续推进与右侧尾爆，暂停、重连、双发和静音收声正确',{timeout:30000},async()=>{
  const bin=[process.env.ARENA_BROWSER,'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/google-chrome','/usr/bin/chromium'].find(p=>p && existsSync(p));
  const server=startServer({port:0,host:'127.0.0.1',dataDir:'.cache/rocket-audio'});
  await once(server.server,'listening');
  let browser;
  try {
    browser=await chromium.launch({executablePath:bin,headless:true,args:['--no-proxy-server']});
    const page=await browser.newPage();
    const errors=[];page.on('pageerror',e=>errors.push(e.message));
    await page.goto('http://127.0.0.1:'+server.server.address().port);
    await page.evaluate(async()=>{
      const {BattleSound}=await import('/sound.js');
      window.testSound=new BattleSound();
      document.addEventListener('pointerdown',()=>window.testSound.unlock(),{once:true});
    });
    await page.mouse.click(2,2);
    await page.waitForFunction(()=>window.testSound.ctx?.state==='running');
    const {frames,after}=flight();
    const result=await page.evaluate(async frames=>{
      const sound=window.testSound,ctx=sound.ctx,rate=ctx.sampleRate,pieces=[];
      const sleep=ms=>new Promise(ok=>setTimeout(ok,ms));
      async function until(t){while(ctx.currentTime<t)await sleep(5);}
      const source='class Tap extends AudioWorkletProcessor {process(inputs){const ch=inputs[0];'+
        'if(ch.length>1)this.port.postMessage({start:currentFrame,l:ch[0],r:ch[1]});return true;}}registerProcessor("capture-mix",Tap)';
      const url=URL.createObjectURL(new Blob([source],{type:'text/javascript'}));
      await ctx.audioWorklet.addModule(url);URL.revokeObjectURL(url);
      const tap=new AudioWorkletNode(ctx,'capture-mix',{channelCount:2,channelCountMode:'explicit'});
      tap.port.onmessage=({data})=>pieces.push(data);
      sound.master.connect(tap);tap.connect(ctx.destination);
      const began=ctx.currentTime;
      await until(began+.16);
      const started=ctx.currentTime;
      sound.update(null,frames[0],true);
      let burstAt;
      for(let i=1;i<frames.length;i++) {
        await until(started+(i-1)/30);
        sound.update(frames[i-1],frames[i],true);
        if(i===frames.length-1)burstAt=ctx.currentTime;
      }
      await until(burstAt+1.01);await sleep(45);
      sound.master.disconnect(tap);tap.disconnect();tap.port.close();
      const first=Math.round(began*rate),length=Math.ceil((burstAt+1-began)*rate);
      const left=new Float32Array(length),right=new Float32Array(length);
      for(const {start,l,r} of pieces) {
        const offset=start-first,lo=Math.max(-offset,0),hi=Math.min(l.length,length-offset);
        if(hi>lo){left.set(l.subarray(lo,hi),offset+lo);right.set(r.subarray(lo,hi),offset+lo);}
      }
      function measure(from,to) {
        const a=Math.round((from-began)*rate),b=Math.round((to-began)*rate);
        let l=0,r=0,peak=0;
        for(let i=a;i<b;i++){l+=left[i]**2;r+=right[i]**2;peak=Math.max(peak,Math.abs(left[i]),Math.abs(right[i]));}
        return {leftRms:Math.sqrt(l/(b-a)),rightRms:Math.sqrt(r/(b-a)),peak};
      }
      const measurements={launch:measure(started+.006,started+.17),motor:measure(started+.57,started+.83),
        burst:measure(burstAt+.006,burstAt+.16),tail:measure(burstAt+.20,burstAt+.38),
        ended:measure(burstAt+.80,burstAt+.98),whole:measure(began,burstAt+.99)};
      const pcm=new ArrayBuffer(length*4),view=new DataView(pcm);
      for(let i=0;i<length;i++){
        view.setInt16(i*4,Math.round(Math.max(-1,Math.min(1,left[i]))*32767),true);
        view.setInt16(i*4+2,Math.round(Math.max(-1,Math.min(1,right[i]))*32767),true);
      }
      const bytes=new Uint8Array(pcm);let raw='';
      for(let i=0;i<bytes.length;i+=8192)raw+=String.fromCharCode(...bytes.subarray(i,i+8192));
      const firstRocket=frames[1],ids=firstRocket.bullets.map(b=>b.id),second={...firstRocket.bullets[0],id:999,x:218};
      const dual={...firstRocket,bullets:[...firstRocket.bullets,second]};
      const lifecycle={};
      sound.update(null,dual,true);
      lifecycle.reconnectedMotors=[...sound.motors.keys()];
      lifecycle.reconnectedOneShots=sound.voices.size;
      sound.update(dual,firstRocket,true);lifecycle.stillFlying=[...sound.motors.keys()];
      sound.update(firstRocket,firstRocket,false);lifecycle.paused=sound.motors.size;
      sound.update(firstRocket,dual,true);lifecycle.resumed=sound.motors.size;
      sound.toggle();lifecycle.muted=sound.motors.size+sound.voices.size;
      sound.update(dual,dual,true);lifecycle.whileMuted=sound.motors.size;
      sound.toggle();sound.update(null,firstRocket,true);
      await sleep(900);lifecycle.lostConnection=sound.motors.size;
      await ctx.close();
      return {rate,pcm:btoa(raw),measurements,lifecycle,ids,seconds:length/rate,burstSeconds:burstAt-began};
    },frames);
    const {launch,motor,burst,tail,ended,whole}=result.measurements;
    assert.ok(launch.leftRms>launch.rightRms*1.35 && launch.peak>.03);
    assert.ok(motor.leftRms>.004 && motor.rightRms>.004);
    assert.ok(burst.rightRms>burst.leftRms*1.5 && burst.peak>motor.peak*1.2);
    assert.ok(tail.peak>.003 && ended.peak<.0005 && whole.peak<.98);
    assert.deepEqual(result.lifecycle,{reconnectedMotors:[...result.ids,999],reconnectedOneShots:0,
      stillFlying:result.ids,paused:0,resumed:2,muted:0,whileMuted:0,lostConnection:0});
    assert.deepEqual(errors,[]);
    const evidence=path.join('docs','evidence','1.6');mkdirSync(evidence,{recursive:true});
    const visual=await measureFlashes(page,[frames.at(-3),frames.at(-1),...after]);
    for(const pixels of Object.values(visual.pixels)) {
      assert.ok(pixels[0]>10 && pixels[1]>120 && pixels[2]>80 && pixels[3]>25);
      assert.equal(pixels[4],0);
    }
    writeFileSync(path.join(evidence,'火箭自爆逐帧.png'),Buffer.from(visual.gallery.split(',')[1],'base64'));
    const {pcm,ids,...report}=result;
    report.visualPixels=visual.pixels;
    writeFileSync(path.join(evidence,'火箭音效试听.wav'),wav(report.rate,Buffer.from(pcm,'base64')));
    writeFileSync(path.join(evidence,'火箭音效实测.json'),JSON.stringify({browser:browser.version(),...report},null,2)+'\n');
  } finally {await browser?.close();await server.close();}
});
