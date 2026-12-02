import {DEFAULT_CONFIG, DIFFICULTIES, ENGINE_VERSION, TICK_RATE, WEAPON_RULES, normalizeConfig, validSeed} from './config.mjs';
import {BODY_RADIUS, makeMaze, spawnCells, seedNumber} from './maze.mjs';
import {MINE_PACK, BEAM_CHARGE, addFlash, beamPath, spawnShots, firstImpact, steerMissile, advanceStationary, pulseReaches} from './weapons.mjs';
import {MUZZLE_TRAVEL} from './shot-path.mjs';
import {travel} from './physics.mjs';
import {driveStep} from './drive.mjs';
import {stormPlan,stormState,closestSides} from './storm.mjs';
export {DEFAULT_CONFIG, DIFFICULTIES, ENGINE_VERSION, TICK_RATE, WEAPON_RULES, normalizeConfig, makeMaze};
export {LIMITS} from './config.mjs';
export {botAction} from './policy.mjs';

const colors=['#65dbb8','#ff9e6f','#77aaff','#ffcf69','#ef8ab8','#a792ec','#90d75c','#e87474'];
const turretColors=['#c6fae6','#ffceab','#c1d8ff','#ffebaf'];
const side = (g,t) => g.config.teams ? t.team : t.id;
const ammoLimit = (g,t) => g.config.maxBullets + (t.rapid>0 ? WEAPON_RULES.rapidBonus : 0);
const liveAmmo = (g,id,mines=false) => g.bullets.reduce((n,b)=>n+Number(b.owner===id && (b.kind==='mine')===mines),0);
const copyTank = (g,t) => ({...t,stats:{...t.stats},ammoLimit:ammoLimit(g,t),bulletsInFlight:liveAmmo(g,t.id),
  activeMines:liveAmmo(g,t.id,true),mineLimit:MINE_PACK,
  ...(t.alive && Object.hasOwn(BEAM_CHARGE,t.weapon)?{aimPath:beamPath(g.maze,t,t.weapon,g.config.maxBounces)}:{})});
const copyList = a => a.map(v=>v.path?{...v,path:v.path.map(p=>({...p}))}:{...v});

