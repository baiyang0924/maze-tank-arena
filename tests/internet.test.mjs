import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdtempSync,mkdirSync} from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {setTimeout as delay} from 'node:timers/promises';
import {WebSocket} from 'ws';
import {startServer} from '../server/main.mjs';
import {InternetInvites} from '../server/invites.mjs';

test('异地邀请专用于已分享的房间，重入后仍能关闭，档案只显示本房',async t=>{
  const base=fileURLToPath(new URL('../.data/invite-tests/',import.meta.url));
  mkdirSync(base,{recursive:true});
  const dataDir=mkdtempSync(path.join(base,'run-'));
  let port,opens=0,closes=0;
  const service=startServer({port:0,host:'127.0.0.1',dataDir,tunnelProvider:async opts=>{
    opens++;port=opts.port;opts.onStatus('验证连接');
    return {url:'https://unit.invalid',close:async()=>{closes++;}};
  }});
  await once(service.server,'listening');
  t.after(()=>service.close());
  async function client(port) {
    const ws=new WebSocket('ws://127.0.0.1:'+port+'/ws'),history=[];
    ws.on('message',s=>history.push(JSON.parse(s)));await once(ws,'open');
    return {ws,send:m=>ws.send(JSON.stringify(m)),async take(match){
      const end=Date.now()+3500;
      while(Date.now()<end) {const i=history.findIndex(match);if(i>=0) return history.splice(i,1)[0];await delay(10);}
      throw Error('等待房间消息超时');}};
  }
  const localPort=service.server.address().port;
  const host=await client(localPort),other=await client(localPort);
  const create={type:'create',seats:[{type:'local'},{type:'remote'}]};
  other.send(create);const foreign=(await other.take(m=>m.type==='welcome')).code;
  host.send(create);const {code,token}=await host.take(m=>m.type==='welcome');
  host.send({type:'internetOpen'});host.send({type:'internetOpen'});
  const msg=await host.take(m=>m.type==='internet' && m.status==='open');
  assert.equal(new URL(msg.url).searchParams.get('room'),code);assert.equal(opens,1);
  const publicUrl='http://127.0.0.1:'+port;
  const info=await (await fetch(publicUrl+'/api/info')).json();
  assert.equal(info.sharedRoom,code);assert.deepEqual(info.lan,[]);
  const guest=await client(port);
  guest.send({type:'join',code:foreign});
  await guest.take(m=>m.type==='error');
  guest.send({type:'join',code,role:'player'});assert.equal((await guest.take(m=>m.type==='welcome')).role,'player');
  guest.send({type:'internetOpen'});await guest.take(m=>m.type==='error');
  service.store.index.push({id:'archive',participants:[],winners:[]});
  assert.equal((await (await fetch(publicUrl+'/api/records')).json()).records.length,0);
  assert.equal((await fetch(publicUrl+'/api/replays/archive')).status,404);
  host.ws.close();await once(host.ws,'close');await delay(25);
  const back=await client(localPort);back.send({type:'resume',code,token});
  const restored=await back.take(m=>m.type==='room');assert.equal(restored.room.internet.status,'open');
  const closed=once(guest.ws,'close');
  back.send({type:'internetClose'});await back.take(m=>m.type==='internet'&&m.status==='closed');
  await closed;assert.equal(closes,1);
  await assert.rejects(()=>fetch(publicUrl+'/api/info'));
});
test('取消建链后，迟到的提供方不能复活邀请',async()=>{
  let provide,closed=0;
  const manager=new InternetInvites(async()=>({port:1,async close(){}}),
    ()=>new Promise(resolve=>{provide=resolve;}));
  const r={code:'111111',host:{ws:null}};
  const task=manager.open(r);await delay(0);
  await manager.close(r);
  provide({url:'https://unit.invalid',async close(){closed++;}});await task;
  assert.equal(closed,1);assert.equal(manager.status(r).status,'closed');
});
