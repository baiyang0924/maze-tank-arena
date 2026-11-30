// 手动验收公网第三方可用性。只对本次生成的房间开临时入口，结束后由 finally 关闭。
import {chromium} from 'playwright-core';
import {once} from 'node:events';
import {mkdirSync,mkdtempSync,writeFileSync,existsSync} from 'node:fs';
import {fileURLToPath} from 'node:url';
import path from 'node:path';
import assert from 'node:assert/strict';
import {startServer} from '../server/main.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const data=path.join(root,'.data','public-checks');
mkdirSync(data,{recursive:true});
const sample=mkdtempSync(path.join(data,'run-'));
const service=startServer({host:'127.0.0.1',port:0,dataDir:sample});
await once(service.server,'listening');
const local='http://127.0.0.1:'+service.server.address().port;
const exe=process.env.ARENA_BROWSER || ['C:/Program Files/Google/Chrome/Application/chrome.exe',
  'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe'].find(existsSync);
let browser,host;
const out=path.join(root,'docs/evidence/public/一键异地邀请.json');
const checks={started:new Date().toISOString(),isolatedBrowserContexts:2,thirdPartyRequestHeadersAdded:false,status:[]};
async function socket(page) {
  await page.evaluate(()=>new Promise((resolve,reject)=>{
    window.events=[];window.peer=new WebSocket(location.origin.replace(/^http/,'ws')+'/ws');
    peer.onopen=()=>resolve();
    peer.onerror=()=>reject(Error('浏览器 WebSocket 握手失败'));
    peer.onmessage=evt=>events.push(JSON.parse(evt.data));
  }));
  return {
    async send(msg){await page.evaluate(m=>window.peer.send(JSON.stringify(m)),msg);},
    async take(type,field=null,match=null,ms=20000){
      const tag=await page.waitForFunction(({type,field,match})=>{
        const i=window.events.findIndex(m=>m.type===type && (!field || m[field]===match));
        if(i<0) return false;
        return window.events.splice(i,1)[0];
      },{type,field,match},{timeout:ms});
      return await tag.jsonValue();
    }
  };
}

try{
  browser=await chromium.launch({executablePath:exe,headless:true});
  const localPage=await (await browser.newContext()).newPage();
  await localPage.goto(local+'/api/info');
  host=await socket(localPage);
  await host.send({type:'create',seats:[{type:'local',name:'本机房主'},{type:'remote',name:'异地访客'}],
    config:{seed:0,cols:4,rows:4,roundSeconds:15,maxRounds:1,targetScore:1,bulletSpeed:580,selfDamage:false}});
  const {code}=await host.take('welcome');
  await host.send({type:'internetOpen'});
  let invitation;
  for(let i=0;i<15;i++){
    const msg=await host.take('internet',null,null,115000);
    checks.status.push([msg.status,msg.message??'']);
    console.log(msg.status,msg.message??'');
    if(msg.status==='error') throw Error(msg.message);
    if(msg.status==='open'){invitation=msg;break;}
  }
  assert.ok(invitation);
  checks.provider=invitation.provider;
  const origin=new URL(invitation.url).origin, publicPage=await (await browser.newContext()).newPage();
  // 使用真实的桌面浏览器 User-Agent 和空 cookie。若服务商出示同意页，按正常流程验证房主取得的口令。
  await publicPage.goto(origin+'/api/info',{waitUntil:'domcontentloaded',timeout:30000});
  const field=publicPage.locator('input[name="tunnel_password"],input[type="password"],input[placeholder*="IP"],input[name="password"],input[type="text"]').first();
  checks.visitorConsentSeen=await field.isVisible();
  checks.visitorCodeAvailable=Boolean(invitation.visitorPassword);
  if(checks.visitorConsentSeen){
    assert.ok(invitation.visitorPassword);
    await field.fill(invitation.visitorPassword);
    await Promise.all([publicPage.waitForLoadState('domcontentloaded'),field.press('Enter')]);
  }
  await publicPage.waitForFunction(()=>document.body.innerText.includes('"sharedRoom"'),null,{timeout:35000});
  const info=JSON.parse(await publicPage.locator('body').innerText());assert.equal(info.sharedRoom,code);
  checks.publicInfo=true;
  const guest=await socket(publicPage);
  await guest.send({type:'join',code,role:'player'});await guest.take('welcome');
  await guest.send({type:'ready',value:true});
  await localPage.waitForFunction(()=>window.events.some(m=>m.type==='room' && m.room.seats[1].ready));
  await host.send({type:'start'});await host.take('state');
  await host.send({type:'action',seatId:'p1',seq:1,action:{fire:true}});
  const result=await Promise.all([localPage,publicPage].map(async p=>{
    const h=await p.waitForFunction(()=>window.events.find(m=>m.type==='state' && m.state.phase==='finished'),null,{timeout:35000});
    return (await h.jsonValue()).state;
  }));
  assert.deepEqual(result[0],result[1]);assert.deepEqual(result[0].winners,['p1']);
  const saved=await guest.take('saved');
  assert.equal(await publicPage.evaluate(async id=>(await fetch('/api/replays/'+id+'?tick=0')).status,saved.id),200);
  checks.match={sameState:true,kills:result[0].tanks[0].stats.kills,score:result[0].tanks[0].score,replayHttp:200};
  await host.send({type:'internetClose'});await host.take('internet','status','closed');
  await publicPage.waitForFunction(()=>window.peer.readyState===WebSocket.CLOSED,null,{timeout:20000});
  checks.guestDisconnectedOnClose=true;checks.success=true;
} finally {
  await browser?.close();await service.close();
  checks.finished=new Date().toISOString();
  writeFileSync(out,JSON.stringify(checks,null,2));
}
