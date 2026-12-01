import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {existsSync,mkdirSync,writeFileSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import {chromium} from 'playwright-core';
import {startServer} from '../server/main.mjs';

const act=(page,key)=>page.locator('[data-act="'+key+'"]:visible').first();
async function waitFor(fn,label,ms=10000) {
  const end=Date.now()+ms;
  while(Date.now()<end){const value=await fn();if(value)return value;await delay(15);}
  throw Error(label);
}

test('异地访客测得较快线路后通过真实 WebRTC 传输，断开直连继续用同一席位对局', {timeout:50000},async()=>{
  let gateway;
  const svc=startServer({port:0,host:'127.0.0.1',dataDir:'.cache/direct-play',
    tunnelProvider:async({port})=>{gateway=port;return {url:'https://test.invalid',provider:'test',async close(){}};}});
  await once(svc.server,'listening');
  const exe=[process.env.ARENA_BROWSER,'C:/Program Files/Google/Chrome/Application/chrome.exe',
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe','/usr/bin/chromium'].find(p=>p && existsSync(p));
  let browser;
  try {
    browser=await chromium.launch({executablePath:exe,args:['--no-proxy-server','--disable-background-timer-throttling',
      '--disable-renderer-backgrounding','--disable-backgrounding-occluded-windows']});
    const errors=[];
    async function client(lag) {
      const page=await browser.newPage();page.on('pageerror',e=>errors.push(e.message));
      await page.addInitScript(({lag})=>{
        const Native=window.RTCPeerConnection;
        window.peers=[];window.dcFrames=[];window.wsFrames=[];
        window.RTCPeerConnection=class extends Native{
          constructor(){super({iceServers:[]});window.peers.push(this);
            this.addEventListener('datachannel',({channel})=>channel.addEventListener('message',e=>{
              const m=JSON.parse(e.data);
              if(m.type==='direct:frame')window.dcFrames.push([m.n,performance.now()]);
            }));}
        };
        if(!lag)return;
        const listen=WebSocket.prototype.addEventListener,send=WebSocket.prototype.send;
        WebSocket.prototype.addEventListener=function(name,fn,...rest) {
          if(name!=='message')return listen.call(this,name,fn,...rest);
          return listen.call(this,name,e=>setTimeout(()=>{
            const m=JSON.parse(e.data);
            if(m.type==='direct:frame')window.wsFrames.push([m.n,performance.now()]);
            fn.call(this,e);
          },lag),...rest);
        };
        WebSocket.prototype.send=function(data){setTimeout(()=>{if(this.readyState===1)send.call(this,data);},lag);};
      },{lag});
      return page;
    }
    const host=await client(0);
    await host.goto('http://127.0.0.1:'+svc.server.address().port);await host.locator('#service.online').waitFor();
    await act(host,'mode-online').click();
    await host.locator('[data-test="create-room"]').click();
    const code=(await host.locator('#room-code').innerText()).trim();
    await host.locator('[data-internet-action="open"]').click();
    await waitFor(()=>gateway,'未绑定房间网关');
    const guest=await client(65);
    await guest.goto('http://127.0.0.1:'+gateway+'/?room='+code);
    await guest.locator('#join-form [type="submit"]').click();
    await waitFor(async()=>/直连 · \d+ ms/.test(await guest.locator('#service').innerText()),'未自动选择低延迟直连',15000);
    const directBadge=await guest.locator('#service').innerText();
    const room=svc.rooms.rooms.get(code);
    await act(guest,'ready').click();
    await waitFor(()=>[...room.members].find(m=>m.role==='player')?.ready,'等待访客准备送到房主');
    await act(host,'start').click();
    await waitFor(()=>room.game?.tick>2,'等待比赛起步');
    const player=room.game.tanks[1];
    const initial=player.angle;
    await guest.keyboard.down('KeyD');
    await waitFor(()=>player.angle!==initial,'直连转向未被裁判采样');await guest.keyboard.up('KeyD');
    await guest.keyboard.press('Space');
    await waitFor(()=>player.stats.shots>0,'单次按键未开火');
    await delay(230);
    assert.equal(player.stats.shots,1,'同一按键两条线路都到达也只能开一炮');
    const leads=await guest.evaluate(()=>{
      const ws=new Map(window.wsFrames);
      return window.dcFrames.filter(([n])=>ws.has(n)).map(([n,at])=>ws.get(n)-at).sort((a,b)=>a-b);
    });
    assert.ok(leads.length>8 && leads[Math.floor(leads.length/2)]>30,'直连权威包应先于模拟中继到达 '+JSON.stringify(leads));
    // 让房主侧的中继 socket 持续报告已积压 32 KiB。此时健康的直连应单独更新，
    // 中继恢复且 RTC 断开后，访客会收到一张可独立使用的新关键帧。
    const member=[...room.members].find(m=>m.role==='player'),serverSocket=member.ws;
    const lastFrame=member.stream.frame;
    Object.defineProperty(serverSocket,'bufferedAmount',{value:32768,configurable:true});
    await waitFor(()=>member.stream.frame>=lastFrame+10,'中继拥塞也应继续推进直连画面');
    const beforeClose=member.stream.frame;
    delete serverSocket.bufferedAmount;
    await guest.evaluate(()=>window.peers.forEach(p=>p.close()));
    await waitFor(async()=>/中继 · \d+ ms/.test(await guest.locator('#service').innerText()),'直连断开后未显示中继',15000);
    await waitFor(()=>member.stream.confirmed>beforeClose,'中继恢复后应确认新帧');
    const relayBadge=await guest.locator('#service').innerText();
    const previous=player.angle;await guest.keyboard.down('KeyA');
    await waitFor(()=>player.angle!==previous,'中继没有接管原席位');await guest.keyboard.up('KeyA');
    assert.equal(room.members.size,2);assert.equal(svc.rooms.rooms.get(code),room);
    await act(host,'pause').click();await waitFor(()=>room.phase==='paused','暂停未生效');
    assert.equal(errors.length,0,errors.join('\n'));
    mkdirSync('docs/evidence/1.8',{recursive:true});
    writeFileSync('docs/evidence/1.8/直连与回退.json',JSON.stringify({test:'同机双浏览器，真实有序 RTCDataChannel；仅邀请 WebSocket 每方向加 65 ms；禁用外部 STUN',directBadge,relayBadge,
      comparedPackets:leads.length,medianEarlierMs:Math.round(leads[Math.floor(leads.length/2)]),singlePressShots:player.stats.shots,
      sameRoomAndSeat:true,framesThroughCongestedMirror:beforeClose-lastFrame},null,2)+'\n');
  } finally {await browser?.close();await svc.close();}
});
