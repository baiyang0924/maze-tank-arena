import {BODY_RADIUS, SHOT_RADIUS, WALL_HALF, mazeIndex, seedNumber} from './maze.mjs';
import {firstWall, hullHitTime, projectileHitRadius, travel, slide, wrap} from './physics.mjs';
import {MUZZLE_TRAVEL} from './shot-path.mjs';
import {pulseReaches} from './weapons.mjs';
import {TICK_RATE,driveSpeed} from './config.mjs';
import {bossPlan} from './boss.mjs';

const navigation = new WeakMap();
const angleTo=(a,b)=>Math.atan2(b.y-a.y,b.x-a.x);
const dist=(a,b)=>Math.hypot(b.x-a.x,b.y-a.y);
const stop=()=>({forward:false,back:false,left:false,right:false,fire:false});
const bin=(m,t)=>Math.min(m.rows-1,Math.max(0,Math.floor(t.y/m.cell)))*m.cols+
  Math.min(m.cols-1,Math.max(0,Math.floor(t.x/m.cell)));

// 每个节点的启发值为曼哈顿距离。只缓存静态地图中的下一格，不缓存坦克或炮弹。
function nextCell(maze,start,goal) {
  if(start===goal) return goal;
  let cache=navigation.get(maze);
  if(!cache) { cache=new Map();navigation.set(maze,cache); }
  const key=start*maze.cols*maze.rows+goal;
  if(cache.has(key)) return cache.get(key);
  const edges=mazeIndex(maze).edges, open=[start], cost=new Map([[start,0]]), parent=new Map();
  const estimate=n=>cost.get(n)+Math.abs(n%maze.cols-goal%maze.cols)+
    Math.abs(Math.floor(n/maze.cols)-Math.floor(goal/maze.cols));
  while(open.length) {
    let best=0;
    for(let i=1;i<open.length;i++) if(estimate(open[i])<estimate(open[best])) best=i;
    const node=open.splice(best,1)[0];
    if(node===goal) break;
    for(const near of edges[node]) {
      const nc=cost.get(node)+1;
      if(nc>=(cost.get(near)??Infinity)) continue;
      cost.set(near,nc);parent.set(near,node);
      if(!open.includes(near)) open.push(near);
    }
  }
  let n=goal;
  if(!parent.has(n)) return start;
  while(parent.get(n)!==start) n=parent.get(n);
  cache.set(key,n);
  return n;
}

function pursuit(o,target) {
  const {maze,self}=o, start=bin(maze,self), goal=bin(maze,target);
  if(start===goal || !firstWall(maze,self.x,self.y,target.x-self.x,target.y-self.y,BODY_RADIUS+WALL_HALF)) return target;
  const n=nextCell(maze,start,goal);
  const point={x:(n%maze.cols+.5)*maze.cell,y:(Math.floor(n/maze.cols)+.5)*maze.cell};
  if(!firstWall(maze,self.x,self.y,point.x-self.x,point.y-self.y,BODY_RADIUS+WALL_HALF)) return point;
  // 先回到当前通道中线。否则斜穿紧邻墙角时，导航可能在拐角处抖动。
  return {x:(start%maze.cols+.5)*maze.cell,y:(Math.floor(start/maze.cols)+.5)*maze.cell};
}

function steering(delta,c) {
  const tolerance=Math.min(.20,Math.max(.045,c.turnSpeed*.053));
  return {left:delta < -tolerance,right:delta>tolerance};
}

// 圈边正在靠近时，沿迷宫通道回撤。倒车与前进同速，选转弯较小的一侧。
function driveToSafety(o) {
  const storm=o.storm;
  if(storm?.phase!=='shrinking')return null;
  const distance=dist(o.self,storm);
  const margin=o.maze.cell+2*TICK_RATE*storm.radius/Math.max(1,o.remainingTicks);
  if(distance<=BODY_RADIUS/2 || distance+margin<storm.radius)return null;
  const waypoint=pursuit(o,storm);
  const delta=wrap(angleTo(o.self,waypoint)-o.self.angle);
  const reverse=Math.abs(delta)>Math.PI/2;
  const turn=reverse?wrap(delta+Math.PI):delta;
  const moving=Math.abs(turn)<1;
  return {...steering(turn,o.config),forward:moving&&!reverse,back:moving&&reverse,fire:false};
}

