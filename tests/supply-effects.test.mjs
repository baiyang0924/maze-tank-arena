import test from 'node:test';
import assert from 'node:assert/strict';
import {createGame, step, snapshot, observe, botAction, normalizeConfig, TICK_RATE} from '../engine/index.mjs';

function match(config={}, seats=[{team:1},{team:2}]) {
  const g=createGame({powerups:true,powerupSeconds:60,selfDamage:false,...config},seats,'workshop');
  g.maze={cols:8,rows:6,cell:64,width:512,height:384,walls:[]};
  Object.assign(g.tanks[0],{x:100,y:160,angle:0});
  Object.assign(g.tanks[1],{x:400,y:300,angle:Math.PI});
  return g;
}
function advance(g,n,actions) {for(let i=0;i<n;i++)step(g,actions);}
function pickup(g,type) {
  const {x,y}=g.tanks[0];
  g.items.push({x,y,type,id:g.nextObject++});
  step(g);
}
function projectile(g,kind,owner,x,y,extras={}) {
  const bullet={id:g.nextObject++,kind,owner:owner.id,team:owner.team,x,y,
    vx:0,vy:-90,life:120,bounces:0,...extras};
  g.bullets.push(bullet);
  return bullet.id;
}

test('自选补给按整批与间隔投放，达到上限后只在下批补空位，小地图用尽空地时停止',()=>{
  function progression() {
    const config={powerups:true,powerupPool:['pulse','boost'],powerupSeconds:3,powerupBatch:3,powerupLimit:5,cols:4,rows:4};
    const g=createGame(config,[{},{}],33);
    advance(g,59);assert.equal(g.items.length,0);
    step(g);assert.equal(g.items.length,3);
    advance(g,89);assert.equal(g.items.length,3);
    step(g);assert.equal(g.items.length,5);
    advance(g,90);assert.equal(g.items.length,5);
    g.items.splice(0,2);
    advance(g,89);assert.equal(g.items.length,3);step(g);assert.equal(g.items.length,5);
    assert.deepEqual(new Set(g.items.map(i=>i.type)),new Set(config.powerupPool));
    return g.items;
  }
  assert.deepEqual(progression(),progression());
  const tiny=createGame({cols:4,rows:4,powerups:true,powerupSeconds:1,powerupBatch:8,powerupLimit:32},[{},{}],22);
  advance(tiny,120);
  assert.equal(tiny.items.length,14);
  assert.equal(new Set([...tiny.items,...tiny.tanks].map(p=>p.x+','+p.y)).size,16);
  for(const [key,lo,hi] of [['powerupBatch',1,8],['powerupLimit',1,32],['powerupSeconds',1,60]]) {
    for(const n of [lo,hi])assert.equal(normalizeConfig({[key]:n})[key],n);
    for(const n of [lo-1,1.5,hi+1])assert.throws(()=>normalizeConfig({[key]:n}));
  }
  assert.throws(()=>normalizeConfig({powerups:true,powerupPool:[]}));
  assert.deepEqual(normalizeConfig({powerups:false,powerupPool:[]}).powerupPool,[]);
});

test('涡轮自动生效，前后行驶同速；可刷新、叠加且最后一帧仍提速',()=>{
  const g=match(),t=g.tanks[0],base=g.config.tankSpeed/TICK_RATE;
  pickup(g,'pulse');pickup(g,'shield');pickup(g,'rapid');pickup(g,'boost');
  assert.equal(t.weapon,'pulse');assert.equal(t.shield,true);assert.ok(t.rapid>0);
  const x=t.x;
  step(g,{p1:{forward:true}});assert.ok(Math.abs(t.x-x-1.5*base)<1e-7);
  step(g,{p1:{back:true}});assert.ok(Math.abs(t.x-x)<1e-7);
  pickup(g,'boost');assert.equal(t.boost,150);assert.equal(g.events.find(e=>e.item==='boost').refreshed,true);
  advance(g,149);assert.equal(t.boost,1);
  step(g,{p1:{forward:true}});assert.ok(Math.abs(t.x-x-1.5*base)<1e-7);
  assert.equal(t.boost,0);assert.equal(g.events.find(e=>e.item==='boost').reason,'expired');
  step(g,{p1:{back:true}});assert.ok(Math.abs(t.x-x-.5*base)<1e-7);
  pickup(g,'boost');g.remainingTicks=1;step(g);assert.equal(t.boost,0);
});

