import test from 'node:test';
import assert from 'node:assert/strict';
import {Rooms} from '../server/rooms.mjs';
import {mask} from '../server/protocol.mjs';

async function scene() {
  const messages=[];
  const host={readyState:1,bufferedAmount:0,send:raw=>messages.push(JSON.parse(raw))};
  const rooms=new Rooms({save(){}},[]);
  rooms.receive(host,{type:'create',config:{seed:3,selfDamage:false},seats:[{type:'local'},{type:'local'}]});
  const room=rooms.clients.get(host).room;
  rooms.receive(host,{type:'start'});
  while(room.countdownTicks) await rooms.tick(room);
  let seq=0;
  return {room,host,rooms,messages,send(action,reset=false){rooms.receive(host,{type:'action',seq:++seq,seatId:'p1',action,reset});},
    async frame(){await rooms.tick(room);return room.rec.actions.at(-1)[0];}};
}
test('帧间轻点采样一次，松开长按后没有额外移动或开火帧',async()=>{
  const {room,send,frame,messages}=await scene();
  const moved={left:true,forward:true,fire:true};
  send(moved);send({});send(moved);send({});
  const before=room.game.tanks[0].angle;
  assert.equal(await frame(),mask(moved));assert.notEqual(room.game.tanks[0].angle,before);
  assert.equal(room.game.tanks[0].stats.shots,1);
  assert.ok(messages.some(m=>m.type==='state' && m.state.tick===1),'动作执行的第一帧就应回传画面');
  assert.equal(await frame(),0);
  send({forward:true});assert.equal(await frame(),1);assert.equal(await frame(),1);
  send({});assert.equal(await frame(),0);
});
test('取最新方向，急停、失焦或断线可以清除尚未执行的按键',async()=>{
  const {room,host,rooms,send,frame}=await scene();
  send({right:true});send({left:true});send({});
  assert.equal(await frame(),mask({left:true}));
  send({right:true});send({},true);assert.equal(await frame(),0);
  send({fire:true});rooms.receive(host,{type:'pause'});rooms.receive(host,{type:'resumeGame'});
  assert.equal(await frame(),0);
  send({forward:true});rooms.disconnect(host);assert.deepEqual(room.pendingPresses,{});
});
