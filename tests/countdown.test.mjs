import test from 'node:test';
import assert from 'node:assert/strict';
import {Rooms} from '../server/rooms.mjs';

function room(types=['local','local']) {
  const rooms=new Rooms({save(){}},[]);
  const host={readyState:1,bufferedAmount:0,send(){}};
  rooms.receive(host,{type:'create',config:{maxRounds:2,roundSeconds:5,seed:5},seats:types.map(type=>({type}))});
  rooms.receive(host,{type:'start'});
  return {rooms,host,r:rooms.clients.get(host).room};
}
test('真人开局 90 帧仅找车，输入不能提前改变位置、弹药、回合时间或录像',async()=>{
  const {rooms,host,r}=room(), first=rooms.state(r).state;
  assert.equal(first.countdownTicks,90);
  rooms.receive(host,{type:'action',seatId:'p1',seq:1,action:{forward:true,fire:true}});
  for(let i=1;i<=90;i++) {
    await rooms.tick(r);assert.equal(r.countdownTicks,90-i);assert.equal(r.game.tick,0);
  }
  const last=rooms.state(r).state;
  assert.equal(r.rec.actions.length,0);assert.deepEqual(last.tanks,first.tanks);
  assert.equal(last.remainingTicks,first.remainingTicks);
  await rooms.tick(r);assert.equal(r.rec.actions.length,1);assert.equal(r.game.tanks[0].stats.shots,1);
});
test('换回合与重开重新定位，暂停不消耗预备时间，纯算法不等待',async()=>{
  const {rooms,host,r}=room();
  for(let i=0;i<30;i++) await rooms.tick(r);
  rooms.receive(host,{type:'pause'});
  rooms.update();assert.equal(r.countdownTicks,60);
  rooms.receive(host,{type:'resumeGame'});
  while(r.game.round===1) await rooms.tick(r);
  assert.equal(r.countdownTicks,90);
  assert.equal(r.game.remainingTicks,150);
  const t=r.game.tick;await rooms.tick(r);assert.equal(r.game.tick,t);
  r.started-=1000;rooms.receive(host,{type:'restart'});
  assert.equal(r.countdownTicks,90);assert.equal(r.game.tick,0);
  assert.equal(room(['bot','bot']).r.countdownTicks,0);
});