function firstShotTarget(o,angle,range,maxBounces) {
  const {self,config,maze}=o;
  const targets=[...o.enemies,...(config.friendlyFire?o.allies:[])];
  let hit=null;
  const shot={x:self.x,y:self.y,vx:Math.cos(angle),vy:Math.sin(angle),bounces:0};
  travel(maze,shot,range,maxBounces,(s,dx,dy)=>{
    let first=Infinity;
    for(const t of targets) {
      const f=hullHitTime(s.x,s.y,dx,dy,t);
      if(f<first) {first=f;hit=t.id;}
    }
    if(s.bounces && config.selfDamage &&
      hullHitTime(s.x,s.y,dx,dy,self)<first) hit=self.id;
    return hit!==null;
  });
  return hit;
}

function aimedAngle(o,target,reflections) {
  const {self,config,maze}=o;
  const direct=angleTo(self,target);
  if(firstShotTarget(o,direct,dist(self,target)+18,0)===target.id) return direct;
  if(!reflections || !config.maxBounces) return null;
  // 将目标镜像到反射面另一侧，验证实际扫掠的首个命中者；可排除假反弹和自射。
  const maxRange=Math.min(320,config.bulletLife*config.bulletSpeed);
  if(dist(self,target)>maxRange) return null;
  let best=null,bestScore=Infinity;
  const planes=new Set(), pad=WALL_HALF+SHOT_RADIUS;
  for(const w of maze.walls) {
    const vertical=w.x1===w.x2;
    const v=vertical?w.x1:w.y1, a=vertical?self.x:self.y, b=vertical?target.x:target.y;
    if((a-v)*(b-v)<=0 || Math.abs(a-v)+Math.abs(b-v)>maxRange) continue;
    const label=(vertical?'x':'y')+v;
    if(planes.has(label)) continue;
    planes.add(label);
    const face=v+Math.sign(a-v)*pad;
    const mirror=vertical?{x:2*face-target.x,y:target.y}:{x:target.x,y:2*face-target.y};
    const angle=angleTo(self,mirror), distance=dist(self,mirror);
    const score=distance+Math.abs(wrap(angle-self.angle))*55;
    if(score<bestScore && distance<=maxRange && firstShotTarget(o,angle,distance+16,1)===target.id){
      best=angle; bestScore=score;
    }
  }
  return best;
}

// 按带时间的折线预测来弹。将候选走位与弹段做相对运动投影，比较最近距离和碰撞时间。
function predictedThreats(o,horizon) {
  const {self,config}=o, segments=[];
  for(const b of o.bullets) {
    if(b.owner===self.id ? !config.selfDamage :
      config.teams && !config.friendlyFire && (b.team===self.team || o.allies.some(a=>a.id===b.owner))) continue;
    if(b.kind==='rail' || b.kind==='phase') {
      const start=Math.max(0,(b.charge-1)/TICK_RATE), path=b.path;
      for(let i=1;i<path.length;i++) {
        if(b.owner===self.id && i===1)continue;
        const a=path[i-1],z=path[i];
        segments.push({x:a.x,y:a.y,vx:(z.x-a.x)*TICK_RATE,vy:(z.y-a.y)*TICK_RATE,start,end:start+1/TICK_RATE,kind:b.kind});
      }
      continue;
    }
    if(b.kind==='mine') {
      if(b.owner!==self.id || b.ownerLeft)segments.push({x:b.x,y:b.y,vx:0,vy:0,start:b.arm/TICK_RATE,end:horizon,radius:29});
      continue;
    }
    if(dist(self,b)>(config.bulletSpeed+driveSpeed(self,config))*horizon+24) continue;
    let time=0;
    travel(o.maze,{...b},Math.min(horizon,b.life/TICK_RATE),config.maxBounces,(s,dx,dy,dt)=>{
      if(b.owner!==self.id || s.bounces>0) {
        segments.push({x:s.x,y:s.y,vx:s.vx,vy:s.vy,start:time,end:time+dt});
      }
      time+=dt; return false;
    });
  }
  return segments;
}

