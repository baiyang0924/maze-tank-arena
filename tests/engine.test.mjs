import test from 'node:test';
import assert from 'node:assert/strict';
import {createGame, step, snapshot, observe, botAction, makeMaze, normalizeConfig} from '../engine/index.mjs';
import {mazeIndex} from '../engine/maze.mjs';
import {firstWall, travel} from '../engine/physics.mjs';

function flat(cols=5,rows=4,extra=[]) {
  const w=cols*64,h=rows*64;
  return {cols,rows,cell:64,width:w,height:h,walls:[
    {x1:0,y1:0,x2:w,y2:0},{x1:0,y1:h,x2:w,y2:h},
    {x1:0,y1:0,x2:0,y2:h},{x1:w,y1:0,x2:w,y2:h},...extra
  ]};
}
function match(config={}, seats=[{id:'p1'},{id:'p2'}]) {
  const g=createGame({targetScore:1,maxRounds:1,roundSeconds:5,...config},seats,123);
  g.maze=flat();
  g.tanks.forEach((t,i)=>Object.assign(t,{x:40+i*75,y:40,angle:i===0?0:Math.PI}));
  return g;
}
function frames(g,n,actions={}) {for(let i=0;i<n;i++) step(g,actions);}

test('种子生成连通迷宫、随机环路和闭合边界',()=>{
  const variants=new Set();
  for(let seed=0;seed<32;seed++){
    const maze=makeMaze(10,7,seed), edges=mazeIndex(maze).edges;
    const seen=new Set([0]), todo=[0];
    while(todo.length) for(const n of edges[todo.pop()]) if(!seen.has(n)){seen.add(n);todo.push(n);}
    assert.equal(seen.size,70);
    assert.equal(maze.walls.filter(w=>w.x1===w.x2&&(w.x1===0||w.x1===maze.width)).length,14);
    assert.equal(maze.walls.filter(w=>w.y1===w.y2&&(w.y1===0||w.y1===maze.height)).length,20);
    variants.add(JSON.stringify(maze.walls));
  }
  assert.equal(variants.size,32);
  assert.deepEqual(makeMaze(4,4,0),makeMaze(4,4,0));
});

test('人数、队伍、字段、范围和道具配置均校验；上限可配置',()=>{
  for(const raw of [null,[],{stray:1},{maxSeats:1},{cols:3},{turnSpeed:Infinity},
    {roundSeconds:1.5},{seed:''},{teams:'yes'},{powerups:true,powerupPool:[]},
    {powerupPool:['shield','shield']},{difficulty:'unknown'}]) assert.throws(()=>normalizeConfig(raw));
  assert.equal(normalizeConfig({seed:'冬季地图'}).seed,'冬季地图');
  const seats=Array.from({length:16},(_,i)=>({id:'p'+(i+1)}));
  assert.throws(()=>createGame({},seats.slice(0,1)));
  assert.throws(()=>createGame({},seats.slice(0,9)));
  assert.throws(()=>createGame({teams:true},[{team:1},{team:1}]));
  assert.throws(()=>createGame({},[{id:'p1'},{id:'p1'}]));
  assert.throws(()=>createGame({},[{id:'p1',enabled:false},{id:'p2'}]));
  const g=createGame({maxSeats:16,cols:4,rows:4},seats);
  assert.equal(new Set(g.tanks.map(t=>t.x+','+t.y)).size,16);
});

test('交换出生位置只交换坦克位置方向，不改变地图或种子',()=>{
  const seats=[{id:'p1'},{id:'p2'}],a=createGame({},seats,1001,0),b=createGame({},seats,1001,1);
  assert.deepEqual(a.maze,b.maze);assert.equal(a.tanks[0].x,b.tanks[1].x);
  assert.equal(a.tanks[0].y,b.tanks[1].y);assert.equal(a.tanks[0].angle,b.tanks[1].angle);
});

test('坦克推进、倒车、旋转，墙角和另一辆坦克阻挡车体',()=>{
  const g=match(), [p,q]=g.tanks;
  const start=p.x;
  step(g,{p1:{forward:true}});assert.ok(p.x>start);
  step(g,{p1:{back:true}});assert.ok(p.x<start+1.5);
  step(g,{p1:{right:true}});assert.ok(p.angle>0);
  step(g,{p1:{left:true}});assert.ok(Math.abs(p.angle)<1e-10);
  frames(g,50,{p1:{forward:true}});assert.ok(q.x-p.x>=24);assert.ok(q.x-p.x<28);
  Object.assign(p,{x:40,y:40,angle:Math.PI});
  frames(g,30,{p1:{forward:true}});assert.ok(p.x>=14 && p.x<18);
  const immutable=snapshot(g);step(g,{p1:{back:true}});
  assert.notEqual(immutable.tanks[0].x,p.x);
});

