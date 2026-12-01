import test from 'node:test';
import assert from 'node:assert/strict';
import {once} from 'node:events';
import {mkdirSync,mkdtempSync,writeFileSync} from 'node:fs';
import {setTimeout as delay} from 'node:timers/promises';
import {WebSocket} from 'ws';
import {startServer} from '../server/main.mjs';
import {Rooms} from '../server/rooms.mjs';
import {metrics} from '../server/protocol.mjs';
import {StateSender} from '../server/state-stream.mjs';
import {StateReader} from '../web/state-stream.js';
import {createGame,step} from '../engine/index.mjs';

function match(count=2) {
  const seats=Array.from({length:count},(_,i)=>({id:'p'+(i+1),name:'车手'+(i+1),type:'remote'}));
  const game=createGame({cols:count===2?10:20,rows:count===2?7:16,maxSeats:count,powerups:true,
    powerupBatch:2,powerupSeconds:2},seats,78137);
  return {game,countdownTicks:0,stats:Object.fromEntries(seats.map(seat=>[seat.id,metrics()]))};
}
function mockWire() {
  return {packets:[],readyState:1,bufferedAmount:0,send(raw){this.packets.push(JSON.parse(raw));}};
}
const rooms=new Rooms(null,[]);
const copy=v=>JSON.parse(JSON.stringify(v));

test('默认与满房的连续战场增量可逐帧还原，跨关键帧时仍能保留靠近炮弹的精确位置',()=>{
  const measurements=[];
  for(const count of [2,16]) {
    const r=match(count),ws=mockWire(),writer=new StateSender(ws),reader=new StateReader();
    let oldBytes=0,newBytes=0,acks=0,frames=0,keyframes=0;
    for(let t=0;t<=450;t++) {
      if(t) {
        const actions=Object.fromEntries(r.game.tanks.map((p,i)=>[p.id,{
          forward:(t%82)<49,back:(t%82)>65,left:(t+i)%55<9,right:(t+3*i)%93<12,fire:(t+5*i)%12===0}]));
        step(r.game,actions);
      }
      if(t%2 && !r.game.events.length)continue;
      const legacy=rooms.state(r),before=reader.state;
      writer.offer(r.game,legacy.state,11,52);const packet=ws.packets.pop();
      assert.ok(packet);frames++;
      if(packet.type==='state')keyframes++;
      oldBytes+=Buffer.byteLength(JSON.stringify(legacy));newBytes+=Buffer.byteLength(JSON.stringify(packet));
      const restored=reader.read(packet);
      assert.deepEqual(restored.state,copy(legacy.state));
      assert.deepEqual([restored.inputSeq,restored.inputTick],[11,52]);
      if(packet.type==='delta')assert.equal(before.maze,restored.state.maze);
      if(packet.type==='state'||packet.frame%2===0) {
        const ack={type:'stateAck',frame:packet.frame};
        acks+=Buffer.byteLength(JSON.stringify(ack));writer.acknowledge(ack.frame);
      }
    }
    assert.ok(keyframes>=3);
    assert.ok((newBytes+acks)/oldBytes<.32);
    measurements.push({seats:count,seconds:15,frames,keyframes,legacyBytes:oldBytes,compactBytes:newBytes,ackBytes:acks,
      legacyKBytesPerSecond:+(oldBytes/15000).toFixed(2),compactKBytesPerSecond:+(newBytes/15000).toFixed(2),
      reductionPercent:+(100*(1-newBytes/oldBytes)).toFixed(1)});
  }
  mkdirSync('docs/evidence/1.8',{recursive:true});
  writeFileSync('docs/evidence/1.8/异地状态流量.json',JSON.stringify({unit:'序列化的 WebSocket 消息字节，未含 TCP/TLS/帧头',seed:78137,measurements},null,2)+'\n');
});

test('中继未确认时合并过期位置与中间事件，广播暂停和结束状态，丢失基线后取独立关键帧',()=>{
  const r=match(),wire=mockWire(),s=new StateSender(wire);
  const state=rooms.state(r).state;
  for(let n=0;n<20;n++)s.offer(r.game,{...state,tick:n,events:n===12?[{type:'pickup',item:'pulse',id:'p1'}]:[]});
  assert.equal(wire.packets.length,8);
  s.acknowledge(999);s.acknowledge(-2);assert.equal(wire.packets.length,8);
  const reader=new StateReader();wire.packets.forEach(packet=>reader.read(packet));
  s.acknowledge(4);
  const merged=reader.read(wire.packets.at(-1)).state;
  assert.equal(merged.tick,19);assert.equal(merged.events[0].item,'pulse');
  wire.bufferedAmount=30000;
  s.offer(r.game,{...state,tick:20,events:[]});const sent=wire.packets.length;
  s.offer(r.game,{...state,tick:21,events:[]});
  assert.equal(wire.packets.length,sent);
  s.offer(r.game,{...state,tick:21,events:[]},4,19,true);
  assert.equal(reader.read(wire.packets.at(-1)).state.tick,21);
  s.offer(r.game,{...state,tick:22,phase:'finished',events:[{type:'matchEnd'}]});
  assert.equal(reader.read(wire.packets.at(-1)).state.phase,'finished');
  let recovery=0;
  const fresh=new StateReader({sync:()=>{recovery++;}});
  assert.equal(fresh.read(wire.packets.at(-1)),null);
  fresh.read(wire.packets.at(-1));assert.equal(recovery,1);
  s.sync();assert.equal(fresh.read(wire.packets.at(-1)).state.tick,22);
  const previous=wire.packets.at(-1);
  const different=match();s.offer(different.game,rooms.state(different).state);
  assert.equal(wire.packets.at(-1).type,'state');assert.equal(fresh.read(wire.packets.at(-1)).state.tick,0);
  assert.equal(fresh.read(previous),null);
});

