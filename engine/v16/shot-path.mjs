import {travel} from './physics.mjs';

// 首帧从车体中心额外扫到炮口，贴墙时也在这段行程中反弹。
export const MUZZLE_TRAVEL = 14;
const single = Object.freeze([0]);
const pair = Object.freeze([-.12,.12]);
const fan = Object.freeze([-.23,0,.23]);
const empty = Object.freeze([]);

export function shotOffsets(kind, freeSlots) {
  if (freeSlots<=0) return empty;
  if (kind!=='spread' || freeSlots===1) return single;
  return freeSlots===2 ? pair : fan;
}

export function traceShell(maze, tank, rules, offset=0) {
  const speed = rules.bulletSpeed;
  const angle = tank.angle + offset;
  const shot = {x:tank.x, y:tank.y, vx:Math.cos(angle)*speed, vy:Math.sin(angle)*speed, bounces:0};
  const path = [];
  travel(maze, shot, rules.bulletLife + MUZZLE_TRAVEL/speed, rules.maxBounces, (start,dx,dy) => {
    if (!path.length) {
      const length = Math.hypot(dx,dy);
      const muzzle = length ? Math.min(1,MUZZLE_TRAVEL/length) : 0;
      path.push({x:start.x + dx*muzzle, y:start.y + dy*muzzle});
    }
    path.push({x:start.x + dx, y:start.y + dy});
  });
  return path;
}