test('最高速炮弹连续扫掠墙面与角点；子步余程保留且无卡墙',()=>{
  const m=flat(5,4,[{x1:64,y1:0,x2:64,y2:64}]);
  const s={x:38,y:40,vx:900,vy:0,bounces:0};
  assert.equal(travel(m,s,1/30,7),true);
  assert.ok(Math.abs(s.x-50)<.01);assert.equal(s.bounces,1);assert.equal(s.vx,-900);
  assert.ok(firstWall(m,20,40,100,0).t<.4);
  const corner={x:20,y:20,vx:-900,vy:-900,bounces:0};
  travel(m,corner,1/30,7);
  assert.equal(corner.bounces,1);assert.equal(corner.vx,900);assert.equal(corner.vy,900);
  assert.ok(Math.abs(corner.x-20)<.01 && Math.abs(corner.y-20)<.01);
  const vanish={x:38,y:40,vx:900,vy:0,bounces:0};
  assert.equal(travel(m,vanish,1/30,0),false);
  const g=match({bulletSpeed:900,selfDamage:false});g.maze=m;
  Object.assign(g.tanks[0],{x:49,y:35,angle:0});Object.assign(g.tanks[1],{x:85,y:35});
  step(g,{p1:{fire:true}});
  assert.ok(g.tanks[1].alive);assert.equal(g.bullets[0].bounces,1);
  assert.ok(g.bullets[0].x<59);
});

test('同屏限额、冷却、存活时限；伪造位置和非布尔动作无效',()=>{
  const g=match({maxBullets:1,bulletLife:1,selfDamage:false}),p=g.tanks[0];
  Object.assign(p,{angle:Math.PI/2});
  step(g,{p1:{x:300,score:25,fire:'true'}});assert.equal(p.x,40);assert.equal(p.score,0);assert.equal(p.stats.shots,0);
  frames(g,29,{p1:{fire:true}});assert.equal(p.stats.shots,1);assert.equal(g.bullets.length,1);
  frames(g,1);assert.equal(g.bullets.length,0);
  step(g,{p1:{fire:true}});assert.equal(p.stats.shots,2);
});

test('命中、一击击毁、比分、同帧互杀和平局',()=>{
  const g=match();step(g,{p1:{fire:true}});frames(g,20);
  assert.equal(g.phase,'finished');assert.deepEqual(g.winners,['p1']);assert.equal(g.tanks[0].score,1);
  assert.deepEqual([g.tanks[0].stats.hits,g.tanks[0].stats.kills,g.tanks[1].stats.deaths],[1,1,1]);
  const both=match();step(both,{p1:{fire:true},p2:{fire:true}});frames(both,20);
  assert.deepEqual(both.winners,[]);assert.equal(both.reason,'draw');
  for(const t of both.tanks) {assert.equal(t.stats.kills,1);assert.equal(t.stats.deaths,1);assert.equal(t.alive,false);}
  const before=snapshot(both);frames(both,10);assert.deepEqual(snapshot(both),before);
});

test('自己炮弹可反杀、自伤关后可穿过自身',()=>{
  for(const enabled of [true,false]) {
    const g=match({selfDamage:enabled});Object.assign(g.tanks[0],{x:22,angle:Math.PI});
    step(g,{p1:{fire:true}});frames(g,4);
    assert.equal(g.tanks[0].alive,!enabled);assert.equal(g.tanks[0].stats.suicides,Number(enabled));
  }
});

test('队伍友伤、幸存队伍共同记分、护盾、速射与定时道具池',()=>{
  for(const ff of [false,true]) {
    const g=match({teams:true,friendlyFire:ff},[{id:'p1',team:1},{id:'p2',team:1},{id:'p3',team:2}]);
    step(g,{p1:{fire:true}});frames(g,35);
    assert.equal(g.tanks[1].alive,!ff);assert.equal(g.tanks[0].stats.friendlyKills,Number(ff));
    if(!ff){assert.deepEqual(g.winners,['p1','p2']);assert.equal(g.tanks[0].score,1);assert.equal(g.tanks[1].score,1);}
  }
  const g=match({powerups:true,powerupSeconds:1,powerupPool:['shield']});
  const [p,q]=g.tanks;
  g.items=[{id:77,type:'rapid',x:p.x,y:p.y},{id:78,type:'shield',x:q.x,y:q.y}];
  step(g,{p1:{fire:true}});
  assert.ok(p.rapid>0);assert.equal(p.cooldown,5);assert.ok(q.shield);
  frames(g,10);assert.equal(q.shield,false);assert.ok(q.alive);
  frames(g,19);assert.equal(g.items.length,1);assert.equal(g.items[0].type,'shield');
});

test('回合计时、间歇、下一回合和最高回合数平局',()=>{
  const g=match({targetScore:2,maxRounds:2});
  frames(g,150);assert.equal(g.phase,'intermission');assert.deepEqual(g.roundWinners,[]);
  frames(g,36);assert.equal(g.phase,'playing');assert.equal(g.round,2);
  frames(g,150);assert.equal(g.phase,'finished');assert.deepEqual(g.winners,[]);
});

test('记录的逐帧动作可独立重现每帧和最终统计；公平人机只使用公开观测',()=>{
  const seats=[{id:'p1',type:'bot',difficulty:'boss'},{id:'p2',type:'algorithm',difficulty:'easy'}];
  const a=createGame({targetScore:1,roundSeconds:15,maxRounds:1},seats,'公开观测');
  const b=createGame(a.config,seats,a.seed);
  let actions={};
  while(a.phase!=='finished'){
    if(a.tick%3===0) actions=Object.fromEntries(seats.map(t=>[t.id,botAction(observe(a,t.id),t.difficulty)]));
    step(a,actions);step(b,JSON.parse(JSON.stringify(actions)));
    assert.deepEqual(snapshot(a),snapshot(b));
  }
  const obs=observe(a,'p1');assert.equal(obs.self.id,'p1');assert.equal('itemState' in obs,false);
  assert.deepEqual(Object.keys(obs.scores),['p1','p2']);
});