function riskAt(segments,x,y,vx,vy,start,end,pose) {
  let risk=0;
  for(const seg of segments) {
    const a=Math.max(start,seg.start), b=Math.min(end,seg.end);
    if(b<=a) continue;
    const px=seg.x+seg.vx*(a-seg.start)-x-vx*(a-start), py=seg.y+seg.vy*(a-seg.start)-y-vy*(a-start);
    const ux=seg.vx-vx,uy=seg.vy-vy;
    const dt=Math.max(0,Math.min(b-a,-(px*ux+py*uy)/(ux*ux+uy*uy||1)));
    const d=Math.hypot(px+ux*dt,py+uy*dt)-(seg.radius?seg.radius-15:0);
    if(d>=27)continue;
    const collision=seg.radius ? d<15 : d<15 && Number.isFinite(hullHitTime(px,py,ux*(b-a),uy*(b-a),pose,projectileHitRadius(seg.kind)));
    risk=Math.max(risk,(seg.weight??1)*((27-d)+(collision?90:0))/(.35+a+dt));
  }
  return risk;
}

function rollMotion(o,segments,control,from,until,tank,obstacles=[]) {
  const c=o.config, dt=.075;
  const turn=Number(control.right)-Number(control.left);
  const direction=Number(control.forward)-Number(control.back);
  let risk=0;
  const pose={x:0,y:0,angle:tank.angle};
  for(let t=from;t<until-.001;t+=dt) {
    const slice=Math.min(dt,until-t), x=tank.x,y=tank.y;
    tank.angle+=turn*c.turnSpeed*slice;
    const speed=direction*driveSpeed(o.self,c,t);
    if(speed) slide(o.maze,tank,Math.cos(tank.angle)*speed*slice,Math.sin(tank.angle)*speed*slice,obstacles);
    pose.angle=tank.angle-turn*c.turnSpeed*slice/2;
    risk=Math.max(risk,riskAt(segments,x,y,(tank.x-x)/slice,(tank.y-y)/slice,t,t+slice,pose));
  }
  return risk;
}

function safetyScore(o,segments,control,horizon) {
  return rollMotion(o,segments,control,0,horizon,{...o.self});
}

function evade(o,plan,horizon) {
  const segments=predictedThreats(o,horizon);
  if(!segments.length) return plan;
  let safest=safetyScore(o,segments,plan,horizon), best=plan;
  if(safest<2) return plan;
  for(const motion of ['forward','back','idle']) {
    for(const turn of ['straight','left','right']) {
      const option={forward:motion==='forward',back:motion==='back',left:turn==='left',right:turn==='right',fire:false};
      const risk=safetyScore(o,segments,option,horizon);
      if(risk+.75<safest) {best=option;safest=risk;}
      if(safest<.01) return best;
    }
  }
  return best;
}