test('拦截脉冲过滤射程、墙壁、阵营和弹种；满弹位时仍生效，被拦截导弹只尾爆一次',()=>{
  const g=match({teams:true,maxBullets:1},[{team:1},{team:2},{team:1}]),[me,enemy,friend]=g.tanks;
  Object.assign(friend,{x:300,y:300});pickup(g,'pulse');
  g.maze.walls=[{x1:140,y1:100,x2:140,y2:205}];
  const remove=[projectile(g,'missile',enemy,120,130),projectile(g,'shell',enemy,100,80),projectile(g,'burst',enemy,70,160)];
  const keep=[projectile(g,'shell',enemy,100,79),projectile(g,'shell',enemy,158,160),
    projectile(g,'shell',friend,90,135),projectile(g,'shell',me,70,150),
    projectile(g,'mine',enemy,70,170,{arm:22}),projectile(g,'rail',enemy,118,150,{charge:16,path:[{x:118,y:150},{x:118,y:0}]}),
    projectile(g,'phase',enemy,118,180,{charge:17,path:[{x:118,y:180},{x:118,y:0}]})];
  assert.equal(botAction(observe(g,me.id),'boss').fire,true);
  step(g,{p1:{fire:true}});assert.equal(me.weapon,null);
  assert.equal(g.events.find(e=>e.type==='pulse').removed,remove.length);
  assert.deepEqual(g.bullets.map(b=>b.id).sort((a,b)=>a-b),keep.sort((a,b)=>a-b));
  assert.equal(g.events.filter(e=>e.type==='missileBurst' && e.reason==='intercepted').length,1);
  assert.equal(snapshot(g).flashes.find(f=>f.kind==='pulse').radius,80);
  step(g);assert.equal(g.events.some(e=>e.type==='missileBurst'),false);
});

test('同帧发射与拦截在两种席位顺序都一致',()=>{
  for(const player of [0,1]) {
    const g=match(),me=g.tanks[player],enemy=g.tanks[1-player];
    Object.assign(me,{x:120,y:120,weapon:'pulse',weaponAmmo:1});
    Object.assign(enemy,{x:165,y:120,angle:Math.PI});
    step(g,{p1:{fire:true},p2:{fire:true}});
    assert.equal(g.bullets.length,0);assert.equal(g.events.find(e=>e.type==='pulse').removed,1);
    assert.equal(me.alive,true);
  }
});

test('三连发只需一次开火，随实际朝向分三次发射，遵守弹位与阵亡状态',()=>{
  const g=match(),t=g.tanks[0];pickup(g,'burst');
  const shots=[];
  for(let i=0;i<12;i++) {
    step(g,{p1:{fire:i===0,right:i>0}});
    if(g.events.some(e=>e.kind==='burst'))shots.push([i,g.bullets.at(-1).vy]);
  }
  assert.deepEqual(shots.map(s=>s[0]),[0,4,8]);assert.ok(shots[0][1]<shots[1][1] && shots[1][1]<shots[2][1]);
  assert.equal(t.stats.shots,3);assert.equal(t.weapon,null);
  for(const maxBullets of [1,2]) {
    const limited=match({maxBullets}),p=limited.tanks[0];pickup(limited,'burst');
    for(let i=0;i<maxBullets;i++)projectile(limited,'shell',p,200,230);
    step(limited,{p1:{fire:true}});assert.equal(p.weaponAmmo,3);assert.equal(p.stats.shots,0);
    limited.bullets=[];step(limited,{p1:{fire:true}});advance(limited,8);
    assert.equal(p.stats.shots,maxBullets);assert.equal(p.weapon,null);
  }
  const loss=match(),[p,enemy]=loss.tanks;pickup(loss,'burst');
  projectile(loss,'shell',enemy,p.x,p.y,{vx:90,vy:0});
  step(loss,{p1:{fire:true}});assert.equal(p.alive,false);assert.equal(p.burstActive,false);
  advance(loss,14);assert.equal(p.stats.shots,1);
});
