import test from 'node:test';
import assert from 'node:assert/strict';
import {createGame,step,observe,snapshot,normalizeConfig,TICK_RATE} from '../engine/index.mjs';
import {canStand} from '../engine/physics.mjs';

function game(settings={},seats=[{},{}]) {
  return createGame({targetScore:1,roundSeconds:20,maxRounds:1,...settings},seats,'决胜区');
}
function advance(g,n) { for (let i=0;i<n;i++) step(g); }
function concentric(g,offsets) {
  offsets.forEach((offset,i)=>Object.assign(g.tanks[i],{x:g.storm.x+offset,y:g.storm.y}));
}

test('默认与提前毒圈按本回合计时，预告、收缩与公开观测一致，圈心可行驶',()=>{
  assert.throws(()=>normalizeConfig({stormMode:true}));
  for (const [mode,fraction] of [['standard',.60],['early',.35]]) {
    const g=game({stormMode:mode}), same=game({stormMode:mode});
    const first=g.storm, start=20*TICK_RATE*fraction;
    assert.deepEqual(first,same.storm);
    assert.equal(first.ticksUntilShrink,start);
    assert.equal(first.phase,'waiting');
    assert.equal(canStand(g.maze,first.x,first.y),true);
    for (const x of [0,g.maze.width]) for(const y of [0,g.maze.height]) {
      assert.ok(Math.hypot(x-first.x,y-first.y)<=first.radius);
    }
    advance(g,start-5*TICK_RATE);assert.equal(g.storm.phase,'warning');
    advance(g,5*TICK_RATE);assert.equal(g.storm.phase,'shrinking');
    assert.equal(g.storm.radius,first.radius);
    step(g);assert.ok(g.storm.radius<first.radius);
    assert.deepEqual(observe(g,'p2').storm,g.storm);
    const publicState=snapshot(g);publicState.storm.radius=2;
    assert.notEqual(g.storm.radius,2);
  }
});

test('在圈外连续满两秒才淘汰，回圈清零，毒圈忽略护盾并正确记录死亡',()=>{
  const g=game({roundSeconds:75}), [walker,opponent]=g.tanks;
  Object.assign(opponent,{x:g.storm.x,y:g.storm.y});
  Object.assign(walker,{x:22,y:22,shield:true,rapid:9999,boost:9999,weapon:'rail',weaponAmmo:1});
  while (!walker.stormTicks) step(g);
  advance(g,58);assert.equal(walker.stormTicks,59);assert.ok(walker.alive);
  Object.assign(walker,{x:opponent.x+32,y:opponent.y});step(g);assert.equal(walker.stormTicks,0);
  Object.assign(walker,{x:22,y:22});advance(g,59);assert.ok(walker.alive);
  step(g);assert.equal(walker.alive,false);assert.equal(walker.shield,false);
  assert.equal(walker.stats.deaths,1);assert.equal(walker.stats.suicides,0);assert.equal(opponent.stats.kills,0);
  assert.equal(walker.weapon,null);assert.equal(walker.boost,0);
  assert.deepEqual(g.winners,[opponent.id]);
  assert.deepEqual(g.events.filter(e=>e.type==='stormElimination').map(e=>e.victim),[walker.id]);
});

test('同一帧多方中毒按最近的坦克分胜负，同队共享回合分，席位顺序不影响结果',()=>{
  const seats=[{id:'a',team:2},{id:'b',team:1},{id:'c',team:2}];
  for (const order of [seats,[...seats].reverse()]) {
    const g=game({teams:true},order);
    g.roundTick=595;g.remainingTicks=5;
    const offsets={a:70,b:-80,c:110};
    for (const t of g.tanks) Object.assign(t,{x:g.storm.x+offsets[t.id],y:g.storm.y,stormTicks:59});
    step(g);
    assert.deepEqual(g.winners.sort(),['a','c']);assert.equal(g.roundDecider,'stormDistance');
    assert.equal(g.tanks.find(t=>t.id==='b').stats.deaths,1);
  }
});

test('截止时按圈心距离进行决胜，精确等距才平局',()=>{
  for (const [offsets,winners] of [[[25,-32],['p1']],[[-41,26],['p2']],[[25,-25],[]]]) {
    const g=game();g.roundTick=599;g.remainingTicks=1;
    concentric(g,offsets);step(g);
    assert.equal(g.phase,'finished');assert.deepEqual(g.winners,winners);
    assert.equal(snapshot(g).roundDecider,'stormDistance');
  }
});

test('新回合重置暴露与预告，关闭毒圈恢复原有超时平局',()=>{
  const g=game({roundSeconds:5,targetScore:2,maxRounds:2});
  const firstCenter={x:g.storm.x,y:g.storm.y};
  while(g.phase==='playing')step(g);
  assert.equal(g.phase,'intermission');
  advance(g,36);
  assert.equal(g.round,2);assert.equal(g.storm.ticksUntilShrink,90);
  assert.equal(g.roundDecider,null);assert.ok(g.tanks.every(t=>t.alive && t.stormTicks===0));
  assert.notDeepEqual({x:g.storm.x,y:g.storm.y},firstCenter);
  const off=game({stormMode:'off'});advance(off,20*TICK_RATE);
  assert.deepEqual(off.winners,[]);assert.equal(observe(off,'p1').storm,null);
  assert.equal(snapshot(off).roundDecider,null);
});