function prepareSeats(seats,c) {
  if(!Array.isArray(seats)) throw Error('需要提供参赛席位');
  const used = seats.filter(s=>s?.enabled!==false && s?.active!==false);
  if(used.length<2 || used.length>c.maxSeats) throw Error('参赛数需要在2和'+c.maxSeats+'之间');
  const ids=new Set();
  const tanks=used.map((s,i)=>{
    if(!s || typeof s!=='object') throw Error('席位无效');
    const id=s.id??('p'+(i+1)), name=s.name??('坦克 '+(i+1)), team=s.team??(i+1);
    const type=s.type??'bot', difficulty=s.difficulty??c.difficulty;
    if(typeof id!=='string' || !/^[A-Za-z0-9_-]{1,32}$/.test(id) ||
      ['__proto__','constructor','prototype'].includes(id) || ids.has(id)) throw Error('席位编号无效或重复');
    if(typeof name!=='string' || !name.trim() || name.length>40) throw Error('玩家名称应有1至40个字符');
    if(!Number.isInteger(team) || team<1 || team>16) throw Error('队伍编号应在1至16之间');
    if(!['local','remote','bot','algorithm'].includes(type) || !DIFFICULTIES.includes(difficulty)) throw Error('席位类型或人机难度无效');
    ids.add(id);
    const color=s.color??colors[i%colors.length], barrel=s.barrel??turretColors[i%turretColors.length],skin=s.skin??'classic';
    if(!/^#[\da-f]{6}$/i.test(color) || !/^#[\da-f]{6}$/i.test(barrel)) throw Error('外观颜色需要六位十六进制色值');
    if(typeof skin!=='string'||skin.length>24||!skin.trim()) throw Error('外观名称无效');
    return {id,name,type,difficulty,team,color,barrel,skin,score:0,stats:{
      kills:0,deaths:0,suicides:0,friendlyKills:0,shots:0,hits:0,aliveTicks:0,roundWins:0
    }};
  });
  if(c.teams && new Set(tanks.map(t=>t.team)).size<2) throw Error('组队对局至少需要两支队伍');
  return tanks;
}

function nextRound(g) {
  g.round++;
  const key=String(g.seed)+'/'+g.round;
  g.maze=makeMaze(g.config.cols,g.config.rows,key+'/maze');
  for(const wall of g.maze.walls) Object.freeze(wall);
  Object.freeze(g.maze.walls); Object.freeze(g.maze);
  const points=spawnCells(g.maze,g.tanks.length,key+'/starts');
  const {cols,cell,width,height}=g.maze;
  g.tanks.forEach((t,i)=>{
    const index=points[(i+g.spawnOffset)%points.length];
    const x=(index%cols+.5)*cell, y=(Math.floor(index/cols)+.5)*cell;
    Object.assign(t,{x,y,angle:Math.atan2(height/2-y,width/2-x),alive:true,cooldown:0,shield:false,rapid:0,boost:0,burstActive:false,weapon:null,weaponAmmo:0,stormTicks:0});
  });
  g.bullets=[]; g.flashes=[]; g.items=[]; g.itemBag=[]; g.phase='playing'; g.remainingTicks=g.config.roundSeconds*TICK_RATE;
  g.roundWinners=[]; g.events=[{type:'roundStart',round:g.round}];
  g.roundTick=0; g.itemState=seedNumber(key+'/items');
  g.stormPlan=stormPlan(g,key); g.storm=stormState(g.stormPlan,0); g.roundDecider=null;
}

export function createGame(config={},seats,seed,spawnOffset=0) {
  const c=normalizeConfig(config), chosenSeed=seed??c.seed;
  if(!validSeed(chosenSeed)) throw Error('地图种子无效');
  if(!Number.isSafeInteger(spawnOffset)) throw Error('出生点轮换参数无效');
  c.seed=chosenSeed;
  Object.freeze(c.powerupPool); Object.freeze(c);
  const tanks=prepareSeats(seats,c);
  const offset=((spawnOffset%tanks.length)+tanks.length)%tanks.length;
  const g={version:1,seed:chosenSeed,config:c,spawnOffset:offset,tick:0,round:0,tanks,
    winners:[],roundWinners:[],reason:null,events:[],nextObject:1,nextFlash:1};
  nextRound(g);
  return g;
}

function nextItemRandom(g) {
  g.itemState=(Math.imul(g.itemState,1664525)+1013904223)>>>0;
  return g.itemState/4294967296;
}

function dropSupply(g) {
  const {cols,rows,cell}=g.maze, cells=cols*rows;
  const start=Math.floor(nextItemRandom(g)*cells);
  for(let n=0;n<cells;n++) {
    const cellId=(start+n)%cells, x=(cellId%cols+.5)*cell, y=(Math.floor(cellId/cols)+.5)*cell;
    if(g.items.some(v=>v.x===x && v.y===y) || g.tanks.some(t=>t.alive && Math.hypot(t.x-x,t.y-y)<25))continue;
    if(!g.itemBag.length) {
      g.itemBag=[...g.config.powerupPool];
      for(let i=g.itemBag.length-1;i>0;i--) {
        const j=Math.floor(nextItemRandom(g)*(i+1));
        [g.itemBag[i],g.itemBag[j]]=[g.itemBag[j],g.itemBag[i]];
      }
    }
    g.items.push({x,y,type:g.itemBag.pop(),id:g.nextObject++});
    return true;
  }
  return false;
}
function powerups(g) {
  if(!g.config.powerups) return;
  const interval=g.config.powerupSeconds*TICK_RATE, firstTick=Math.min(2*TICK_RATE,interval);
  if(g.roundTick>=firstTick && (g.roundTick-firstTick)%interval===0) {
    const available=Math.min(g.config.powerupBatch,g.config.powerupLimit-g.items.length);
    for(let n=0;n<available;n++)if(!dropSupply(g))break;
  }
  g.items=g.items.filter(item=>{
    // 已有护盾的坦克不消耗第二个护盾。有多辆坦克同时接触时给离道具最近的可拾取者。
    let owner=null,nearest=Infinity;
    for(const t of g.tanks) {
      if(!t.alive || (item.type==='shield' && t.shield) ||
         (item.type!=='shield' && item.type!=='rapid' && item.type!=='boost' && t.weapon)) continue;
      const distance=(t.x-item.x)**2+(t.y-item.y)**2;
      if(distance<nearest && distance<=(BODY_RADIUS+8)**2) {nearest=distance;owner=t;}
    }
    if(!owner) return true;
    const refreshed=(item.type==='rapid' || item.type==='boost') && owner[item.type]>0;
    if(item.type==='shield') owner.shield=true;
    else if(item.type==='boost') owner.boost=WEAPON_RULES.boostDuration;
    else if(item.type==='rapid') {
      owner.rapid=WEAPON_RULES.rapidDuration;
      owner.cooldown=Math.min(owner.cooldown,WEAPON_RULES.rapidCooldown);
    } else {
      owner.weapon=item.type;
      owner.weaponAmmo=item.type==='mine'?MINE_PACK:item.type==='burst'?3:1;
    }
    addFlash(g,'pickup',10,{x:item.x,y:item.y,item:item.type,tankId:owner.id});
    g.events.push({type:'pickup',id:owner.id,item:item.type,itemId:item.id,refreshed,x:owner.x,y:owner.y});
    return false;
  });
}

function fire(g,t,pressed) {
  if(t.cooldown || (!pressed && !t.burstActive)) return;
  if(t.weapon==='pulse') {
    t.weapon=null;t.weaponAmmo=0;t.cooldown=WEAPON_RULES.cooldown;
    return true;
  }
  const freeSlots=t.weapon==='mine'?MINE_PACK-liveAmmo(g,t.id,true):ammoLimit(g,t)-liveAmmo(g,t.id);
  if(freeSlots<=0) {
    // 如速射在连发中途到期，立即停下。余弹可待有空位时再按键使用。
    t.burstActive=false;
    return;
  }
  if(t.weapon==='burst' && !t.burstActive)t.weaponAmmo=Math.min(t.weaponAmmo,freeSlots);
  spawnShots(g,t,freeSlots);
  t.burstActive=t.weapon==='burst';
  t.cooldown=t.burstActive?WEAPON_RULES.burstSpacing:(t.rapid?WEAPON_RULES.rapidCooldown:WEAPON_RULES.cooldown);
}

function dischargePulse(g,t) {
  let removed=0;
  g.bullets=g.bullets.filter(b=>{
    if(!pulseReaches(g.maze,t,b,g.config.teams))return true;
    if(b.kind==='missile')burstMissile(g,b,'intercepted');
    removed++;
    return false;
  });
  addFlash(g,'pulse',12,{x:t.x,y:t.y,radius:WEAPON_RULES.pulseRadius,tankId:t.id});
  g.events.push({type:'pulse',id:t.id,x:t.x,y:t.y,removed});
}

function endEffect(g,t,item,reason) {
  if(!t[item]) return;
  t[item]=item==='shield'?false:0;
  g.events.push({type:'powerupEnd',id:t.id,item,reason,x:t.x,y:t.y});
}

// 尾爆只消耗弹体，实际伤害仍来自原有的碰撞队列。用同一权威事件驱动两端音画。
function burstMissile(g,b,reason,x=b.x,y=b.y) {
  const data={projectileId:b.id,owner:b.owner,x,y,angle:Math.atan2(b.vy,b.vx),reason};
  addFlash(g,'missileBurst',18,data);
  g.events.push({type:'missileBurst',...data});
}

function advanceShots(g,previous) {
  const pending=[], byId=new Map(g.tanks.map(t=>[t.id,t]));
  g.bullets=g.bullets.filter(b=>{
    const shooter=byId.get(b.owner);
    if(b.kind==='mine' || Object.hasOwn(BEAM_CHARGE,b.kind)) return advanceStationary(g,b,shooter,pending);
    if(b.kind==='missile' && !b.fresh) steerMissile(g,b);
    const poses=b.fresh?null:previous;
    const duration=1/TICK_RATE+(b.fresh?MUZZLE_TRAVEL/Math.hypot(b.vx,b.vy):0);
    delete b.fresh;
    const before=b.bounces;
    let impact,from=0;
    const exists=travel(g.maze,b,duration,g.config.maxBounces,(segment,dx,dy,dt)=>{
      const to=from+dt/duration;
      const hit=firstImpact(g,b,segment.x,segment.y,dx,dy,poses,from,to);
      from=to;
      if(!hit)return false;
      if(b.kind==='missile')impact={x:segment.x+hit.at*dx,y:segment.y+hit.at*dy};
      pending.push({victim:hit.victim,shooter});
      return true;
    },shot=>addFlash(g,'bounce',5,{x:shot.x,y:shot.y,angle:Math.atan2(shot.vy,shot.vx)}));
    if(b.bounces>before) g.events.push({type:'bounce',id:b.owner});
    b.life--;
    if(exists && b.life>0) return true;
    if(b.kind==='missile') {
      if(impact) burstMissile(g,b,'hit',impact.x,impact.y);
      else burstMissile(g,b,exists?'expired':'wall');
    }
    return false;
  });
  // 全部炮弹先独立求交，再结算伤亡，同一帧内阵亡的坦克也可能完成最后一击。
  for(const {victim,shooter} of pending) {
    shooter.stats.hits++;
    if(!victim.alive) continue;
    if(victim.shield) {
      victim.shield=false;
      addFlash(g,'shield',9,{x:victim.x,y:victim.y,tankId:victim.id,color:victim.color});
      g.events.push({type:'shield',id:victim.id,item:'shield',source:shooter.id,x:victim.x,y:victim.y});
      continue;
    }
    addFlash(g,'kill',16,{x:victim.x,y:victim.y,tankId:victim.id,color:victim.color,angle:victim.angle});
    victim.weapon=null;victim.weaponAmmo=0;victim.alive=false; victim.stats.deaths++;
    const suicide=shooter.id===victim.id, friendly=!suicide && g.config.teams && shooter.team===victim.team;
    if(suicide) shooter.stats.suicides++;
    else if(friendly) shooter.stats.friendlyKills++;
    else shooter.stats.kills++;
    g.events.push({type:'kill',killer:shooter.id,victim:victim.id,suicide,friendly});
    endEffect(g,victim,'rapid','destroyed');
    endEffect(g,victim,'boost','destroyed');victim.burstActive=false;
  }
}

function applyStorm(g) {
  g.storm=stormState(g.stormPlan,g.roundTick);
  if (g.storm?.phase!=='shrinking') return;
  const alive=g.tanks.filter(t=>t.alive);
  // 炮弹阶段已经产生唯一生还方时，该方直接赢得回合。
  if (new Set(alive.map(t=>side(g,t))).size<2) return;
  const lethal=[];
  for (const t of alive) {
    t.stormTicks=Math.hypot(t.x-g.storm.x,t.y-g.storm.y)>g.storm.radius?t.stormTicks+1:0;
    if (t.stormTicks>=g.storm.graceTicks) lethal.push(t);
  }
  let protectedSide;
  if (lethal.length===alive.length) {
    const closest=closestSides(alive,g.storm,t=>side(g,t));
    if (closest.size===1) [protectedSide]=closest;
    g.roundDecider='stormDistance';
  }
  for (const t of lethal) {
    if (side(g,t)===protectedSide) continue;
    t.alive=false; t.stats.deaths++; t.weapon=null; t.weaponAmmo=0; t.burstActive=false;
    addFlash(g,'kill',16,{x:t.x,y:t.y,tankId:t.id,color:t.color,angle:t.angle});
    g.events.push({type:'stormElimination',victim:t.id,x:t.x,y:t.y});
    for (const item of ['shield','rapid','boost']) endEffect(g,t,item,'destroyed');
  }
}

function closeRound(g,surviving) {
  // 回合结算会冻结在途弹体，在最后位置熄火自爆，间歇和下回合不再重复。
  g.bullets=g.bullets.filter(b=>{
    if(b.kind!=='missile')return true;
    burstMissile(g,b,'roundEnd');
    return false;
  });
  const group=surviving.size===1?[...surviving][0]:null;
  const victors=group===null?[]:g.tanks.filter(t=>side(g,t)===group);
  for(const t of victors) {t.score++;t.stats.roundWins++;}
  g.roundWinners=victors.map(t=>t.id);
  for(const t of g.tanks) {
    t.weapon=null;t.weaponAmmo=0;t.burstActive=false;
    endEffect(g,t,'boost','roundEnd');
    endEffect(g,t,'shield','roundEnd');
    endEffect(g,t,'rapid','roundEnd');
  }
  g.events.push({type:'roundEnd',winners:[...g.roundWinners]});
  if(victors.some(t=>t.score>=g.config.targetScore)) {
    g.winners=[...g.roundWinners]; g.reason='score';
  } else if(g.round>=g.config.maxRounds) {
    const best=Math.max(...g.tanks.map(t=>t.score));
    const leaders=g.tanks.filter(t=>t.score===best);
    if(new Set(leaders.map(t=>side(g,t))).size===1) g.winners=leaders.map(t=>t.id);
    g.reason=g.winners.length?'roundLimitScore':'draw';
  } else {
    g.phase='intermission';g.remainingTicks=36;return;
  }
  g.phase='finished';g.remainingTicks=0;
  g.events.push({type:'matchEnd',winners:[...g.winners],reason:g.reason});
}

export function step(g,actionsBySeatId={}) {
  if(g.phase==='finished') return g;
  g.tick++;g.events=[];g.flashes=g.flashes.filter(f=>f.until>g.tick);
  if(g.phase==='intermission') {
    if(--g.remainingTicks===0) nextRound(g);
    return g;
  }
  g.roundTick++;g.remainingTicks--;
  const previous=g.bullets.length ? new Map() : null;
  // 交替更新位移顺序，减少两辆坦克争夺狭窄通道时席位编号的偏置。
  for(let n=0;n<g.tanks.length;n++) {
    const t=g.tanks[(n+g.tick)%g.tanks.length];
    if(!t.alive) continue;
    t.stats.aliveTicks++;t.cooldown=Math.max(0,t.cooldown-1);
    if(t.rapid===1) endEffect(g,t,'rapid','expired');
    else if(t.rapid>1) t.rapid--;
    const a=actionsBySeatId[t.id]??{};
    const turn=Number(a.right===true)-Number(a.left===true);
    const speed=Number(a.forward===true)-Number(a.back===true);
    if(previous && (turn || speed))previous.set(t.id,{x:t.x,y:t.y,angle:t.angle});
    driveStep(t,g.config,g.maze,g.tanks,turn,speed);
    if(t.boost===1)endEffect(g,t,'boost','expired');
    else if(t.boost>1)t.boost--;
  }
  powerups(g);
  const pulses=[];
  for(const t of g.tanks) if(t.alive && fire(g,t,actionsBySeatId[t.id]?.fire===true))pulses.push(t);
  for(const t of pulses)dischargePulse(g,t);
  advanceShots(g,previous);
  applyStorm(g);
  const alive=g.tanks.filter(t=>t.alive);
  let sides=new Set(alive.map(t=>side(g,t)));
  if (sides.size>1 && !g.remainingTicks && g.storm) {
    sides=closestSides(alive,g.storm,t=>side(g,t));
    g.roundDecider='stormDistance';
  }
  if(sides.size<=1 || g.remainingTicks===0) closeRound(g,sides);
  return g;
}

export function snapshot(g) {
  return {version:g.version,engineVersion:ENGINE_VERSION,teams:g.config.teams,seed:g.seed,tick:g.tick,round:g.round,phase:g.phase,remainingTicks:g.remainingTicks,
    winners:[...g.winners],roundWinners:[...g.roundWinners],reason:g.reason,roundDecider:g.roundDecider,storm:g.storm?{...g.storm}:null,maze:g.maze,
    tanks:g.tanks.map(t=>copyTank(g,t)),bullets:copyList(g.bullets),items:copyList(g.items),flashes:copyList(g.flashes),
    events:g.events.map(e=>e.winners?{...e,winners:[...e.winners]}:{...e})};
}
export function observe(g,id) {
  const me=g.tanks.find(t=>t.id===id);
  if(!me) throw Error('参赛席位不存在');
  const allies=[], enemies=[];
  for(const t of g.tanks) {
    if(t.id===id || !t.alive) continue;
    (g.config.teams && t.team===me.team ? allies : enemies).push(copyTank(g,t));
  }
  return {version:1,tick:g.tick,round:g.round,remainingTicks:g.remainingTicks,phase:g.phase,
    config:g.config,maze:g.maze,storm:g.storm?{...g.storm}:null,self:copyTank(g,me),allies,enemies,bullets:copyList(g.bullets),items:copyList(g.items),
    scores:Object.fromEntries(g.tanks.map(t=>[t.id,t.score]))};
}
