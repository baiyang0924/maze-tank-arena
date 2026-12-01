import test from 'node:test';
import assert from 'node:assert/strict';
import * as arena from '../engine/index.mjs';
import * as v15 from '../engine/v15/index.mjs';
import * as previous from '../engine/v11/index.mjs';
import {supplies} from '../web/supplies.js';

function match(engine=arena, config={}) {
  const g=engine.createGame({powerups:true,powerupSeconds:60,targetScore:1,maxRounds:1,...config},
    [{team:1},{team:2}]);
  g.maze={cols:8,rows:6,cell:64,width:512,height:384,walls:[]};
  Object.assign(g.tanks[0],{x:100,y:180,angle:0});Object.assign(g.tanks[1],{x:228,y:180,angle:Math.PI});
  return g;
}
function collect(g,kind) {
  const t=g.tanks[0];
  g.items.push({type:kind,id:g.nextObject++,x:t.x,y:t.y});
  arena.step(g);
}
const fire = g => arena.step(g,{p1:{fire:true}});
const ticks = (g,n) => {for(let i=0;i<n;i++)arena.step(g);};

test('同一两格迎面射击，延迟半秒转向，旧版中弹而新默认能脱离炮线',()=>{
  function survives(engine,delay) {
    const g=match(engine,{powerups:false});
    for(let i=0;i<90;i++) engine.step(g,{p1:{fire:i===0},p2:{forward:i>=delay,left:i>=delay}});
    return g.tanks[1].alive;
  }
  assert.equal(survives(previous,8),true);assert.equal(survives(previous,9),false);
  assert.equal(survives(v15,18),true);assert.equal(survives(v15,19),false);
  assert.equal(survives(arena,19),true);assert.equal(survives(arena,20),false);
});

test('全部十种补给都有图鉴，固定种子每袋各一种，特殊武器不能被下一个拾取强行替换',()=>{
  const g=match(arena,{powerupSeconds:1});
  const ids=[];
  for(let n=0;n<30*Object.keys(supplies).length;n++){arena.step(g);if(g.items.length)ids.push(g.items.pop().type);}
  assert.deepEqual(ids.sort(),Object.keys(supplies).sort());
  collect(g,'missile');collect(g,'rail');assert.equal(g.tanks[0].weapon,'missile');
  assert.ok(g.items.some(i=>i.type==='rail'));
  fire(g);assert.equal(g.tanks[0].weapon,null);
  arena.step(g);assert.equal(g.tanks[0].weapon,'rail');
});

test('追踪弹改变方向并击中偏离初始炮线的目标，隔墙目标不吸引导弹',()=>{
  const g=match();g.tanks[1].y+=40;
  collect(g,'missile');fire(g);arena.step(g);
  assert.ok(g.bullets[0].vy>0);ticks(g,75);assert.equal(g.tanks[0].stats.kills,1);
  const wall=match();wall.tanks[1].y+=40;
  wall.maze.walls.push({x1:192,y1:0,x2:192,y2:384});
  collect(wall,'missile');fire(wall);arena.step(wall);assert.equal(wall.bullets[0].vy,0);
});

test('电磁炮先锁线预警，命中消耗护盾，目标可躲开且墙能挡光束',()=>{
  for(const scenario of ['hit','shield','dodge','wall']) {
    const g=match(arena,{selfDamage:false});if(scenario==='wall')g.maze.walls.push({x1:192,y1:0,x2:192,y2:384});
    collect(g,'rail');if(scenario==='shield')g.tanks[1].shield=true;
    fire(g);
    assert.equal(g.bullets[0].kind,'rail');assert.equal(g.tanks[1].alive,true);
    if(scenario==='dodge')g.tanks[1].angle=Math.PI/2;
    for(let i=0;i<16;i++)arena.step(g,{p2:{forward:scenario==='dodge'}});
    assert.equal(g.tanks[1].alive,scenario!=='hit');
    assert.equal(g.tanks[1].shield,false);assert.ok(g.flashes.some(f=>f.kind==='rail'));
    assert.equal(g.tanks[0].stats.hits,Number(['hit','shield'].includes(scenario)));
  }
});