function bossEvade(o,plan,horizon) {
  const segments=predictedThreats(o,horizon),c=o.config;
  const obstacles=[...o.enemies,...o.allies];
  // 屏幕上已出现的弹体看完整预测窗口，尚未发射的炮口只计入近距离威胁。
  const gunRange=c.bulletSpeed*Math.min(horizon,1.1)+35;
  for(const enemy of o.enemies) {
    const range=dist(enemy,o.self);
    if(range>gunRange || enemy.bulletsInFlight>=enemy.ammoLimit)continue;
    const direct=angleTo(enemy,o.self), bearingError=wrap(direct-enemy.angle);
    const ready=Math.max(0,enemy.cooldown-1)/TICK_RATE;
    // 对已公开的炮口朝向作两个有界假设：立即发射，或在可行转向后对准当前我方位置。
    // 这些尚未存在的子弹权重较低，真正的来弹仍然优先。
    const rays=[[enemy.angle,ready,.19]];
    if(Math.abs(bearingError)<1.2)rays.push([direct,Math.max(ready,Math.abs(bearingError)/c.turnSpeed),.15]);
    for(const [angle,delay,weight] of rays) {
      if(delay>=horizon)continue;
      const shot={x:enemy.x,y:enemy.y,vx:Math.cos(angle)*c.bulletSpeed,vy:Math.sin(angle)*c.bulletSpeed,bounces:0};
      let time=delay-MUZZLE_TRAVEL/c.bulletSpeed;
      travel(o.maze,shot,Math.min(c.bulletLife,horizon-time),Math.min(c.maxBounces,3),(s,dx,dy,dt)=>{
        segments.push({x:s.x,y:s.y,vx:s.vx,vy:s.vy,start:time,end:time+dt,weight});
        time+=dt;return false;
      });
    }
  }
  if(!segments.length)return plan;
  let best=plan,bestRisk=rollMotion(o,segments,plan,0,horizon,{...o.self},obstacles);
  if(bestRisk<1)return best;
  const candidates=[plan,...escapeOptions];
  for(const option of candidates) {
    const pose={...o.self}, fork=.35;
    const near=rollMotion(o,segments,option,0,fork,pose,obstacles);
    const deviation=Number(plan.forward!==option.forward)+Number(plan.back!==option.back)+
      Number(plan.left!==option.left)+Number(plan.right!==option.right);
    const bias=deviation*.5;
    if(near+bias>=bestRisk)continue;
    let tail=Infinity;
    for(const after of [option,...escapeOptions]) {
      const r=rollMotion(o,segments,after,fork,horizon,{...pose},obstacles);
      tail=Math.min(tail,r);
      if(tail<=near || tail<.05)break;
    }
    const risk=Math.max(near,tail)+bias;
    if(risk<bestRisk){best=option;bestRisk=risk;}
    if(bestRisk<.01)return best;
  }
  return best;
}

const escapeOptions=['forward','back','idle'].flatMap(motion=>['straight','left','right'].map(turn=>({
  forward:motion==='forward',back:motion==='back',left:turn==='left',right:turn==='right',fire:false
})));

function planAction(o,difficulty) {
  const idle=stop();
  if(!o?.self.alive || o.phase!=='playing' || !o.enemies.length) return idle;
  const {self,config}=o;
  const target=o.enemies.reduce((nearest,t)=>dist(self,t)<dist(self,nearest)?t:nearest);
  const waypoint=pursuit(o,target), follow=angleTo(self,waypoint), escape=driveToSafety(o);
  if(difficulty==='boss')return bossPlan(o,waypoint,steering,bossEvade,pursuit,escape);
  const advanced=difficulty==='hard', easy=difficulty==='easy';
  const reflections=advanced || difficulty==='laika';
  const aim=aimedAngle(o,target,reflections);
  const goal=aim??follow, delta=wrap(goal-self.angle);
  const plan=escape??{...idle,...steering(delta,config),forward:Math.abs(delta)<(easy?.85:1.1)};
  if(!escape && aim!==null && !easy && dist(self,target)<75 && Math.abs(delta)>.42) plan.forward=false;
  const nextHeading=self.angle+(Number(plan.right)-Number(plan.left))*config.turnSpeed/TICK_RATE;
  if(!self.cooldown) {
    const hit=firstShotTarget(o,nextHeading,Math.min(config.bulletSpeed*config.bulletLife,advanced?400:270),
      reflections?Math.min(advanced?2:1,config.maxBounces):0);
    plan.fire=o.enemies.some(t=>t.id===hit);
  }
  if(easy) {
    // 入门对手有规律地停顿，使第一次上手的玩家有机会瞄准。
    if(!escape && (o.tick+seedNumber(self.id))%85<30) return idle;
    if((o.tick>>3)%3===0) plan.fire=false;
  }
  if(advanced || difficulty==='laika') return evade(o,plan,.52);
  return plan;
}

export function botAction(o,difficulty=o?.config?.difficulty??'boss') {
  const plan=planAction(o,difficulty);
  if(o?.self?.alive && o.phase==='playing' && o.self.weapon==='pulse') {
    plan.fire=o.self.cooldown===0 && o.bullets.some(b=>pulseReaches(o.maze,o.self,b,o.config.teams));
  }
  return plan;
}
