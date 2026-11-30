import test from 'node:test';
import assert from 'node:assert/strict';
import {createGame,observe,step,botAction} from '../engine/index.mjs';
import {botAction as previousBoss} from '../engine/v1/policy.mjs';
import {firstWall} from '../engine/physics.mjs';

function box(extra=[]) {
  const width=768,height=384;
  return {cols:12,rows:6,cell:64,width,height,walls:[
    {x1:0,y1:0,x2:width,y2:0},{x1:0,y1:height,x2:width,y2:height},
    {x1:0,y1:0,x2:0,y2:height},{x1:width,y1:0,x2:width,y2:height},...extra]};
}
function arena(config={},teams=[1,2]) {
  const g=createGame({targetScore:1,maxRounds:1,...config},teams.map((team,i)=>({team,id:'p'+(i+1)})),7);
  g.maze=box();return g;
}
const place=(t,x,y,angle=0)=>Object.assign(t,{x,y,angle});
const act=g=>botAction(observe(g,'p1'),'boss');

test('开放长廊中相隔500单位即可开火，并由真实弹道完成击毁',()=>{
  const g=arena();
  place(g.tanks[0],80,192);place(g.tanks[1],580,192);
  assert.equal(previousBoss(observe(g,'p1'),'boss').fire,false);
  const command=act(g);assert.equal(command.fire,true);
  step(g,{p1:command});
  for(let i=0;i<175 && g.phase==='playing';i++)step(g);
  assert.deepEqual(g.winners,['p1']);assert.equal(g.tanks[0].stats.shots,1);
});

test('冷却将在三个逻辑帧内结束时预先按住火键，弹额与冷却仍由服务器执行',()=>{
  const g=arena();place(g.tanks[0],80,192);place(g.tanks[1],245,192);
  g.tanks[0].cooldown=2;const command=act(g);assert.ok(command.fire);
  step(g,{p1:command});assert.equal(g.tanks[0].stats.shots,0);
  step(g,{p1:command});assert.equal(g.tanks[0].stats.shots,1);
  const obs=observe(g,'p1');obs.self.bulletsInFlight=obs.self.ammoLimit;obs.self.cooldown=0;
  assert.equal(botAction(obs,'boss').fire,false);
});

test('隔墙看不到目标时，能在真实地图上选择三次反弹的命中路线',()=>{
  const g=createGame({cols:4,rows:4,targetScore:1,maxRounds:1},[{},{}],0),[p,q]=g.tanks;
  p.angle=56*Math.PI/180;q.angle=1.3;
  assert.ok(firstWall(g.maze,p.x,p.y,q.x-p.x,q.y-p.y));
  const command=act(g);assert.ok(command.fire);step(g,{p1:command});
  let bounces=0;
  while(g.bullets.length && g.phase==='playing'){
    bounces=Math.max(bounces,g.bullets[0].bounces);step(g);
  }
  assert.ok(bounces>=3);assert.deepEqual(g.winners,['p1']);
});

test('能预判正在横穿的目标，并在其到达原炮线之前发射',()=>{
  const g=arena();const [p,q]=g.tanks;
  place(p,120,140,.72);place(q,260,140,Math.PI/2);
  act(g); // 同一席位此前也只能看到普通公开帧。
  for(let i=0;i<3;i++)step(g,{p2:{forward:true}});
  const old=previousBoss(observe(g,'p1'),'boss'),cmd=act(g);
  assert.equal(old.fire,false);assert.ok(cmd.fire);
  step(g,{p1:cmd,p2:{forward:true}});
  for(let i=0;i<100 && g.phase==='playing';i++)step(g,{p2:{forward:true}});
  assert.equal(p.stats.shots,1);assert.deepEqual(g.winners,['p1']);
});

test('队友挡在炮口时按友伤规则处理，能同时考虑正前方和被隔墙挡住的对手',()=>{
  for(const friendlyFire of [true,false]) {
    const g=arena({teams:true,friendlyFire},[1,1,2]);
    place(g.tanks[0],80,192);place(g.tanks[1],112,192);place(g.tanks[2],260,192);
    assert.equal(act(g).fire,!friendlyFire);
  }
  const g=arena({},[1,2,3,4,5]);
  // 最近三辆车都被侧墙隔开，第四辆在前方走廊。
  g.maze=box([{x1:0,y1:128,x2:384,y2:128}]);
  place(g.tanks[0],80,163);place(g.tanks[1],80,96);place(g.tanks[2],125,96);
  place(g.tanks[3],160,96);place(g.tanks[4],270,163);
  const command=act(g);assert.ok(command.fire);step(g,{p1:command});
  for(let i=0;i<75;i++)step(g);
  assert.equal(g.tanks[4].alive,false);assert.equal(g.tanks[0].stats.kills,1);
});

test('贴墙向自己立即返弹的路线不会被当作可用射击',()=>{
  const g=arena({selfDamage:true});const [p,q]=g.tanks;
  g.maze=box([{x1:192,y1:0,x2:192,y2:384}]);
  place(p,177,192,0);place(q,235,192,0);
  const command=act(g);assert.equal(command.fire,false);
  step(g,{p1:command});assert.equal(p.alive,true);assert.equal(p.stats.shots,0);
});

test('顺路护盾有实际拾取，已持盾时同类补给留在地上',()=>{
  const g=arena({powerups:true,powerupSeconds:60});
  g.maze=box([{x1:192,y1:0,x2:192,y2:320}]);
  const [p,q]=g.tanks;place(p,96,96,0);place(q,700,96,0);
  g.items=[{type:'shield',id:900,x:160,y:96}];
  let action={},collected=false;
  for(let i=0;i<150;i++){
    if(g.tick%3===0)action=act(g);
    step(g,{p1:action});
    if(g.events.some(e=>e.type==='pickup'&&e.id==='p1')){collected=true;break;}
  }
  assert.ok(collected);assert.ok(p.shield);
  const withPickup=observe(g,'p1');withPickup.items=[{type:'shield',id:901,x:64,y:96}];
  const withoutPickup={...withPickup,items:[]};
  assert.deepEqual(botAction(withPickup,'boss'),botAction(withoutPickup,'boss'));
});
