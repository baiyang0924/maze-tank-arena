import test from 'node:test';
import assert from 'node:assert/strict';
import {existsSync,mkdirSync,mkdtempSync,rmSync,writeFileSync} from 'node:fs';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {chromium} from 'playwright-core';
import {startServer} from '../server/main.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const evidence=path.join(root,'docs','evidence','browser');
const action=(page,key)=>page.locator('[data-act="'+key+'"]:visible').first();
const click=(page,key)=>action(page,key).click();
const tank=(state,id)=>state?.tanks.find(t=>t.id===id);

async function until(check,detail,ms=7000) {
  const limit=Date.now()+ms;
  while(Date.now()<limit){const result=await check();if(result)return result;await delay(25);}
  throw Error('等待超时：'+detail);
}

function executable() {
  const candidates=[process.env.ARENA_BROWSER,
    path.join(process.env.PROGRAMFILES||'C:/Program Files','Google/Chrome/Application/chrome.exe'),
    path.join(process.env['PROGRAMFILES(X86)']||'C:/Program Files (x86)','Microsoft/Edge/Application/msedge.exe'),
    '/usr/bin/google-chrome','/usr/bin/chromium','/usr/bin/chromium-browser'];
  return candidates.find(p=>p&&existsSync(p));
}

// 仅旁听应用正常使用的 WebSocket 数据。所有游戏操作由页面点击或真实键盘事件触发。
function trace(page,label,log,errors) {
  const stream={states:[],pausedStates:[],rooms:[],welcomes:[],saved:[],commands:[],sentKeys:[]};
  page.on('pageerror',e=>errors.push(label+' pageerror '+e.message));
  page.on('console',m=>{log.push(label+' '+m.type()+' '+m.text());if(m.type()==='error')errors.push(label+' '+m.text());});
  page.on('websocket',sock=>{
    sock.on('framesent',f=>{
      const m=JSON.parse(String(f.payload));stream.commands.push(m.type);
      if(m.type==='action') stream.sentKeys.push({seatId:m.seatId,action:m.action});
    });
    sock.on('framereceived',f=>{
      const m=JSON.parse(String(f.payload));
      if(m.type==='state') {
        stream.states.push(m.state);
        if(stream.rooms.at(-1)?.phase==='paused')stream.pausedStates.push(m.state);
      }
      if(m.type==='room')stream.rooms.push(m.room);
      if(m.type==='welcome')stream.welcomes.push({code:m.code,role:m.role,seatIds:m.seatIds});
      if(m.type==='saved')stream.saved.push(m.id);
      if(m.type==='error')log.push(label+' 服务提示 '+m.message);
    });
  });
  return stream;
}

async function configure(page,mode,seed=0) {
  await click(page,'mode-'+mode);
  const form=page.locator('#config-form');
  await form.locator('[name=targetScore]').fill('1');
  await form.locator('[name=roundSeconds]').fill('30');
  await form.locator('[name=seed]').fill(String(seed));
  await form.locator('[name=selfDamage]').uncheck();
  await form.locator('.advanced summary').click();
  for(const [field,value] of Object.entries({cols:4,rows:4,maxRounds:1})) await form.locator('[name='+field+']').fill(String(value));
  await form.locator('[data-test=create-room]').click();
  await page.locator('#room-code').waitFor();
}

async function enter(page,code,role='player') {
  await click(page,'join');await page.locator('#join-code').fill(code);
  await page.locator('#join-form select').selectOption(role);
  await page.locator('#join-form button[type=submit]').click();
}

async function hold(page,key,ms=180) {
  await page.keyboard.down(key);await delay(ms);await page.keyboard.up(key);
}

async function repeatedButton(page,key,stream) {
  const before=stream.commands.filter(command=>command===key).length;
  // 在同一轮事件循环重复触发真实按钮，模拟网络应答抵达前用户连续点击两次。
  await action(page,key).evaluate(button=>{button.click();button.click();});
  await until(()=>stream.commands.filter(command=>command===key).length>before,'按钮发出 '+key);
  assert.equal(stream.commands.filter(command=>command===key).length,before+1,'连续点击应只提交一次 '+key);
}

async function screenshot(page,name) {
  await page.screenshot({path:path.join(evidence,name+'.png'),fullPage:true,animations:'disabled'});
}

