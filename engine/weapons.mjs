import {MUZZLE_TRAVEL, shotOffsets} from './shot-path.mjs';
import {movingHullHitTime, projectileHitRadius, firstWall, wrap} from './physics.mjs';
import {TICK_RATE,WEAPON_RULES} from './config.mjs';

const canHit = (g, b, tank) => tank.alive && (tank.id === b.owner
  ? g.config.selfDamage && (b.bounces > 0 || (b.kind === 'mine' && b.ownerLeft))
  : !g.config.teams || g.config.friendlyFire || tank.team !== b.team);

export const BEAM_CHARGE = Object.freeze({rail:17, phase:21});
export const MINE_PACK = 5;

export function addFlash(g,kind,duration,data) {
  g.flashes.push({id:g.nextFlash++,kind,born:g.tick,until:g.tick+duration,...data});
}

// 地图内墙和外框使用相同的几何截点。穿墙光束只查询外框，折射光束逐段找最近的墙。
// 每段从车体或上一折点出发，离墙的极小偏移只用于几何查询，不改变显示出的折点。
export function beamPath(maze,pose,kind,maxBounces) {
  const path=[{x:pose.x,y:pose.y}];
  let x=pose.x,y=pose.y,vx=Math.cos(pose.angle),vy=Math.sin(pose.angle);
  const limit=kind==='rail'?Math.min(3,maxBounces):0;
  for(let n=0;n<=limit;n++) {
    const toX=Math.abs(vx)<1e-10?Infinity:((vx>0?maze.width:0)-x)/vx;
    const toY=Math.abs(vy)<1e-10?Infinity:((vy>0?maze.height:0)-y)/vy;
    const distance=Math.min(toX,toY);
    const dx=distance*vx,dy=distance*vy;
    const hit=kind==='rail'?firstWall(maze,x,y,dx,dy):null;
    const fraction=hit?.t??1;
    x+=dx*fraction;y+=dy*fraction;
    path.push({x,y});
    if(n===limit)break;
    const nx=hit?hit.nx:(toX<=toY+1e-8?-Math.sign(vx):0);
    const ny=hit?hit.ny:(toY<=toX+1e-8?-Math.sign(vy):0);
    if(nx) {vx=-vx;x+=nx*.0001;}
    if(ny) {vy=-vy;y+=ny*.0001;}
  }
  return path;
}

export function beamImpact(g,b,path) {
  for(let i=1;i<path.length;i++) {
    const from=path[i-1],to=path[i],dx=to.x-from.x,dy=to.y-from.y;
    const hit=firstImpact(g,{...b,bounces:i-1},from.x,from.y,dx,dy);
    if(hit)return {victim:hit.victim,index:i,point:{x:from.x+hit.at*dx,y:from.y+hit.at*dy}};
  }
  return null;
}

export function spawnShots(g, t, freeSlots) {
  const kind = t.weapon || 'shell';
  const angles = shotOffsets(kind,freeSlots);
  for (const offset of angles) {
    const angle = t.angle + offset;
    const speed = g.config.bulletSpeed * (kind === 'missile' ? 0.92 : 1);
    const b = {id:g.nextObject++, owner:t.id, team:t.team, x:t.x, y:t.y,
      vx:Math.cos(angle)*speed, vy:Math.sin(angle)*speed, life:g.config.bulletLife*TICK_RATE,
      bounces:0, rapid:t.rapid>0, fresh:true, kind};
    if (Object.hasOwn(BEAM_CHARGE,kind)) {
      const path=beamPath(g.maze,t,kind,g.config.maxBounces),end=path.at(-1);
      Object.assign(b,{vx:0,vy:0,path,endX:end.x,endY:end.y,charge:BEAM_CHARGE[kind]});
    } else if (kind === 'mine') {
      Object.assign(b, {vx:0, vy:0, arm:27, ownerLeft:false, life:12*TICK_RATE});
    }
    g.bullets.push(b);
  }
  if(t.weapon) {
    t.weaponAmmo-=1;
    if(t.weaponAmmo<=0) {t.weapon=null;t.weaponAmmo=0;}
  }
  if(kind!=='mine') {
    const dx=MUZZLE_TRAVEL*Math.cos(t.angle),dy=MUZZLE_TRAVEL*Math.sin(t.angle);
    const f=firstWall(g.maze,t.x,t.y,dx,dy)?.t??1;
    addFlash(g,'muzzle',4,{x:t.x+f*dx,y:t.y+f*dy,angle:t.angle,weaponKind:kind,tankId:t.id});
  }
  t.stats.shots += angles.length;
  g.events.push({type:'shot', id:t.id, kind, rapid:t.rapid>0});
}

export function firstImpact(g,b,x,y,dx,dy,previous,from=0,to=1) {
  const radius=projectileHitRadius(b.kind);
  let soonest = Infinity, victim = null;
  for (const t of g.tanks) {
    if (!canHit(g, b, t)) continue;
    const at = movingHullHitTime(x,y,dx,dy,t,radius,previous?.get(t.id),from,to);
    if (at < soonest) { soonest = at; victim = t; }
  }
  return victim ? {victim,at:soonest} : null;
}

export function pulseReaches(maze,tank,b,teams) {
  if(b.owner===tank.id || (teams && b.team===tank.team) || b.kind==='mine' || Object.hasOwn(BEAM_CHARGE,b.kind))return false;
  const dx=b.x-tank.x,dy=b.y-tank.y;
  return dx*dx+dy*dy<=WEAPON_RULES.pulseRadius**2 && !firstWall(maze,tank.x,tank.y,dx,dy,0);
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
  if (Object.hasOwn(BEAM_CHARGE,b.kind)) {
    if (--b.charge > 0) return true;
    const impact=beamImpact(g,b,b.path);
    const path=impact?[...b.path.slice(0,impact.index),impact.point]:b.path;
    if(impact)pending.push({shooter,victim:impact.victim});
    const end=path.at(-1);
    addFlash(g,b.kind,6,{x:b.x,y:b.y,endX:end.x,endY:end.y,path});
    g.events.push({type:'discharge',id:b.owner,kind:b.kind});
    return false;
  }
  if (Math.hypot(shooter.x-b.x,shooter.y-b.y)>32) b.ownerLeft=true;
  if (--b.life <= 0) return false;
  if (b.arm > 0) { b.arm--; return true; }
  const nearby = g.tanks.filter(t => canHit(g,b,t) && Math.hypot(t.x-b.x,t.y-b.y)<=29 &&
    !firstWall(g.maze,b.x,b.y,t.x-b.x,t.y-b.y,0));
  if (!nearby.length) return true;
  for (const victim of nearby) pending.push({shooter,victim});
  addFlash(g,'mine',7,{x:b.x,y:b.y});
  g.events.push({type:'detonate',id:b.owner});
  return false;
}
