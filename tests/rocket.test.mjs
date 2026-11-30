import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync,mkdirSync} from 'node:fs';
import path from 'node:path';
import {createGame,step,snapshot} from '../engine/index.mjs';
import * as current from '../engine/index.mjs';
import * as v15 from '../engine/v15/index.mjs';
import * as legacy from '../engine/v14/index.mjs';
import {RecordStore,recording} from '../server/records.mjs';
import {metrics} from '../server/protocol.mjs';

const seats=[{type:'local',id:'p1'},{type:'local',id:'p2'},{type:'local',id:'p3'}];
function arena(maxBounces=1,walls=[]) {
  const g=createGame({maxBounces,selfDamage:false,powerups:false},seats,53);
  g.maze={width:640,height:448,cols:10,rows:7,cell:64,walls};
  for(const [i,t] of g.tanks.entries())Object.assign(t,{x:50+i*170,y:200});
  return g;
}
function missile(g,data={}) {
  const b={kind:'missile',id:g.nextObject++,owner:'p1',team:1,x:100,y:100,vx:90,vy:0,life:90,bounces:0,...data};
  g.bullets.push(b);return b;
}
function burst(g,b) {
  const shot=snapshot(g),flashes=shot.flashes.filter(f=>f.kind==='missileBurst' && f.projectileId===b.id);
  assert.equal(flashes.length,1);
  const f=flashes[0],events=shot.events.filter(e=>e.type==='missileBurst' && e.projectileId===b.id);
  assert.deepEqual(events,[{type:'missileBurst',projectileId:b.id,owner:b.owner,x:f.x,y:f.y,angle:f.angle,reason:f.reason}]);
  assert.equal(f.until-f.born,18);
  assert.ok(!shot.bullets.some(v=>v.id===b.id));
  return f;
}
test('火箭正常命中和碰盾在实际接触点尾爆，相邻车辆不受溅射',()=>{
  for(const shield of [true,false]) {
    const g=arena();Object.assign(g.tanks[1],{x:118,y:100,angle:0,shield});
    Object.assign(g.tanks[2],{x:118,y:118});
    const b=missile(g,{x:104});step(g);
    const f=burst(g,b);assert.deepEqual([f.reason,f.x,f.y],['hit',106.2,100]);
    assert.equal(g.tanks[1].alive,shield);assert.equal(g.tanks[1].shield,false);
    assert.equal(g.tanks[2].alive,true);assert.equal(g.tanks[0].stats.hits,1);
    step(g);assert.equal(g.events.filter(e=>e.type==='missileBurst').length,0);
  }
});
test('最后一次合法反弹继续飞行，到下一面墙才在正确墙面自爆',()=>{
  const g=arena(1,[{x1:85,y1:0,x2:85,y2:448},{x1:108,y1:0,x2:108,y2:448}]);
  Object.assign(g.tanks[1],{x:500,y:100});
  const b=missile(g,{vx:120});step(g);
  assert.equal(b.bounces,1);assert.equal(g.bullets.length,1);
  assert.ok(!g.flashes.some(f=>f.kind==='missileBurst'));
  while(g.bullets.length)step(g);
  const f=burst(g,b);assert.equal(f.reason,'wall');assert.equal(f.x,90);
  assert.ok(Math.abs(f.angle)>3);
});
test('飞行超时取最后一帧位置，回合结束分别收掉剩余火箭且只触发一次',()=>{
  const g=arena();Object.assign(g.tanks[1],{x:500,y:100});Object.assign(g.tanks[2],{x:480,y:100});
  g.remainingTicks=1;
  const expired=missile(g,{life:1}),remainder=missile(g,{x:125}),other=missile(g,{x:135});
  step(g);
  for(const [b,reason,x] of [[expired,'expired',103],[remainder,'roundEnd',128],[other,'roundEnd',138]]) {
    const f=burst(g,b);assert.deepEqual([f.reason,f.x,f.y],[reason,x,100]);
  }
  assert.equal(g.phase,'intermission');
  assert.ok(g.tanks.every(t=>t.alive && !t.stats.hits));
  for(let i=0;i<18;i++){step(g);assert.ok(!g.events.some(e=>e.type==='missileBurst'));}
  assert.ok(!g.flashes.some(f=>f.kind==='missileBurst'));
});
test('1.5 与新版的实战火箭尾爆可倒带，1.4 同一动作重现原始录像',()=>{
  const base='.cache/rocket-replay';mkdirSync(base,{recursive:true});
  for(const engine of [current,v15,legacy]) {
    const store=new RecordStore(mkdtempSync(path.join(base,'run-')));
    const config=engine.normalizeConfig({cols:4,rows:4,seed:10,powerups:true,powerupPool:['missile'],
      powerupSeconds:1,maxRounds:1,roundSeconds:10,selfDamage:false,bulletLife:1});
    const pair=seats.slice(0,2),g=engine.createGame(config,pair,10),rec=recording(config,pair,10);
    rec.engineVersion=engine.ENGINE_VERSION;
    let fired=false,terminal;const frames=new Map();
    while(g.phase!=='finished') {
      const fire=!!g.tanks[0].weapon && !fired,forward=!fired && !fire;
      const flying=g.bullets.some(b=>b.kind==='missile');
      engine.step(g,{p1:{fire,forward}});rec.actions.push([fire?16:forward?1:0,0]);
      if(fire)fired=true;
      if(fired)frames.set(g.tick,engine.snapshot(g));
      if(flying && !g.bullets.some(b=>b.kind==='missile'))terminal=g.tick;
    }
    assert.ok(terminal);
    assert.equal(frames.get(terminal).flashes.some(f=>f.kind==='missileBurst'),engine!==legacy);
    store.save(rec,g,{p1:metrics(),p2:metrics()},'ROCKET');
    for(const tick of [terminal+2,terminal-1,terminal,terminal-1])
      assert.deepEqual(store.frames(rec.id,tick,1).state,frames.get(tick));
  }
});
