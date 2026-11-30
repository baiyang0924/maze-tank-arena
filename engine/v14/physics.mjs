import {BODY_RADIUS, SHOT_RADIUS, WALL_HALF, wallsNear} from '../v1/maze.mjs';

export const TAU = Math.PI*2;
export const wrap = angle => Math.atan2(Math.sin(angle), Math.cos(angle));
const EPS = 1e-8;

export function canStand(maze,x,y,tanks=[],self=null) {
  if(x < BODY_RADIUS+WALL_HALF || y < BODY_RADIUS+WALL_HALF ||
    x > maze.width-BODY_RADIUS-WALL_HALF || y > maze.height-BODY_RADIUS-WALL_HALF) return false;
  for(const w of wallsNear(maze,x,y,x,y,BODY_RADIUS+WALL_HALF)) {
    const px=Math.max(Math.min(w.x1,w.x2),Math.min(x,Math.max(w.x1,w.x2)));
    const py=Math.max(Math.min(w.y1,w.y2),Math.min(y,Math.max(w.y1,w.y2)));
    if((x-px)**2+(y-py)**2 < (BODY_RADIUS+WALL_HALF)**2-EPS) return false;
  }
  return !tanks.some(t=>t.id!==self && t.alive && (t.x-x)**2+(t.y-y)**2 < (BODY_RADIUS*2)**2-EPS);
}

export function slide(maze,tank,dx,dy,all=[]) {
  if(canStand(maze,tank.x+dx,tank.y+dy,all,tank.id)) {
    tank.x+=dx; tank.y+=dy;
  } else {
    if(canStand(maze,tank.x+dx,tank.y,all,tank.id)) tank.x+=dx;
    if(canStand(maze,tank.x,tank.y+dy,all,tank.id)) tank.y+=dy;
  }
}

// 连续扫过炮弹中心与扩张墙盒的首次交点。两面墙同刻命中时合并法线，
// 可处理直角碰撞。反射后仅把中心沿法线推离万分之一单位。
export function firstWall(maze,x,y,dx,dy,pad=SHOT_RADIUS+WALL_HALF) {
  let earliest=Infinity, nx=0,ny=0;
  for(const w of wallsNear(maze,x,y,x+dx,y+dy,pad)) {
    const left=Math.min(w.x1,w.x2)-pad, right=Math.max(w.x1,w.x2)+pad;
    const top=Math.min(w.y1,w.y2)-pad, bottom=Math.max(w.y1,w.y2)+pad;
    if(Math.abs(dx)<EPS && (x<=left+EPS || x>=right-EPS)) continue;
    if(Math.abs(dy)<EPS && (y<=top+EPS || y>=bottom-EPS)) continue;
    const ax=dx>EPS?(left-x)/dx:dx< -EPS?(right-x)/dx:-Infinity;
    const bx=dx>EPS?(right-x)/dx:dx< -EPS?(left-x)/dx:Infinity;
    const ay=dy>EPS?(top-y)/dy:dy< -EPS?(bottom-y)/dy:-Infinity;
    const by=dy>EPS?(bottom-y)/dy:dy< -EPS?(top-y)/dy:Infinity;
    const at=Math.max(ax,ay);
    if(at< -EPS || at>1+EPS || at>Math.min(bx,by)+EPS || at>earliest+EPS) continue;
    if(at<earliest-EPS) { earliest=at; nx=0; ny=0; }
    if(ax>=ay-EPS) nx=-Math.sign(dx);
    if(ay>=ax-EPS) ny=-Math.sign(dy);
  }
  return Number.isFinite(earliest)?{t:Math.max(0,Math.min(1,earliest)),nx,ny}:null;
}

export function circleTime(x,y,dx,dy,cx,cy,r) {
  const px=x-cx,py=y-cy,c=px*px+py*py-r*r;
  if(c<=0) return 0;
  const a=dx*dx+dy*dy,b=px*dx+py*dy;
  if(a<=EPS || b>=0) return Infinity;
  const disc=b*b-a*c;
  if(disc<0) return Infinity;
  const t=(-b-Math.sqrt(disc))/a;
  return t<=1+EPS ? Math.max(0,t) : Infinity;
}

// callback 在每段直线上可以报告首次坦克交点；同样的几何轨迹供人机预测使用。
export function travel(maze,shot,seconds,maxBounces,onSegment,onBounce) {
  let remaining=seconds;
  while(remaining>EPS) {
    const dx=shot.vx*remaining,dy=shot.vy*remaining;
    const wall=firstWall(maze,shot.x,shot.y,dx,dy);
    const fraction=wall?wall.t:1;
    if(onSegment?.(shot,dx*fraction,dy*fraction,remaining*fraction)) return false;
    shot.x+=dx*fraction; shot.y+=dy*fraction;
    if(!wall) break;
    if(shot.bounces>=maxBounces) return false;
    shot.bounces++;
    if(wall.nx) {shot.vx=-shot.vx;shot.x+=wall.nx*.0001;}
    if(wall.ny) {shot.vy=-shot.vy;shot.y+=wall.ny*.0001;}
    onBounce?.(shot);
    remaining*=1-fraction;
  }
  return true;
}
