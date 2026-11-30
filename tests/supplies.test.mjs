import test from 'node:test';
import assert from 'node:assert/strict';
import * as arena from '../engine/index.mjs';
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
  assert.equal(survives(arena,18),true);assert.equal(survives(arena,19),false);
});

test('六种补给全部有图鉴，固定种子每袋各一种，特殊武器不能被下一个拾取强行替换',()=>{
  const g=match(arena,{powerupSeconds:1});
  const ids=[];
  for(let n=0;n<180;n++){arena.step(g);if(g.items.length)ids.push(g.items.pop().type);}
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
    const g=match();if(scenario==='wall')g.maze.walls.push({x1:192,y1:0,x2:192,y2:384});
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
