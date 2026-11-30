import test from 'node:test';
import assert from 'node:assert/strict';
import {LiveMotion} from '../web/controls.js';

const tank = (x, angle = 0) => ({id:'p1',alive:true,x,y:20,angle});
const bullet = (x, vx = 120, bounces = 0) => ({id:7,owner:'p1',x,y:30,vx,vy:0,bounces});
const frame = (tick, pose, bullets = [], extra = {}) => ({
  tick,phase:'playing',countdownTicks:0,seed:212,round:1,tanks:[pose],bullets,...extra,
});
const deg = d => d*Math.PI/180;

test('换向及新输入从到包瞬间的屏幕位置连续绘制，并在短时内到达裁判位置', () => {
  const m = new LiveMotion(), owned = new Set(['p1']);
  m.accept(frame(0,tank(20,0)),0,true);
  m.accept(frame(2,tank(24,.18)),67,true);
  const moving=m.sample(100).tanks[0];
  assert.ok(moving.x>20 && moving.x<24);
  const before=m.sample(108).tanks[0];
  m.accept(frame(3,tank(22,-.1)),108,true,owned);
  assert.deepEqual(m.sample(108).tanks[0],before);
  const mid=m.sample(125).tanks[0];
  assert.ok(mid.x<before.x && mid.x>22 && mid.angle<before.angle && mid.angle>-.1);
  assert.equal(m.sample(143).tanks[0].x,22);
  m.accept(frame(5,tank(18,-.2)),176,true);
  const onScreen=m.sample(182).tanks[0];
  m.accept(frame(6,tank(17,-.25)),182,true);
  assert.deepEqual(m.sample(182).tanks[0],onScreen);
  assert.equal(m.sample(215).tanks[0].x,17);
});

test('转向以最短弧穿过正负 π，结束时精确使用裁判角度', () => {
  const m = new LiveMotion();
  m.accept(frame(1,tank(20,deg(176))),0,true);
  m.accept(frame(2,tank(20,deg(179))),33,true);
  const next = frame(3,tank(20,deg(-178)));
  m.accept(next,66,true);
  const mid = m.sample(83).tanks[0];
  assert.ok(Math.abs(Math.PI-Math.abs(mid.angle)) < deg(1));
  assert.equal(m.sample(105),next);
});

test('炮弹直线插值；新弹、反弹、消失、坦克被击毁和出生在首个权威帧即时更新', () => {
  const m = new LiveMotion();
  m.accept(frame(0,tank(20)),0,true);
  const fired = frame(1,tank(20),[bullet(35)]);
  m.accept(fired,33,true);
  assert.equal(m.sample(33),fired);
  m.accept(frame(3,tank(20),[bullet(43)]),100,true);
  assert.ok(Math.abs(m.sample(133).bullets[0].x-39) < .1);
  const hit = frame(4,{...tank(20),alive:false},[bullet(42,-120,1)]);
  m.accept(hit,134,true);
  assert.equal(m.sample(134),hit);
  const spawn = frame(6,tank(222),[]);
  m.accept(spawn,200,true);
  assert.equal(m.sample(200),spawn);
});

test('暂停、倒数、换局换图、重连与长时间缺帧丢弃插值', () => {
  const cases = [
    [frame(4,tank(50)),133,false], [frame(4,tank(50),[],{countdownTicks:10}),133,true],
    [frame(4,tank(50),[],{round:2}),133,true], [frame(4,tank(50),[],{seed:8}),133,true],
    [frame(4,tank(50),[],{phase:'intermission'}),133,true], [frame(1,tank(50)),133,true],
    [frame(8,tank(50)),130,true], [frame(4,tank(50)),400,true],
  ];
  for (const [next,now,active] of cases) {
    const m = new LiveMotion();
    m.accept(frame(0,tank(20)),0,true);
    m.accept(frame(2,tank(25)),67,true);
    m.accept(next,now,active);
    assert.equal(m.sample(now),next);
    m.clear();
    assert.equal(m.sample(now),null);
  }
});
