import test from 'node:test';
import assert from 'node:assert/strict';
import * as current from '../engine/index.mjs';
import * as v15 from '../engine/v15/index.mjs';
import {hullHitTime, movingHullHitTime} from '../engine/physics.mjs';
import {beamImpact} from '../engine/weapons.mjs';

function arena(engine=current,config={}) {
  const g=engine.createGame({cols:12,rows:8,targetScore:1,maxRounds:1,...config},[{id:'p1'},{id:'p2'}],160);
  g.maze={cols:12,rows:8,cell:64,width:768,height:512,walls:[]};
  Object.assign(g.tanks[0],{x:348,y:250,angle:0});
  Object.assign(g.tanks[1],{x:720,y:440,angle:0});
  return g;
}
function shot(g,values) {
  const b={id:g.nextObject++,owner:'p1',team:1,kind:'shell',vx:900,vy:0,bounces:0,life:90,...values};
  g.bullets.push(b);
  return b;
}
function close(a,b,epsilon=1e-7){assert.ok(Math.abs(a-b)<epsilon,`${a} 与 ${b} 不符`);}

test('默认和自定义车速下前后等距，旧录像保留原倒车行程',()=>{
  for(const speed of [30,64,180]) {
    for(const [engine,reverse] of [[v15,.72],[current,1]]) {
      const g=arena(engine,{tankSpeed:speed});
      const t=g.tanks[0],start=t.x;
      for(let n=0;n<30;n++)engine.step(g,{p1:{forward:true}});
      close(t.x-start,speed);
      for(let n=0;n<30;n++)engine.step(g,{p1:{back:true}});
      close(t.x-start,speed*(1-reverse));
      const stopped=t.x;
      engine.step(g,{p1:{forward:true,back:true}});
      close(t.x,stopped);
    }
  }
});

test('实际炮弹对车侧擦过、车头命中，所有外观采用相同朝向轮廓',()=>{
  for(const skin of ['classic','scout','heavy'])for(const angle of [0,Math.PI/2]) {
    const g=arena(),target=g.tanks[1];
    Object.assign(target,{x:150,y:200,angle,skin});
    shot(g,{x:134,y:210.8,kind:skin==='scout'?'spread':'shell'});
    current.step(g);
    assert.equal(target.alive,angle===0);
  }
  const old=arena(v15);Object.assign(old.tanks[1],{x:150,y:200,angle:0});
  shot(old,{x:134,y:210.8});v15.step(old);
  assert.equal(old.tanks[1].alive,false);
});

test('旋转圆角边缘的精确首次接触，瞄准标记、炮管和圆角外的空隙可擦过',()=>{
  const tank={x:130,y:140,angle:0};
  for(const angle of [0, .43, Math.PI/2, -2.76]) {
    tank.angle=angle;
    const cs=Math.cos(angle),sn=Math.sin(angle);
    const check=(u,v,du,dv)=>hullHitTime(tank.x+u*cs-v*sn,tank.y+u*sn+v*cs,du*cs-dv*sn,du*sn+dv*cs,tank);
    assert.equal(check(10.8,8.8,0,0),Infinity);
    assert.equal(check(10,8,0,0),0);
    assert.equal(check(15,0,1,0),Infinity);
    assert.equal(check(-15,0,-1,0),Infinity);
    close(check(-24,9,40,0),(24-7.2-Math.sqrt(4.6**2-3.8**2))/40);
    close(check(-24,0,40,0),(24-11.8)/40);
    close(check(0,-24,0,40),(24-9.8)/40);
  }
});

test('已在飞行的高速弹按本帧的相对运动判定，驶入与驶出炮线均按发生时刻',()=>{
  for(const entering of [true,false]) {
    const g=arena(current,{tankSpeed:180}),target=g.tanks[1];
    Object.assign(target,{x:114,y:entering?106:100,angle:-Math.PI/2});
    shot(g,{x:100,y:entering?90:91.7});
    current.step(g,{p2:entering?{forward:true}:{back:true}});
    close(target.y,entering?100:106);
    assert.equal(target.alive,entering);
  }
  // 一帧内车角转过弹芯，即使起止两个姿态都没有碰到也要按中途命中。
  const old={x:0,y:0,angle:-.133},turned={x:0,y:0,angle:.133};
  const corner=Math.atan2(5.2,7.2),x=13.44*Math.cos(corner),y=13.44*Math.sin(corner);
  assert.equal(hullHitTime(x,y,0,0,old),Infinity);
  assert.equal(hullHitTime(x,y,0,0,turned),Infinity);
  const at=movingHullHitTime(x,y,0,0,turned,2,old,0,1);
  assert.ok(at>0 && at<1);
});

test('反弹后的扫掠可命中装甲或沿车侧掠过，同帧光束在自身弹芯边界停止',()=>{
  for(const grazing of [false,true]) {
    const g=arena(),t=g.tanks[1];
    g.maze.walls.push({x1:160,x2:160,y1:0,y2:512});
    Object.assign(t,{x:127,y:200,angle:0});
    const b=shot(g,{x:142,y:grazing?210:200});
    current.step(g);
    assert.equal(t.alive,grazing);assert.equal(b.bounces,1);
  }
  const g=arena(),t=g.tanks[1];
  Object.assign(t,{x:120,y:160,angle:0});
  for(const kind of ['rail','phase']) {
    const b={owner:'p1',team:1,kind};
    const hit=offset=>beamImpact(g,b,[{x:50,y:t.y+offset},{x:200,y:t.y+offset}]);
    assert.equal(hit(8.85),null);
    assert.equal(hit(8.75).victim.id,t.id);
    close(hit(0).point.x,109.2);
  }
});
