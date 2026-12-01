// 此用例会创建并关闭真实的临时公网链接，单独运行，不属于离线测试套件。
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {existsSync,mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import path from 'node:path';
import {setTimeout as wait} from 'node:timers/promises';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {startServer} from '../server/main.mjs';
import {StateReader} from '../web/state-stream.js';

const root=fileURLToPath(new URL('../',import.meta.url));
const relayOnly=process.argv.includes('--relay-only');
const dir=path.join(root,'docs/evidence/1.8',relayOnly?'公网中继实测':'公网实测');
const work=path.join(root,'.data','public-invite-smoke');
mkdirSync(dir,{recursive:true});mkdirSync(work,{recursive:true});
const scratch=mkdtempSync(path.join(work,'run-'));
const result={started:new Date().toISOString(),steps:[],ordinaryBrowser:true,
  separateBrowserContexts:2,webRtcAvailable:!relayOnly,publicProvider:null,visitorFormUsed:false,verified:false};
const logStep=label=>{result.steps.push(label);console.log(label);};
const redact=s=>String(s).replace(/https?:\/\/[^\s，；]+/gi,'[地址已隐藏]')
  .replace(/\b(?:\d{1,3}\.){3}\d{1,3}\b/g,'[地址已隐藏]')
  .replace(/\b(?:[0-9a-f]{1,4}:){2,}[0-9a-f:]+\b/gi,'[地址已隐藏]');
const act=(p,name)=>p.locator('[data-act="'+name+'"]:visible').first();
const internet=(p,name)=>p.locator('[data-internet-action="'+name+'"]:visible').first();
const until=async(probe,label,timeout=20000)=>{
  const expires=Date.now()+timeout;
  do {const value=await probe();if(value)return value;await wait(80);}while(Date.now()<expires);
  throw Error('等待超时：'+label);
};
let browser,server,host,publicLinkAttempted=false;

function stream(page) {
  const data={state:null,room:null,closed:0,welcome:null,lastInternet:null,keyframes:0,deltas:0,wrappedFrames:0,relayRtt:[]};
  page.on('websocket',socket=>{
    let reader=new StateReader();const sentAt=new Map();
    socket.on('framesent',f=>{
      const msg=JSON.parse(String(f.payload));
      if(msg.type==='direct:ping')sentAt.set(msg.n,performance.now());
    });
    socket.on('close',()=>data.closed++);
    socket.on('framereceived',f=>{
      let msg=JSON.parse(String(f.payload));
      if(msg.type==='direct:pong' && sentAt.has(msg.n)) {
        data.relayRtt.push(Math.round(performance.now()-sentAt.get(msg.n)));sentAt.delete(msg.n);
      }
      if(msg.type==='direct:frame') {
        // 房主浏览器同时帮访客转发镜像消息。此处只旁听当前页面自己的权威流。
        if(data.welcome?.role==='host')return;
        data.wrappedFrames++;msg=msg.packet;
      }
      if(msg.type==='welcome')reader=new StateReader();
      if(msg.type==='delta')data.deltas++;
      if(msg.type==='state' && Number.isSafeInteger(msg.frame))data.keyframes++;
      msg=reader.read(msg);if(!msg)return;
      if(msg.type==='state')data.state=msg.state;
      if(msg.type==='room')data.room=msg.room;
      if(msg.type==='welcome')data.welcome={role:msg.role,seatIds:msg.seatIds};
      if(msg.type==='internet')data.lastInternet={status:msg.status,message:msg.message,provider:msg.provider};
    });
  });
  return data;
}

async function allocate(page,wire) {
  await act(page,'mode-online').click();
  const form=page.locator('#config-form');
  await form.locator('[name=targetScore]').fill('1');
  await form.locator('[name=roundSeconds]').fill('90');
  await form.locator('[name=seed]').fill('16');
  await form.locator('[name=selfDamage]').uncheck();
  await form.locator('.advanced summary').click();
  for(const key of ['cols','rows'])await form.locator('[name='+key+']').fill('4');
  await form.locator('[name=maxRounds]').fill('1');
  await form.locator('[data-test=create-room]').click();
  await page.locator('#room-code').waitFor();
  const code=(await page.locator('#room-code').innerText()).trim();
  await internet(page,'open').click();publicLinkAttempted=true;
  logStep('房主在本机房间点击生成异地邀请');
  const input=page.getByRole('textbox',{name:'异地邀请链接'});
  let last='';
  await until(async()=>{
    if(wire.lastInternet?.message!==last && wire.lastInternet?.message){
      last=wire.lastInternet.message;console.log(redact(last));
    }
    if(wire.lastInternet?.status==='error')throw Error(wire.lastInternet.message);
    return input.isVisible();
  },'公网服务验证并发布可点开的链接',180000);
  const link=await input.inputValue();
  assert.equal(new URL(link).protocol,'https:');assert.equal(new URL(link).searchParams.get('room'),code);
  result.publicProvider=wire.lastInternet?.provider??'未返回名称';
  // 访客只使用房主界面实际展示的口令，不在控制台、报告或截图中保留它。
  const note=await page.locator('#internet-invite').innerText();
  const password=note.match(/填写\s+([^。\s]+)/)?.[1]??note.match(/访客密码\s+([^。\s]+)/)?.[1];
  return {link,code,password};
}

async function openAsGuest(page,invite) {
  // 使用浏览器默认标识、请求头、证书校验和 Cookie 行为。
  // 只记录请求种类、状态和站内资源路径，不保存邀请地址、房间码、访客口令或 ICE 地址。
  const network=result.guestNetwork={documents:[],failed:[],scriptErrors:0,sockets:0};
  const safePath=request=>{
    const name=new URL(request.url()).pathname;
    return /^\/(?:[\w-]+\.js|engine\/[\w-]+\.mjs|art\/[\w-]+\.webp|api\/info|ws|index\.html|style\.css|)$/.test(name)?name:'(provider)';
  };
  page.on('response',response=>{
    if(response.request().resourceType()==='document' && network.documents.length<16)
      network.documents.push([safePath(response.request()),response.status()]);
    else if(response.status()>=400 && network.failed.length<30)network.failed.push([safePath(response.request()),response.status()]);
  });
  page.on('requestfailed',request=>{
    if(network.failed.length<30)network.failed.push([safePath(request),(request.failure()?.errorText||'failed').match(/net::\w+/)?.[0]||'failed']);
  });
  page.on('pageerror',()=>network.scriptErrors++);page.on('websocket',()=>network.sockets++);
  await page.goto(invite.link,{waitUntil:'domcontentloaded',timeout:60000});
  let promptSubmitted=false,lastRetry=Date.now();
  await until(async()=>{
    if(await page.locator('#join-code').isVisible())return true;
    const hasGame=await page.locator('#main').count();
    const prompt=page.locator('input[name=tunnel_password],input[type=password],input[name=password],input[placeholder*="IP" i],input[placeholder*="password" i],input[type=text]').first();
    if(!hasGame && await prompt.isVisible() && !promptSubmitted) {
      assert.ok(invite.password,'访客遇到验证页，但房主界面没有提供访客密码');
      await prompt.fill(invite.password);
      const submit=page.locator('form button,form input[type=submit]').first();
      if(await submit.count())await submit.click();else await prompt.press('Enter');
      promptSubmitted=true;result.visitorFormUsed=true;
    }
    if(Date.now()-lastRetry>30000 && (!hasGame || !(await page.locator('#service.online').count()) ||
        !(new URL(page.url()).searchParams.has('room')))) {
      lastRetry=Date.now();await page.goto(invite.link,{waitUntil:'domcontentloaded',timeout:30000});
    }
    return false;
  },'访客打开邀请页并获得自动填写的房间码',90000);
  assert.equal(await page.locator('#join-code').inputValue(),invite.code);
  await page.locator('#join-form button[type=submit]').click();
  await act(page,'ready').click();
}

try {
  const executable=[process.env.ARENA_BROWSER,
    path.join(process.env.PROGRAMFILES??'C:/Program Files','Google/Chrome/Application/chrome.exe'),
    path.join(process.env['PROGRAMFILES(X86)']??'C:/Program Files (x86)','Microsoft/Edge/Application/msedge.exe'),
    '/usr/bin/google-chrome','/usr/bin/chromium'].find(p=>p&&existsSync(p));
  assert.ok(executable,'没有找到可用于测试的浏览器');
  server=startServer({port:0,host:'127.0.0.1',dataDir:scratch});await once(server.server,'listening');
  browser=await chromium.launch({executablePath:executable,headless:true,args:['--disable-background-timer-throttling','--disable-renderer-backgrounding']});
  result.browser=browser.version();
  const local=await browser.newContext({viewport:{width:1440,height:930}});
  const remote=await browser.newContext({viewport:{width:1440,height:930}});
  if(relayOnly)await remote.addInitScript(()=>Object.defineProperty(window,'RTCPeerConnection',{value:undefined}));
  host=await local.newPage();const guest=await remote.newPage();
  host.setDefaultTimeout(12000);guest.setDefaultTimeout(20000);
  const h=stream(host),g=stream(guest);
  await host.goto('http://127.0.0.1:'+server.server.address().port);await host.locator('#service.online').waitFor();
  const invite=await allocate(host,h);
  await openAsGuest(guest,invite);
  await until(()=>h.room?.seats.find(s=>s.id==='p2')?.ready,'房主收到访客准备状态');
  assert.equal(g.welcome.role,'player');assert.deepEqual(g.welcome.seatIds,['p2']);
  logStep('隔离的访客浏览器从公开 HTTPS 地址加入并准备');
  await act(host,'start').click();
  await until(()=>g.state?.tick>0 && h.state?.tick>0,'倒计时后双方进入比赛',40000);
  await guest.keyboard.down('Space');
  try{await until(()=>h.state.tanks[1].stats.shots>0,'访客键盘开火传到房主',20000);}
  finally{await guest.keyboard.up('Space');}
  await until(()=>g.state?.phase==='finished'&&h.state?.phase==='finished','两端同步终局',30000);
  assert.deepEqual(h.state.winners,['p2']);assert.deepEqual(g.state.winners,['p2']);
  const score=s=>s.tanks.map(t=>({id:t.id,score:t.score,kills:t.stats.kills,deaths:t.stats.deaths}));
  assert.deepEqual(score(h.state),score(g.state));assert.equal(g.state.tanks[1].score,1);
  assert.equal(g.state.tanks[1].stats.kills,1);assert.equal(g.state.tick,h.state.tick);
  result.finalTick=h.state.tick;result.score=score(g.state);
  result.guestStream={keyframes:g.keyframes,deltas:g.deltas,wrappedFrames:g.wrappedFrames,
    relayRttMs:g.relayRtt,
    routeAtFinish:await guest.locator('#service span').innerText()};assert.ok(g.deltas>0);
  if(relayOnly){
    assert.equal(g.wrappedFrames,0);assert.ok(g.relayRtt.length);
    assert.match(result.guestStream.routeAtFinish,/中继/);
  }
  logStep('访客用空格发射炮弹，双方记录同一击毁与终局比分');
  await guest.locator('#game-overlay:visible').waitFor();
  // 只截取公开比赛的结果区，临时地址、分享控件、房间码和口令均在截图区域以外。
  await guest.locator('#game-overlay').screenshot({path:path.join(dir,'访客击毁结算.png')});
  await act(host,'lobby').click();await internet(host,'close').waitFor();
  const prior=g.closed;await internet(host,'close').click();
  await until(()=>h.lastInternet?.status==='closed' && g.closed>prior,'关闭链接后访客的公网 WebSocket 断开');
  await internet(host,'open').waitFor();
  result.guestDisconnected=true;result.verified=true;
  logStep('房主关闭分享，访客连接断开，房间恢复可重新邀请状态');
} catch(error) {
  result.problem=redact(error.message).slice(0,700);console.error(result.problem);process.exitCode=1;
} finally {
  if(publicLinkAttempted && host) {
    try{const btn=host.locator('[data-internet-action=close]:visible,[data-internet-action=cancel]:visible').first();
      if(await btn.isVisible())await btn.click({timeout:1200});}catch{}
  }
  if(server)await server.close();if(browser)await browser.close();
  if(path.dirname(scratch)===work && path.basename(scratch).startsWith('run-'))rmSync(scratch,{recursive:true,force:true});
  result.localServiceClosed=true;result.finished=new Date().toISOString();
  writeFileSync(path.join(dir,'验收结果.json'),JSON.stringify(result,null,2));
}
