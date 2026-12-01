import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdirSync,writeFileSync} from 'node:fs';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import path from 'node:path';
import {chromium} from 'playwright-core';
import {startServer} from '../server/main.mjs';
import {supplies} from '../web/supplies.js';

async function until(check) {
  for(let i=0;i<180;i++) {if(await check())return;await delay(30);}
  throw Error('等待实战反馈超时');
}
test('浏览器实战逐件试射五款武器、连续布完一包雷，音频混音器输出真实波形，静音跨刷新保留', {timeout:50000},async()=>{
  const bin=[process.env.ARENA_BROWSER,'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/google-chrome','/usr/bin/chromium']
    .find(p=>p && existsSync(p));
  const svc=startServer({port:0,host:'127.0.0.1',dataDir:'.cache/battle-feedback'});
  await once(svc.server,'listening');
  let browser;const errors=[],fired=[],audio={},minePositions=[];
  try {
    browser=await chromium.launch({executablePath:bin,headless:true,args:['--no-proxy-server']});
    const page=await browser.newPage({viewport:{width:1280,height:800}});
    page.on('pageerror',e=>errors.push(e.message));
    page.on('websocket',ws=>ws.on('framereceived',frame=>{
      const m=JSON.parse(frame.payload);
      if(m.type==='state')for(const e of m.state.events)if(e.type==='shot')fired.push(e.kind);
    }));
    await page.addInitScript(()=>{
      window.audioPeak=0; window.tones=0;
      const connect=AudioNode.prototype.connect,start=OscillatorNode.prototype.start;
      AudioNode.prototype.connect=function(target,...args){
        if(target===this.context.destination && this instanceof GainNode){
          const meter=this.context.createAnalyser();
          connect.call(meter,target);
          const values=new Float32Array(meter.fftSize);
          setInterval(()=>{meter.getFloatTimeDomainData(values);
            for(const v of values)window.audioPeak=Math.max(window.audioPeak,Math.abs(v));},8);
          return connect.call(this,meter);
        }
        return connect.call(this,target,...args);
      };
      OscillatorNode.prototype.start=function(...args){window.tones++;return start.apply(this,args);};
    });
    await page.goto('http://127.0.0.1:'+svc.server.address().port);
    await page.click('[data-act=mode-local]');
    await page.check('[name=powerups]');await page.uncheck('[name=selfDamage]');
    await page.click('[data-test=create-room]');await page.click('[data-act=start]');
    const r=[...svc.rooms.rooms.values()][0];
    await until(()=>r.game && r.countdownTicks===0 && r.game.tick>2);
    // 本测只固定补给位置和敌方站位，拾取、按键、发射、音效均走正常房间协议。
    const g=r.game,me=g.tanks[0];Object.assign(me,{x:50,y:50,angle:0});
    Object.assign(g.tanks[1],{x:450,y:300});
    g.maze={cols:10,rows:7,width:640,height:448,cell:64,walls:[
      {x1:256,y1:0,x2:256,y2:448},{x1:0,y1:0,x2:640,y2:0},{x1:0,y1:448,x2:640,y2:448},
      {x1:0,y1:0,x2:0,y2:448},{x1:640,y1:0,x2:640,y2:448}]};
    const evidence=path.join('docs','evidence','1.7');mkdirSync(evidence,{recursive:true});
    await page.click('[data-act=items]');
    assert.equal(await page.locator('.guide-items article').count(),Object.keys(supplies).length);
    await page.screenshot({path:path.join(evidence,'十种补给图鉴.png')});
    await page.click('#modal-close');
    for(const kind of ['missile','rail','spread','phase','mine']){
      g.items.push({id:g.nextObject++,type:kind,x:me.x,y:me.y});
      await until(()=>page.locator('.score-row.self').first().innerText().then(t=>t.includes(supplies[kind].name)));
      await until(()=>!me.cooldown);await delay(320);
      await page.evaluate(()=>{window.audioPeak=0;});
      await page.keyboard.press('Space');
      await until(()=>fired.includes(kind));
      await until(()=>page.evaluate(()=>window.audioPeak>.001));
      audio[kind]=await page.evaluate(()=>window.audioPeak);
      if(kind==='mine') {
        const ammo=page.locator('.score-row.self .loadout-ammo').first();
        await until(()=>ammo.innerText().then(text=>/4\s*\/\s*5/.test(text)));
        // 持续前进，每次重新装填后用真实按键在新位置布雷。
        await page.keyboard.down('w');
        try {
          for(let remaining=3;remaining>=0;remaining--) {
            await until(()=>!me.cooldown);
            await page.keyboard.press('Space');
            await until(()=>fired.filter(k=>k==='mine').length===5-remaining);
            if(remaining)await until(()=>ammo.innerText().then(text=>new RegExp(remaining+'\\s*/\\s*5').test(text)));
          }
        } finally {await page.keyboard.up('w');}
        assert.equal(me.weapon,null);
        minePositions.push(...g.bullets.filter(b=>b.owner===me.id && b.kind==='mine').map(({x,y})=>({x,y})));
        assert.equal(minePositions.length,5);
        for(let i=1;i<5;i++)assert.ok(Math.hypot(minePositions[i].x-minePositions[i-1].x,
          minePositions[i].y-minePositions[i-1].y)>10);
      }
    }
    const sound=page.locator('[data-act=sound]');
    assert.equal(await sound.getAttribute('aria-pressed'),'true');
    await sound.click();
    await delay(330);
    const before=await page.evaluate(()=>{window.audioPeak=0;return window.tones;});
    await until(()=>!me.cooldown && g.bullets.filter(b=>b.owner===me.id && b.kind!=='mine').length<5);
    const count=me.stats.shots;await page.keyboard.press('Space');
    await until(()=>me.stats.shots>count);await delay(220);
    assert.equal(await page.evaluate(()=>window.tones),before);
    assert.equal(await page.evaluate(()=>window.audioPeak),0);
    await page.reload();await page.waitForSelector('[data-act=sound]');
    assert.equal(await sound.getAttribute('aria-pressed'),'false');
    assert.deepEqual(errors,[]);
    writeFileSync(path.join(evidence,'武器与音频实战.json'),JSON.stringify({browser:browser.version(),fired,audio,minePositions,mutePersisted:true,errors},null,2)+'\n');
  } finally {await browser?.close();await svc.close();}
});