test('可选的瞄准路径移除、补给排序和逐项增删还原原始快照',()=>{
  const r=match(),wire=mockWire(),sender=new StateSender(wire),reader=new StateReader();
  const base=rooms.state(r).state;
  const first={...base,items:[{id:1,x:0},{id:2,x:2},{id:3,x:5}],
    tanks:base.tanks.map(t=>({...t,aimPath:[{x:12,y:12}]}))};
  sender.offer(r.game,first);const prior=reader.read(wire.packets.pop());
  const changed={...base,tick:2,items:[{id:3,x:6},{id:2,x:2},{id:4,x:50}]};
  sender.offer(r.game,changed);const packet=wire.packets.pop();
  assert.equal(packet.type,'delta');assert.deepEqual(reader.read(packet).state,copy(changed));
  assert.deepEqual(prior.state,copy(first));
});

async function until(f) {
  const end=Date.now()+4000;
  while(Date.now()<end){const value=f();if(value)return value;await delay(5);}
  throw Error('未收到预期的网关消息');
}

test('真实房间网关按客户端协商，旧端与算法格式不变，回复输入在实际采样后才确认，断线重连重取关键帧',async t=>{
  mkdirSync('.cache/wan-stream',{recursive:true});
  let gateway;
  const svc=startServer({port:0,host:'127.0.0.1',dataDir:mkdtempSync('.cache/wan-stream/run-'),
    tunnelProvider:async ({port})=>{gateway=port;return {url:'https://unit.invalid',close:async()=>{}};}});
  await once(svc.server,'listening');t.after(()=>svc.close());
  // 此用例手动推进真实裁判，精确区分收包、下一次物理采样和重连时刻。
  svc.rooms.update=()=>{};
  async function client(port) {
    const ws=new WebSocket('ws://127.0.0.1:'+port+'/ws'),packets=[];
    ws.on('message',raw=>packets.push(JSON.parse(raw)));
    await once(ws,'open');
    return {ws,packets,send:m=>ws.send(JSON.stringify(m)),take:predicate=>until(()=>packets.find(predicate))};
  }
  const host=await client(svc.server.address().port);
  host.send({type:'create',stateStream:1,seats:[{type:'local'},{type:'remote'}]});
  const {code}=await host.take(p=>p.type==='welcome');host.send({type:'internetOpen'});
  await host.take(p=>p.type==='internet'&&p.status==='open');
  const guest=await client(gateway),legacy=await client(gateway);
  guest.send({type:'join',code,stateStream:1});const {token}=await guest.take(p=>p.type==='welcome');
  legacy.send({type:'join',code,role:'spectator'});await legacy.take(p=>p.type==='welcome');
  guest.send({type:'ready',value:true});await host.take(p=>p.room?.seats[1].ready);
  host.send({type:'start'});
  const first=await guest.take(p=>p.type==='state');assert.equal(first.frame,1);assert.equal(first.inputSeq,-1);
  const reader=new StateReader();reader.read(first);guest.send({type:'stateAck',frame:first.frame});
  const room=svc.rooms.rooms.get(code);room.countdownTicks=0;room.due=Infinity;
  guest.send({type:'action',seatId:'p2',action:{forward:true},seq:37});
  await until(()=>room.inputs.p2?.forward);
  const player=[...room.members].find(p=>p.role==='player');
  svc.rooms.sendState(player,room,svc.rooms.state(room),true);
  const before=await guest.take(p=>p.frame===2);
  assert.equal(before.inputSeq,-1);
  await svc.rooms.tick(room);
  const applied=await guest.take(p=>p.inputSeq===37);
  assert.equal(applied.inputTick,1);reader.read(before);
  assert.equal(reader.read(applied).state.tick,1);
  await svc.rooms.tick(room);
  const next=await guest.take(p=>p.frame===applied.frame+1);assert.equal(next.inputTick,1);
  assert.ok((await legacy.take(p=>p.type==='state'&&p.state.tick===2)).state.maze.walls.length);
  assert.ok(legacy.packets.every(p=>p.type!=='delta'));
  assert.ok(host.packets.every(p=>p.type!=='delta' && !Object.hasOwn(p,'frame')));
  guest.ws.close();await once(guest.ws,'close');await until(()=>!player.ws);
  const resumed=await client(gateway);resumed.send({type:'resume',code,token,stateStream:1});
  const key=await resumed.take(p=>p.type==='state');assert.equal(key.frame,1);
  assert.deepEqual(key.state,copy(svc.rooms.state(room).state));assert.equal(key.inputSeq,-1);
});
