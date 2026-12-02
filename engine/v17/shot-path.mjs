import {travel,firstWall} from '../v16/physics.mjs';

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
