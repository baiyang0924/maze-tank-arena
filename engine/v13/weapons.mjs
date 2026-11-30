import {BODY_RADIUS, SHOT_RADIUS} from '../v1/maze.mjs';
import {circleTime, firstWall, wrap} from '../v1/physics.mjs';
import {TICK_RATE} from './config.mjs';

const canHit = (g, b, tank) => tank.alive && (tank.id === b.owner
  ? g.config.selfDamage && (b.bounces > 0 || (b.kind === 'mine' && b.ownerLeft))
  : !g.config.teams || g.config.friendlyFire || tank.team !== b.team);

export function spawnShots(g, t, freeSlots) {
  const kind = t.weapon || 'shell';
  const angles = kind === 'spread'
    ? (freeSlots >= 3 ? [-0.23, 0, 0.23] : freeSlots === 2 ? [-0.12, 0.12] : [0])
    : [0];
  for (const offset of angles) {
    const angle = t.angle + offset;
    const speed = g.config.bulletSpeed * (kind === 'missile' ? 0.92 : 1);
    const b = {id:g.nextObject++, owner:t.id, team:t.team, x:t.x, y:t.y,
      vx:Math.cos(angle)*speed, vy:Math.sin(angle)*speed, life:g.config.bulletLife*TICK_RATE,
      bounces:0, rapid:t.rapid>0, fresh:true, kind};
    if (kind === 'rail') {
      // 锁定开火瞬间的线段。预警和实际射线共用墙面截点，角色仍可在蓄能期间离开。
      const length = Math.hypot(g.maze.width, g.maze.height);
      const dx = Math.cos(angle)*length, dy = Math.sin(angle)*length;
      const fraction = firstWall(g.maze, t.x, t.y, dx, dy)?.t ?? 1;
      Object.assign(b, {vx:0, vy:0, endX:t.x+dx*fraction, endY:t.y+dy*fraction, charge:17});
    } else if (kind === 'mine') {
      Object.assign(b, {vx:0, vy:0, arm:27, ownerLeft:false, life:12*TICK_RATE});
    }
    g.bullets.push(b);
  }
  t.weapon = null;
  t.stats.shots += angles.length;
  g.events.push({type:'shot', id:t.id, kind, rapid:t.rapid>0});
}

export function firstVictim(g, b, x, y, dx, dy) {
  let soonest = Infinity, victim = null;
  for (const t of g.tanks) {
    if (!canHit(g, b, t)) continue;
    const at = circleTime(x,y,dx,dy,t.x,t.y,BODY_RADIUS+SHOT_RADIUS);
    if (at < soonest) { soonest = at; victim = t; }
  }
  return victim;
}

export function steerMissile(g, b) {
  let closest = Infinity, target;
  for (const tank of g.tanks) {
    if (!tank.alive || tank.id === b.owner || (g.config.teams && tank.team === b.team)) continue;
    const dx = tank.x-b.x, dy = tank.y-b.y, distance = dx*dx+dy*dy;
    if (distance < closest && !firstWall(g.maze,b.x,b.y,dx,dy)) { closest = distance; target = tank; }
  }
  if (!target) return;
  const angle = Math.atan2(b.vy,b.vx), speed = Math.hypot(b.vx,b.vy);
  const turn = wrap(Math.atan2(target.y-b.y,target.x-b.x)-angle);
  const next = angle + Math.max(-0.055,Math.min(0.055,turn));
  b.vx = Math.cos(next)*speed; b.vy = Math.sin(next)*speed;
}

// 特殊武器也把命中加入当前帧的同一结算队列。护盾、友伤和同时击毁均沿用房间规则。
export function advanceStationary(g,b,shooter,pending) {
  if (b.kind === 'rail') {
    if (--b.charge > 0) return true;
    const target = firstVictim(g,b,b.x,b.y,b.endX-b.x,b.endY-b.y);
    if (target) pending.push({shooter,victim:target});
    g.flashes.push({kind:'rail',x:b.x,y:b.y,endX:b.endX,endY:b.endY,until:g.tick+5});
    g.events.push({type:'discharge',id:b.owner});
    return false;
  }
  if (Math.hypot(shooter.x-b.x,shooter.y-b.y)>32) b.ownerLeft=true;
  if (--b.life <= 0) return false;
  if (b.arm > 0) { b.arm--; return true; }
  const nearby = g.tanks.filter(t => canHit(g,b,t) && Math.hypot(t.x-b.x,t.y-b.y)<=29 &&
    !firstWall(g.maze,b.x,b.y,t.x-b.x,t.y-b.y,0));
  if (!nearby.length) return true;
  for (const victim of nearby) pending.push({shooter,victim});
  g.flashes.push({kind:'mine',x:b.x,y:b.y,until:g.tick+5});
  g.events.push({type:'detonate',id:b.owner});
  return false;
}