test('散射各弹独立运动、消耗真实弹位，可命中偏离正面的坦克',()=>{
  const g=match();g.tanks[1].y+=30;collect(g,'spread');fire(g);
  assert.deepEqual(g.bullets.map(b=>Math.sign(b.vy)),[-1,0,1]);
  assert.equal(g.tanks[0].stats.shots,3);ticks(g,65);assert.equal(g.tanks[0].stats.kills,1);
  const limited=match(arena,{maxBullets:1});collect(limited,'spread');fire(limited);
  assert.equal(limited.bullets.length,1);
});

test('地雷有布置延时、墙体遮挡、友伤与离开后的自伤判定',()=>{
  const g=match();g.tanks[1].x=128;
  collect(g,'mine');fire(g);ticks(g,25);assert.equal(g.tanks[1].alive,true);
  ticks(g,2);assert.equal(g.tanks[1].alive,false);assert.equal(g.tanks[0].alive,true);
  for(const selfDamage of [false,true]) {
    const other=match(arena,{selfDamage});collect(other,'mine');fire(other);
    other.tanks[0].y+=60;ticks(other,30);other.tanks[0].y-=60;arena.step(other);
    assert.equal(other.tanks[0].alive,!selfDamage);
  }
  const blocked=match();blocked.tanks[0].x=112;blocked.tanks[1].x=140;
  blocked.maze.walls.push({x1:128,y1:0,x2:128,y2:384});
  collect(blocked,'mine');fire(blocked);ticks(blocked,45);assert.equal(blocked.tanks[1].alive,true);
  const team=match(arena,{teams:true});collect(team,'mine');fire(team);
  team.tanks.push({...team.tanks[1],id:'friend',team:1,x:125,stats:{...team.tanks[1].stats}});
  ticks(team,40);assert.ok(team.tanks[2].alive);assert.equal(team.bullets.length,1);
});

test('电磁炮装填即预瞄，开火后锁线，在墙角反射命中并只留下截止命中点的光束',()=>{
  const g=match(),[shooter,victim]=g.tanks;
  Object.assign(shooter,{x:100,y:100,angle:Math.PI/4});
  Object.assign(victim,{x:100,y:274});
  g.maze.walls.push({x1:192,y1:0,x2:192,y2:384});
  collect(g,'rail');
  const current=()=>arena.snapshot(g).tanks[0].aimPath;
  const initial=current();
  assert.deepEqual(initial[0],{x:100,y:100});assert.equal(initial.length,5);
  assert.ok(Math.abs(initial[1].x-187)<.001 && Math.abs(initial[1].y-187)<.001);
  arena.step(g,{p1:{left:true}});assert.notDeepEqual(current(),initial);
  arena.step(g,{p1:{right:true}});
  const expected=current();fire(g);
  const pre=arena.snapshot(g);assert.deepEqual(pre.bullets[0].path,expected);
  assert.equal(pre.tanks[0].aimPath,undefined);
  // 快照与算法可见的路径是独立副本，调用者无法篡改随后放电的线路。
  pre.bullets[0].path[1].x=-999;
  arena.observe(g,shooter.id).bullets[0].path[1].y=-999;
  arena.step(g,{p1:{right:true}});assert.deepEqual(g.bullets[0].path,expected);
  ticks(g,15);assert.equal(victim.alive,false);assert.equal(shooter.stats.kills,1);
  const flash=g.flashes.find(f=>f.kind==='rail');
  assert.deepEqual(flash.path.slice(0,2),expected.slice(0,2));
  assert.equal(flash.path.length,3);
  const du=Math.abs(flash.endX-victim.x),dv=Math.abs(flash.endY-victim.y);
  // 折线从右上方切到车角，1 单位光芯在圆角边界处停止。
  assert.ok(flash.endX>victim.x && flash.endY<victim.y);
  assert.ok(Math.abs(Math.hypot(Math.max(0,du-7.2),Math.max(0,dv-5.2))-3.6)<.001);
  const kill=g.flashes.find(f=>f.kind==='kill');assert.equal(kill.born,g.tick);assert.equal(kill.tankId,victim.id);
});

