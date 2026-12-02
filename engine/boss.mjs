import {BEAM_CHARGE, beamPath, beamImpact} from './weapons.mjs';
import {SHOT_RADIUS, WALL_HALF, mazeIndex} from './maze.mjs';
import {hullHitTime,firstWall,slide,travel,wrap} from './physics.mjs';
import {MUZZLE_TRAVEL} from './shot-path.mjs';
import {TICK_RATE,driveSpeed} from './config.mjs';

const history=new WeakMap();
const routeDistances=new WeakMap();
const gap=(a,b)=>Math.hypot(a.x-b.x,a.y-b.y);
const bearing=(a,b)=>Math.atan2(b.y-a.y,b.x-a.x);

function cellOf(maze,p){return Math.floor(p.y/maze.cell)*maze.cols+Math.floor(p.x/maze.cell);}
function hops(maze,from,to) {
  let cached=routeDistances.get(maze);
  if(!cached){cached=new Map();routeDistances.set(maze,cached);}
  if(!cached.has(from)){
    const {edges}=mazeIndex(maze), distances=new Int16Array(edges.length).fill(-1),queue=[from];
    distances[from]=0;
    for(let i=0;i<queue.length;i++) for(const next of edges[queue[i]])if(distances[next]<0){
      distances[next]=distances[queue[i]]+1;queue.push(next);
    }
    cached.set(from,distances);
  }
  return cached.get(from)[to];
}

function nearbySupply(o,target) {
  if(!o.config.powerups || !o.items.length)return null;
  const maze=o.maze,from=cellOf(maze,o.self),to=cellOf(maze,target);
  const direct=hops(maze,from,to);
  let best=null,least=Infinity;
  for(const item of o.items){
    const shield=item.type==='shield';
    if(shield ? o.self.shield : ['boost','rapid'].includes(item.type) ? o.self[item.type]>60 : o.self.weapon)continue;
    const via=cellOf(maze,item),a=hops(maze,from,via);
    if(a<0 || a>(shield?5:3))continue;
    const detour=a+hops(maze,via,to)-direct;
    if(detour>(shield?4:2) || (!shield && a>=3 && detour>0))continue;
    const cost=a+.9*detour+gap(o.self,item)/maze.cell*.15-(shield?2:0);
    if(cost<least){best=item;least=cost;}
  }
  return best;
}

// 只从同一席位前一次公开观测估算位移。新地图、回合或不连续的观测不沿用速度。
function velocities(o) {
  let players=history.get(o.maze);
  if(!players){players=new Map();history.set(o.maze,players);}
  const last=players.get(o.self.id);
  if(last?.tick===o.tick) return last.velocity;
  const dt=last?(o.tick-last.tick)/TICK_RATE:0;
  const positions=new Map(),velocity=new Map();
  for(const tank of o.enemies) {
    positions.set(tank.id,{x:tank.x,y:tank.y,angle:tank.angle});
    const old=last?.positions.get(tank.id);
    if(old && dt>0 && dt<=.3) {
      const vx=(tank.x-old.x)/dt,vy=(tank.y-old.y)/dt;
      if(Math.hypot(vx,vy)<=driveSpeed(tank,o.config)+1)
        velocity.set(tank.id,{vx,vy,turn:wrap(tank.angle-old.angle)/dt});
    }
  }
  players.set(o.self.id,{tick:o.tick,positions,velocity});
  return velocity;
}

function targetModel(o,tank,velocity,pursuit) {
  const vx=velocity?.vx??0, vy=velocity?.vy??0;
  const points=[tank],approach=[tank],m={...tank},chaser={...tank},speed=Math.hypot(vx,vy);
  // 除保持当前位置外，预测当前运动趋势，以及沿通路接近我方的可能位置。
  // 两条轨迹都受车体、墙角和实际转向速度限制，不读取对手输入。
  for(let i=0;i<9;i++){
    if(speed) {
      const a=Math.atan2(vy,vx)+(velocity?.turn??0)*Math.min(.35,(i+.5)*.25);
      slide(o.maze,m,Math.cos(a)*speed*.25,Math.sin(a)*speed*.25);
    }
    points.push({x:m.x,y:m.y});
    const waypoint=pursuit({maze:o.maze,self:chaser},o.self), delta=wrap(bearing(chaser,waypoint)-chaser.angle);
    chaser.angle+=Math.min(o.config.turnSpeed*.25,Math.max(-o.config.turnSpeed*.25,delta));
    if(Math.abs(delta)<1.05)slide(o.maze,chaser,Math.cos(chaser.angle)*driveSpeed(tank,o.config,i*.25)*.25,Math.sin(chaser.angle)*driveSpeed(tank,o.config,i*.25)*.25);
    approach.push({x:chaser.x,y:chaser.y});
  }
  return {tank,points,approach,moving:speed>5};
}

function targetAt(model,time,points=model.points) {
  const t=Math.max(0,Math.min(points.length-1,time*4)), i=Math.min(points.length-2,Math.floor(t)), part=t-i;
  const a=points[i],b=points[i+1];
  return {x:a.x+(b.x-a.x)*part,y:a.y+(b.y-a.y)*part};
}

