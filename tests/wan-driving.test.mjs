import test from 'node:test';
import assert from 'node:assert/strict';
import * as physics from '../engine/drive.mjs';
import {createGame,step} from '../engine/index.mjs';
import {GuestDrive} from '../web/guest-drive.js';
import {WanMotion} from '../web/wan-motion.js';
import {LiveMotion} from '../web/controls.js';

const maze={cols:8,rows:5,cell:64,width:512,height:320,walls:[]};
const rules={tankSpeed:64,turnSpeed:3,maxBounces:4};
const tank=(x=100,extra={})=>({id:'p2',x,y:120,angle:0,alive:true,boost:0,...extra});
const frame=(tick,t=tank(),extra={})=>({maze,tick,round:1,phase:'playing',seed:72,countdownTicks:0,tanks:[t],bullets:[],...extra});
const close=(a,b,d=.001)=>assert.ok(Math.abs(a-b)<d,`预期 ${b}，实测 ${a}`);
function driver() {const drive=new GuestDrive();drive.physics=physics;return drive;}

test('松按与转向立即进入客机画面，迟到的权威姿态按已采样序号逐一校正',()=>{
  const d=driver(),initial=frame(0);
  d.accept(initial,'p2',rules,-1,0,0);
  d.command('p2',1,{forward:true},50);
  close(d.frame(initial,66).tanks[0].x,101.024);
  d.accept(frame(2),'p2',rules,-1,0,140);
  close(d.pose(150).x,106.4);assert.equal(initial.tanks[0].x,100);
  d.accept(frame(7,tank(106.4)),'p2',rules,1,5,280);
  close(d.pose(280).x,114.72);
  d.command('p2',2,{},300);close(d.pose(315).x,116);
  d.accept(frame(10,tank(112.8)),'p2',rules,1,5,340);close(d.pose(342).x,116);
  // 服务端由于回程抖动提前一拍收到松键，客机平滑消除误差并最终静止在裁判位置。
  d.accept(frame(11,tank(112.8)),'p2',rules,2,11,365);
  close(d.pose(365).x,116);close(d.pose(460).x,112.8);
  d.command('p2',3,{right:true,back:true,fire:true},470);
  const moving=d.frame(frame(11),485);
  assert.ok(moving.tanks[0].x<112.8 && moving.tanks[0].angle>0);
  assert.equal(moving.bullets.length,0);
});

test('预测复用裁判的转弯、倒车、加速与滑墙，不移动其他车，不预测击毁和道具',()=>{
  for(const keys of [{forward:true,right:true},{back:true,left:true},{forward:true}]) {
    const g=createGame({powerups:false},[{},{}],551);
    g.maze={...maze,walls:[{x1:121,y1:60,x2:121,y2:240}]};
    const [obstacle,me]=g.tanks;
    Object.assign(me,tank(100,{boost:2}));Object.assign(obstacle,{x:60,y:120});
    const initial=frame(0,{...me},{maze:g.maze,tanks:[{...obstacle},{...me}]});
    const d=driver();d.accept(initial,'p2',g.config,-1,0,0);d.command('p2',1,keys,0);
    for(let i=1;i<=5;i++) {
      step(g,{p2:keys});
      const predicted=d.frame(initial,i*1000/30);
      const pose=predicted.tanks[1];
      close(pose.x,me.x);close(pose.y,me.y);close(pose.angle,me.angle);
      assert.equal(predicted.tanks[0],initial.tanks[0]);assert.equal(pose.boost,2);
    }
  }
});

test('失联很久停止外推，倒数/击毁/复活/换局及复位不会延续旧按键；电磁瞄线与新朝向一致',()=>{
  const d=driver(),beam=frame(7,tank(92,{weapon:'rail',aimPath:[{x:92,y:120},{x:512,y:120}]}));
  d.accept(beam,'p2',rules,-1,0,0);d.command('p2',2,{forward:true,right:true},0);
  const tankAt=d.frame(beam,50).tanks[0];assert.ok(tankAt.angle>0);
  close(tankAt.aimPath[0].x,tankAt.x);close(tankAt.aimPath[0].y,tankAt.y);
  assert.ok(tankAt.aimPath[1].y>tankAt.y);
  assert.deepEqual(d.pose(900),d.pose(1200));assert.equal(d.animating(750),false);
  for(const [t,extra] of [[tank(92,{alive:false}),{}],[tank(180),{countdownTicks:3}],[tank(180),{phase:'intermission'}]]) {
    const f=frame(16,t,extra);d.accept(f,'p2',rules,2,9,1100);assert.equal(d.frame(f,1140),f);
  }
  const round=frame(17,tank(270),{round:2});d.accept(round,'p2',rules,2,9,1200);
  assert.equal(d.frame(round,1270).tanks[0].x,270);
  d.clear();assert.equal(d.frame(round,1300),round);
});

test('抖动时敌车与在途弹按连续时钟播放，反弹隔断，出生/消失/阵亡即时可见',()=>{
  const w=new WanMotion(),old=new LiveMotion(),schedule=new Map([[0,0],[60,2],[140,4],[160,6],[320,8],[340,10],[400,12]]);
  let lastW,lastOld,maxW=0,maxOld=0;
  for(let now=0;now<=470;now+=10) {
    if(schedule.has(now)){
      const tick=schedule.get(now),f=frame(tick,tank(100+tick*2));w.accept(f,now,true);old.accept(f,now,true);
    }
    const x=w.sample(now).tanks[0].x,oldX=old.sample(now).tanks[0].x;
    if(lastW!=null){maxW=Math.max(maxW,x-lastW);maxOld=Math.max(maxOld,oldX-lastOld);assert.ok(x>=lastW);}
    lastW=x;lastOld=oldX;
  }
  assert.ok(maxW<1.1 && maxOld>3.9,`单帧跳动：新 ${maxW} / 旧 ${maxOld}`);
  const shot=(x,vx,bounces)=>({id:9,kind:'shell',x,y:40,owner:'p1',vx,vy:0,bounces});
  w.clear();w.accept(frame(0),0,true);
  w.accept(frame(2,tank(),{bullets:[shot(160,100,0)]}),65,true);
  assert.equal(w.sample(65).bullets[0].x,160);
  w.accept(frame(4,tank(),{bullets:[shot(157,-100,1)]}),133,true);
  assert.equal(w.sample(142).bullets[0].x,160);
  const confirmed=frame(6,tank(100,{alive:false}));w.accept(confirmed,180,true);
  assert.equal(w.sample(181).tanks[0].alive,false);assert.equal(w.sample(181).bullets.length,0);
});