test('折射上限与自伤开关裁决返程光束，穿墙脉冲无视内墙且不穿外框',()=>{
  for(const [kind,maxBounces,selfDamage,winner] of [
    ['rail',0,true,null],['rail',1,false,null],['rail',1,true,'p2'],['phase',0,true,'p1']]) {
    const g=match(arena,{maxBounces,selfDamage});
    g.maze.walls.push({x1:160,y1:0,x2:160,y2:384},{x1:192,y1:0,x2:192,y2:384});
    collect(g,kind);const path=arena.snapshot(g).tanks[0].aimPath;
    assert.equal(path.length,kind==='phase'?2:maxBounces+2);
    if(kind==='phase')assert.deepEqual(path.at(-1),{x:g.maze.width,y:180});
    fire(g);const charge=kind==='phase'?21:17;
    ticks(g,charge-2);assert.ok(g.tanks.every(t=>t.alive));
    arena.step(g);assert.deepEqual(g.winners,winner?[winner]:[]);
    assert.equal(g.events.find(e=>e.type==='discharge').kind,kind);
  }
});

test('穿墙脉冲能横向躲避并服从友伤和护盾，首领能够对墙后的对手发射',()=>{
  for(const [ff,shield,dodge] of [[true,true,false],[true,false,false],[false,false,false],[false,false,true]]) {
    const g=match(arena,{teams:true,friendlyFire:ff});
    g.maze.walls.push({x1:160,y1:0,x2:160,y2:384});
    const [p,enemy]=g.tanks;
    const ally={...enemy,id:'ally',team:p.team,x:184,shield,stats:{...enemy.stats}};
    g.tanks.push(ally);collect(g,'phase');
    const cmd=arena.botAction(arena.observe(g,p.id),'boss');
    assert.equal(cmd.fire,!ff);
    fire(g);enemy.angle=Math.PI/2;
    for(let i=0;i<20;i++)arena.step(g,{p2:{forward:dodge}});
    if(ff){assert.equal(ally.alive,shield);assert.equal(ally.shield,false);assert.equal(enemy.alive,true);}
    else {assert.equal(ally.alive,true);assert.equal(enemy.alive,dodge);}
  }
});

test('一包含五枚地雷，冷却及在场上限不会多扣库存；放完后可用普通炮',()=>{
  const g=match(arena,{maxBullets:1}),p=g.tanks[0];
  collect(g,'mine');assert.equal(p.weaponAmmo,5);
  const firstPack=[];
  for(let left=4;left>=0;left--) {
    p.y+=32;fire(g);
    firstPack.push(g.bullets.at(-1).id);
    assert.equal(p.weaponAmmo,left);assert.equal(p.weapon,left?'mine':null);
    fire(g);assert.equal(p.weaponAmmo,left);
    ticks(g,12);
  }
  assert.equal(new Set(firstPack).size,5);
  const loaded=arena.snapshot(g).tanks[0];
  assert.equal(loaded.activeMines,5);assert.equal(loaded.bulletsInFlight,0);assert.equal(loaded.mineLimit,5);
  fire(g);assert.equal(g.bullets.filter(b=>b.kind==='shell').length,1);
  collect(g,'mine');ticks(g,13);fire(g);
  assert.equal(p.weaponAmmo,5);assert.equal(p.cooldown,0);
  g.bullets.find(b=>b.id===firstPack[0]).life=1;
  arena.step(g);p.y+=10;fire(g);assert.equal(p.weaponAmmo,4);
  assert.equal(arena.observe(g,p.id).self.activeMines,5);
});

test('新首领可在非直射角度使用电磁炮折线击中目标',()=>{
  const g=match(),[p,q]=g.tanks;
  Object.assign(p,{x:100,y:100,angle:Math.PI/4});
  Object.assign(q,{x:100,y:274});
  g.maze.walls.push({x1:192,y1:0,x2:192,y2:384},
    {x1:0,y1:192,x2:128,y2:192});
  collect(g,'rail');const cmd=arena.botAction(arena.observe(g,p.id),'boss');
  assert.ok(cmd.fire);arena.step(g,{p1:cmd});ticks(g,16);assert.equal(p.stats.kills,1);
});