test('浏览器实机验收：本机同屏、双客户端联网、断线重连、击毁与回放', {timeout:150000}, async()=>{
  mkdirSync(evidence,{recursive:true});
  const scratch=mkdtempSync(path.join(evidence,'temporary-'));
  const service=startServer({port:0,host:'0.0.0.0',dataDir:scratch});
  const log=[],errors=[],checks=[],pages=[];
  let browser;
  try {
    await once(service.server,'listening');
    const port=service.server.address().port, origin='http://127.0.0.1:'+port;
    const info=await (await fetch(origin+'/api/info')).json();
    const remoteOrigin=info.lan.find(a=>a!==origin)||origin;
    const bin=executable();
    assert.ok(bin,'自动测试需要已安装的 Chrome、Edge 或 Chromium');
    browser=await chromium.launch({executablePath:bin,headless:true,args:['--no-proxy-server','--disable-background-timer-throttling','--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows']});
    log.push('浏览器 '+browser.version()+'，房主通过环回地址访问，访客地址 '+remoteOrigin);
    async function client(label,url) {
      const context=await browser.newContext({viewport:{width:1440,height:930},deviceScaleFactor:1});
      const page=await context.newPage();pages.push(page);page.setDefaultTimeout(5500);
      const stream=trace(page,label,log,errors);
      await page.goto(url);await page.locator('#service.online').waitFor();
      return {page,stream};
    }
    const {page:host,stream:h}=await client('房主',origin);
    await screenshot(host,'01-对战大厅');
    await host.setViewportSize({width:390,height:844});
    assert.ok(await host.evaluate(()=>document.documentElement.scrollWidth<=innerWidth+1),'窄屏大厅应无整体横向溢出');
    await screenshot(host,'02-窄屏大厅');await host.setViewportSize({width:1440,height:930});
    await host.locator('.navbtn[data-go=keys]').click();
    const firstForward=host.locator('[data-keyrow="0"][data-keyact="forward"]');
    await firstForward.click();await host.keyboard.press('Space');
    await until(async()=>/冲突|已分配|已被|已用于|占用/.test(await host.locator('#key-feedback').innerText()),'展示键位冲突');
    await firstForward.click();await host.keyboard.press('e');
    await until(async()=>(await firstForward.innerText()).trim()==='E','重新绑定前进键');
    await host.reload();await host.locator('#service.online').waitFor();
    await host.locator('.navbtn[data-go=keys]').click();
    assert.equal((await firstForward.innerText()).trim(),'E');
    await host.locator('.navbtn[data-go=home]').click();
    await configure(host,'local');
    await repeatedButton(host,'start',h);
    await until(()=>h.states.at(-1)?.phase==='playing' && h.states.at(-1)?.countdownTicks===0,'本地双人局倒数结束');
    let initial=h.states.at(-1);
    await hold(host,'e');
    await until(()=>Math.hypot(tank(h.states.at(-1),'p1').x-tank(initial,'p1').x,tank(h.states.at(-1),'p1').y-tank(initial,'p1').y)>1,'重绑后的玩家一移动');
    const angle=tank(h.states.at(-1),'p2').angle;
    await hold(host,'ArrowRight');
    await until(()=>Math.abs(tank(h.states.at(-1),'p2').angle-angle)>.05,'玩家二用方向键转向');
    await hold(host,'Enter',120);
    await until(()=>tank(h.states.at(-1),'p2').stats.shots>0,'玩家二回车开火');
    await screenshot(host,'03-同屏实战');
    await click(host,'stats');await host.locator('#modal[open]').waitFor();
    await screenshot(host,'04-实时统计');await host.locator('#modal-close').click();
    await click(host,'lobby');await host.locator('#room-code').waitFor();
    await click(host,'leave');await action(host,'quick').waitFor();
    checks.push('两名本地真人移动、转向、开火，冲突提示、改键保存及实时统计');

    await host.locator('.navbtn[data-go=keys]').click();
    await click(host,'reset-keys');await until(async()=>(await firstForward.innerText()).trim()==='W','恢复键位');
    await host.locator('.navbtn[data-go=home]').click();
    await click(host,'quick');await host.locator('#game-board').waitFor();
    await until(()=>h.rooms.at(-1)?.seats.some(s=>s.type==='bot') && h.states.at(-1)?.tick>3,'人机实际推进');
    await click(host,'leave');await action(host,'quick').waitFor();
    checks.push('快速开战直达真人对内置人机');

    const {page:guest,stream:g}=await client('远程玩家',remoteOrigin);
    const {page:observer,stream:v}=await client('观众',remoteOrigin);
    // 种子 607 的初始炮线穿过远端装甲中心，重开后由房主真实按键完成击毁。
    await configure(host,'online',607);
    const code=(await host.locator('#room-code').innerText()).trim();
    await enter(guest,code);await enter(observer,code,'spectator');
    await until(()=>h.rooms.at(-1)?.spectators===1 && g.welcomes.at(-1)?.seatIds.includes('p2') &&
      v.welcomes.length>0,'房主收到加入通知，远程玩家与观众各自收到席位确认');
    assert.equal(v.welcomes.at(-1).role,'spectator');
    await click(guest,'ready');
    await until(()=>h.rooms.at(-1).seats.find(s=>s.id==='p2').ready,'准备同步');
    await click(guest,'ready');
    await until(()=>!h.rooms.at(-1).seats.find(s=>s.id==='p2').ready,'取消准备同步');
    await click(guest,'ready');await until(()=>h.rooms.at(-1).seats.find(s=>s.id==='p2').ready,'再次准备');
    await screenshot(host,'05-联机房间');
    await click(host,'start');await guest.locator('#game-board').waitFor();await observer.locator('#game-board').waitFor();
    await until(()=>g.states.at(-1)?.countdownTicks===0 && v.states.at(-1)?.countdownTicks===0,'三端都收到发令状态');
    assert.equal(await action(observer,'pause').count(),0);
    await hold(observer,'Space',100);assert.equal(v.sentKeys.length,0);
    const turn0=tank(h.states.at(-1),'p2').angle;
    await hold(guest,'d');await until(()=>Math.abs(tank(h.states.at(-1),'p2').angle-turn0)>.05,'远端键盘转向传回房主');
    const p0=tank(h.states.at(-1),'p1');
    await hold(host,'w');await until(()=>Math.hypot(tank(g.states.at(-1),'p1').x-p0.x,tank(g.states.at(-1),'p1').y-p0.y)>1,'房主移动传到另一浏览器');
    const welcomeCount=g.welcomes.length;
    await guest.goto('about:blank');
    await until(()=>!h.rooms.at(-1).seats.find(s=>s.id==='p2').connected,'房主检测断线');
    await guest.goto(remoteOrigin);await guest.locator('#game-board').waitFor();
    await until(()=>g.welcomes.length>welcomeCount&&h.rooms.at(-1).seats.find(s=>s.id==='p2').connected,'同一席位恢复');
    assert.deepEqual(g.welcomes.at(-1).seatIds,['p2']);
    // 裁判先广播房间暂停通知，再发冻结快照。通知之前的常规快照可能还差一帧。
    const frozenMark=g.pausedStates.length;
    await click(host,'pause');
    const frozen=await until(()=>g.pausedStates[frozenMark],'客方收到暂停通知及其后的冻结快照');
    const paused=frozen.tick;await delay(160);assert.equal(g.states.at(-1).tick,paused);
    await click(host,'pause');await until(()=>g.rooms.at(-1)?.phase==='playing','继续同步');
    await until(()=>g.states.at(-1).tick>paused,'恢复后帧号继续推进');
    await screenshot(guest,'06-远程玩家实战');
    checks.push('独立浏览器储存空间的两名真人及观众、准备/取消、双方按键同步、远端断线恢复、暂停继续');

    const resetMark=h.states.length;
    await repeatedButton(host,'restart',h);
    await until(()=>h.states.slice(resetMark).some(s=>s.tick===0),'恢复同配置出生位置');
    await host.keyboard.down('Space');
    try{await until(()=>tank(h.states.at(-1),'p1').stats.shots>=1,'真实空格开火');}finally{await host.keyboard.up('Space');}
    await until(()=>g.states.at(-1)?.phase==='finished'&&v.states.at(-1)?.phase==='finished','联机比赛击毁计分',8000);
    const result=g.states.at(-1);
    assert.deepEqual(result.winners,['p1']);assert.equal(tank(result,'p1').score,1);assert.equal(tank(result,'p1').stats.kills,1);
    assert.equal(tank(result,'p2').stats.deaths,1);assert.deepEqual(snapshotScore(h.states.at(-1)),snapshotScore(result));
    await until(()=>h.saved.length>=1,'录像写入');
    await screenshot(host,'07-击毁结算');
    const recordId=h.saved.at(-1), archive=await (await fetch(origin+'/api/records/'+recordId)).json();
    assert.equal(archive.actions.length,result.tick);assert.deepEqual(archive.result.winners,result.winners);
    const last=await (await fetch(origin+'/api/replays/'+recordId+'?tick='+result.tick)).json();
    assert.deepEqual(snapshotScore(last.state),snapshotScore(result));
    await click(host,'saved-replay');
    await verifyReplay(host,result.tick);
    await screenshot(host,'08-录像回放');
    const downloadEvent=host.waitForEvent('download');
    await click(host,'replay-download');
    const download=await downloadEvent, data=await download.createReadStream(), chunks=[];
    for await(const chunk of data) chunks.push(chunk);
    const downloaded=JSON.parse(Buffer.concat(chunks).toString('utf8'));assert.equal(downloaded.id,recordId);
    assert.deepEqual(downloaded.actions,archive.actions);
    await host.locator('.navbtn[data-go=history]').click();
    const replayEntry=host.locator('[data-replay="'+recordId+'"]');
    await replayEntry.waitFor();await screenshot(host,'09-比赛档案与排行榜');
    await replayEntry.click();await host.locator('#replay-board').waitFor();
    checks.push('一发实战击毁，三个客户端终局一致，战绩档案、排行榜、导出录像、倍速和逐帧控制');
    await host.locator('.navbtn[data-go=home]').click();
    await click(host,'restart');await until(()=>g.rooms.at(-1)?.phase==='playing','再来一局');
    await repeatedButton(host,'lobby',h);await until(()=>g.rooms.at(-1)?.phase==='lobby','返回大厅后同步');
    await click(guest,'leave');await action(guest,'quick').waitFor();
    await until(()=>!h.rooms.at(-1).seats.find(s=>s.id==='p2').connected,'主动离开释放席位');
    checks.push('连续点击开始/重开/返回大厅只提交一次，再来一局、离开释放席位');
    assert.deepEqual(errors,[]);
    writeFileSync(path.join(evidence,'result.json'),JSON.stringify({verifiedAt:new Date().toISOString(),browser:browser.version(),contexts:3,checks,finishedTick:result.tick,final:snapshotScore(result),consoleErrors:errors},null,2));
  } catch(err) {
    log.push(String(err.stack));for(let i=0;i<pages.length;i++)await screenshot(pages[i],'failure-'+(i+1)).catch(()=>{});
    throw err;
  } finally {
    writeFileSync(path.join(evidence,'console.log'),[...log,...errors].join('\n'));
    await browser?.close();await service.close();
    if(path.dirname(scratch)===evidence && path.basename(scratch).startsWith('temporary-'))rmSync(scratch,{recursive:true,force:true});
  }
});

function snapshotScore(s) {
  return {tick:s.tick,phase:s.phase,winners:s.winners,tanks:s.tanks.map(t=>({id:t.id,score:t.score,alive:t.alive,stats:t.stats}))};
}

async function verifyReplay(page,total) {
  const slider=page.locator('input[type=range]');
  await slider.waitFor();
  await until(async()=>Number(await slider.getAttribute('max'))===total,'录像时间轴载入');
  const before=Number(await slider.inputValue());
  await page.getByRole('button',{name:/下一帧|逐帧/}).first().click();
  await until(async()=>Number(await slider.inputValue())===before+1,'回放逐帧前进');
  await page.locator('#replay-speed').selectOption('2');
  await click(page,'replay-play');
  await until(async()=>Number(await slider.inputValue())>=before+4,'以两倍速度播放');
  await click(page,'replay-play');
  const paused=await slider.inputValue();await delay(160);assert.equal(await slider.inputValue(),paused);
}
