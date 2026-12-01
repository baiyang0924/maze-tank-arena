import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync} from 'node:fs';
import {once} from 'node:events';
import {chromium} from 'playwright-core';
import {armorMesh,material} from '../web/armor-mesh.js';
import {startServer} from '../server/main.mjs';

test('三种装甲、两档细节及专属炮管的网格均可索引，保持原炮口坐标和有限表面法线',()=>{
  const materials=new Set(Object.values(material));
  for(const skin of ['classic','scout','heavy'])for(const weapon of [null,'rail','phase'])for(const detailed of [true,false]){
    const mesh=armorMesh(skin,weapon,detailed);
    assert.equal(mesh.indices.length,mesh.triFaces.length*3);
    assert.equal(mesh.indices.length,mesh.altitudes.length);
    assert.ok(mesh.altitudes.every(Number.isFinite));
    assert.ok(Math.max(...mesh.indices)<mesh.positions.length/3);
    assert.ok(mesh.faces.every(f=>materials.has(f.mat)&&Math.abs(Math.hypot(f.nx,f.ny,f.nz)-1)<.0001));
    const nose=Math.max(...mesh.positions.filter((_,i)=>i%3===0));
    assert.ok(nose>=14 && nose<=15.25);
    assert.equal(mesh,armorMesh(skin,weapon,detailed));
  }
  assert.equal(armorMesh('unknown',undefined),armorMesh('classic','shell'));
});

test('浏览器装甲光栅保留自选车漆、炮管与金属色，冻结画面重画一致',{timeout:20000},async()=>{
  const svc=startServer({port:0,host:'127.0.0.1',dataDir:'.cache/armor-material-test'});
  await once(svc.server,'listening');
  let browser;
  try{
    const executablePath=[process.env.ARENA_BROWSER,'C:/Program Files/Google/Chrome/Application/chrome.exe',
      'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/chromium','/usr/bin/google-chrome']
      .find(p=>p&&existsSync(p));
    browser=await chromium.launch({headless:true,executablePath,args:['--no-proxy-server']});
    const page=await browser.newPage();
    await page.goto('http://127.0.0.1:'+svc.server.address().port);
    const result=await page.evaluate(async()=>{
      const {tankSprite}=await import('/board-art.js'),{drawArmorChase}=await import('/armor-render.js');
      const {chaseLens}=await import('/chase-camera.js');
      const t={id:'p1',x:128,y:128,color:'#c03d33',barrel:'#3a79cb',skin:'heavy',angle:1.0,alive:true};
      const canvas=document.createElement('canvas');canvas.width=270;canvas.height=210;
      const ctx=canvas.getContext('2d',{willReadFrequently:true});
      const lens=chaseLens({x:128,y:128,angle:0},270,210,{width:400,height:400});lens.f=1450;
      const counts=canvas=>{
        const d=canvas.getContext('2d').getImageData(0,0,canvas.width,canvas.height).data;
        let red=0,blue=0,neutral=0;
        for(let i=0;i<d.length;i+=4){
          const r=d[i],g=d[i+1],b=d[i+2];
          if(d[i+3]<180)continue;
          if(r>g*1.35&&r>b*1.35)red++;
          if(b>r*1.35&&b>g*1.18)blue++;
          if(b>20&&Math.max(r,g,b)-Math.min(r,g,b)<16)neutral++;
        }
        return {red,blue,neutral};
      };
      const draw=()=>{ctx.clearRect(0,0,270,210);drawArmorChase(ctx,lens,t);};
      draw();const first=canvas.toDataURL(),chase=counts(canvas);
      draw();const stable=first===canvas.toDataURL();t.angle+=.65;draw();
      const rotated=first!==canvas.toDataURL();
      const top=tankSprite(t),topCounts=counts(top);
      const sameCache=top===tankSprite(t);return {chase,top:topCounts,stable,rotated,sameCache};
    });
    for(const [mode,stats] of Object.entries({top:result.top,chase:result.chase}))
      assert.ok(stats.red>120 && stats.blue>15 && stats.neutral>100,mode+': '+JSON.stringify(stats));
    assert.ok(result.stable && result.rotated && result.sameCache);
  }finally{await browser?.close();await svc.close();}
});