function lane(o,origin,angle,models) {
  const {config:c}=o,v=c.bulletSpeed, shot={x:origin.x,y:origin.y,vx:Math.cos(angle)*v,vy:Math.sin(angle)*v,bounces:0};
  let time=-MUZZLE_TRAVEL/v,best=0,blocked=false;
  const duration=Math.min(c.bulletLife+MUZZLE_TRAVEL/v,Math.max(456/v,Math.min(720/v,(gap(origin,models[0].tank)+168)/v)));
  travel(o.maze,shot,duration,Math.min(c.maxBounces,4),(s,dx,dy,dt)=>{
    let blocker=Infinity;
    if(c.friendlyFire) for(const a of o.allies)
      blocker=Math.min(blocker,hullHitTime(s.x,s.y,dx,dy,a));
    if(c.selfDamage && s.bounces && time<1.6) {
      blocker=Math.min(blocker,hullHitTime(s.x,s.y,dx,dy,origin,3));
    }
    const part=Math.min(1,blocker),len2=dx*dx+dy*dy;
    if(len2>.00001)for(const model of models) {
      const candidates=[{p:model.tank,weight:model.moving?.66:1}];
      const approx=Math.max(0,Math.min(part,((model.tank.x-s.x)*dx+(model.tank.y-s.y)*dy)/len2));
      const at=time+dt*approx;
      // 横穿时的命中点在目标前方。按每段四分之一秒的相对运动求最近点，
      // 避免用目标当前位置沿炮线的投影低估慢速炮弹的飞行时间。
      if(model.moving && dt>0) {
        for(let i=0;i<model.points.length-1;i++) {
          const begin=Math.max(time,i*.25), end=Math.min(time+dt*part,(i+1)*.25);
          if(end<=begin)continue;
          const target=targetAt(model,begin), point=model.points[i], next=model.points[i+1];
          const rx=s.x+dx*(begin-time)/dt-target.x, ry=s.y+dy*(begin-time)/dt-target.y;
          const vx=dx/dt-(next.x-point.x)*4,vy=dy/dt-(next.y-point.y)*4;
          const nearest=Math.max(0,Math.min(end-begin,-(rx*vx+ry*vy)/(vx*vx+vy*vy||1)));
          const miss=Math.hypot(rx+nearest*vx,ry+nearest*vy);
          best=Math.max(best,Math.max(0,1-Math.max(0,miss-4)/29)/(1+.17*(begin+nearest)+.045*s.bounces));
        }
      }
      if(at>.18)candidates.push({p:targetAt(model,at,model.approach),weight:.49});
      for(const {p,weight} of candidates) {
        const k=Math.max(0,Math.min(part,((p.x-s.x)*dx+(p.y-s.y)*dy)/len2));
        const distance=Math.hypot(s.x+dx*k-p.x,s.y+dy*k-p.y),flight=Math.max(0,time+dt*k);
        const quality=Math.max(0,1-Math.max(0,distance-4)/29);
        const score=weight*quality/(1+.17*flight+.045*s.bounces);
        best=Math.max(best,score);
      }
    }
    if(Number.isFinite(blocker)){blocked=true;return true;}
    time+=dt;return false;
  });
  // 穿越己方车体前仍然可能击中敌人；不以不确定的擦边机会冒自伤或友伤风险。
  return blocked && best<.80?0:best;
}

export function bossPlan(o,waypoint,steer,evade,pursuit,escape) {
  const {self,config:c}=o;
  const nearby=[...o.enemies].sort((a,b)=>gap(self,a)-gap(self,b));
  const speed=velocities(o);
  // 近处几个对手都在隔墙后时，仍保留一名可直射的对手，限制混战中的搜索成本。
  const visible=nearby.length>3?nearby.find(t=>!firstWall(o.maze,self.x,self.y,t.x-self.x,t.y-self.y)):null;
  const targets=[...new Set([nearby[0],...(visible?[visible]:[]),...nearby])].slice(0,3);
  const models=targets.map(t=>targetModel(o,t,speed.get(t.id),pursuit));
  const follow=bearing(self,waypoint), range=gap(self,nearby[0]);
  const bearings=[self.angle,follow];
  const beam=Object.hasOwn(BEAM_CHARGE,self.weapon);
  const releaseTime=beam?BEAM_CHARGE[self.weapon]/TICK_RATE:0;
  const futureTargets=models.map(model=>({...model.tank,...targetAt(model,releaseTime)}));
  const seen=new Set(models.map(m=>m.tank.id));
  const allTargets=[...futureTargets,...nearby.filter(t=>!seen.has(t.id)),...o.allies];
  // 只用公开观测推算放电时的位置。首个相交车体决定该折线路线是否安全、是否命中。
  function beamQuality(pose,angle) {
    const weapon=self.weapon;
    const path=beamPath(o.maze,{...pose,angle},weapon,c.maxBounces);
    const impact=beamImpact({config:c,tanks:[pose,...allTargets]},
      {owner:self.id,team:self.team,kind:weapon},path);
    if(!impact || !seen.has(impact.victim.id))return 0;
    return 1-.06*(impact.index-1);
  }
  for(const model of models) {
    let intercept=gap(self,model.tank)/c.bulletSpeed;
    if(model.moving) for(let i=0;i<4;i++)intercept=gap(self,targetAt(model,intercept))/c.bulletSpeed;
    bearings.push(bearing(self,model.tank),bearing(self,targetAt(model,intercept)),
      bearing(self,targetAt(model,intercept,model.approach)));
  }
  if(beam) {
    for(const t of futureTargets) {
      bearings.push(bearing(self,t));
      if(self.weapon!=='rail' || !c.maxBounces)continue;
      // 枚举附近格线的镜像方向，实际墙段的截点仍由裁判几何验证。
      for(const axis of ['x','y']) {
        const cell=o.maze.cell,center=Math.floor(self[axis]/cell);
        for(let k=Math.max(0,center-2);k<=center+3;k++) {
          const wall=k*cell,face=wall+Math.sign(self[axis]-wall)*(WALL_HALF+SHOT_RADIUS);
          bearings.push(bearing(self,{...t,[axis]:2*face-t[axis]}));
        }
      }
    }
  }
  // 扫描离散朝向只用于寻找值得追踪的反弹路线。开火前用真实转向后的位置重新验证一次。
  if(range<340)for(let i=0;i<24;i++)bearings.push(self.angle+i*Math.PI/12);
  let heading=follow,bestValue=.28;
  for(const a of bearings) {
    const quality=beam?beamQuality(self,a):lane(o,self,a,models),turn=Math.abs(wrap(a-self.angle));
    const value=quality-.10*turn;
    if(value>bestValue){bestValue=value;heading=a;}
  }
  // 远处只有擦边机会时沿通道接近目标，避免为了同一条低命中率的炮线原地打转。
  const aimThreshold=range>120 ? .52 : .28;
  let aiming=bestValue>aimThreshold;
  if(!aiming)heading=follow;
  if(!aiming || (range>145 && bestValue<.55)) {
    const item=nearbySupply(o,nearby[0]);
    if(item){heading=bearing(self,pursuit(o,item));aiming=false;}
  }
  let specialTarget;
  if(self.weapon==='missile') {
    // 追踪弹优先在视线清晰时出膛。
    for(const model of models) {
      const point=model.tank;
      if(!firstWall(o.maze,self.x,self.y,point.x-self.x,point.y-self.y)) {
        specialTarget=point;heading=bearing(self,point);aiming=true;break;
      }
    }
  }
  const delta=wrap(heading-self.angle);
  const enemyGun=nearby[0],gunError=Math.abs(wrap(bearing(enemyGun,self)-enemyGun.angle));
  const backing=aiming && !self.shield && range<175 && Math.abs(delta)<.65 && gunError<.8 && enemyGun.cooldown<7;
  // 目标在车后方时，可以先倒车接近，炮塔继续转向。近距离留出车身间距。
  const reverseToTurn=Math.abs(delta)>2.15 && range>52;
  const moving={...steer(delta,c),forward:!backing&&Math.abs(delta)<1.1,back:backing||reverseToTurn,fire:false};
  const plan=evade(o,escape??moving,1.55);
  if(self.cooldown>3)return plan;
  if(self.weapon==='mine') {
    const clear=o.bullets.every(b=>b.kind!=='mine' || b.owner!==self.id || gap(b,self)>25);
    // 移动中间隔布雷封住来路，最后一枚留给靠近的对手。
    const deploy=range<180 || self.weaponAmmo>1;
    return {...plan,fire:clear && self.activeMines<self.mineLimit && deploy && (plan.forward||plan.back)};
  }
  if(self.bulletsInFlight>=self.ammoLimit)return plan;
  // 三帧共享一次动作。模拟第一帧真正可开火的位置，允许转弯、后退或躲弹时同时开火。
  const pose={...self};
  const steps=Math.max(1,self.cooldown),turn=Number(plan.right)-Number(plan.left);
  const move=(Number(plan.forward)-Number(plan.back))*driveSpeed(self,c);
  for(let i=0;i<steps;i++) {
    pose.angle+=turn*c.turnSpeed/TICK_RATE;
    if(move)slide(o.maze,pose,Math.cos(pose.angle)*move/TICK_RATE,Math.sin(pose.angle)*move/TICK_RATE,[...nearby,...o.allies]);
  }
  if(beam)return {...plan,fire:beamQuality(pose,pose.angle)>0};
  if(self.weapon==='missile') {
    if(!specialTarget)return plan;
    const angle=bearing(pose,specialTarget);
    const clear=!firstWall(o.maze,pose.x,pose.y,specialTarget.x-pose.x,specialTarget.y-pose.y) &&
      !(c.friendlyFire && o.allies.some(t=>Number.isFinite(hullHitTime(pose.x,pose.y,
        specialTarget.x-pose.x,specialTarget.y-pose.y,t))));
    return {...plan,fire:clear && Math.abs(wrap(pose.angle-angle))<.65};
  }
  const score=lane(o,pose,pose.angle,models);
  return {...plan,fire:score>.43};
}
