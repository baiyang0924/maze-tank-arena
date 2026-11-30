import {DEFAULT_CONFIG, DIFFICULTIES, TICK_RATE, normalizeConfig, validSeed} from './config.mjs';
import {BODY_RADIUS, SHOT_RADIUS, makeMaze, spawnCells, seedNumber} from './maze.mjs';
import {circleTime, slide, travel, wrap} from './physics.mjs';
export {DEFAULT_CONFIG, DIFFICULTIES, TICK_RATE, normalizeConfig, makeMaze};
export {LIMITS} from './config.mjs';
export {botAction} from './policy.mjs';

const colors=['#65dbb8','#ff9e6f','#77aaff','#ffcf69','#ef8ab8','#a792ec','#90d75c','#e87474'];
const turretColors=['#c6fae6','#ffceab','#c1d8ff','#ffebaf'];
const side = (g,t) => g.config.teams ? t.team : t.id;
const copyTank = t => ({...t,stats:{...t.stats}});
const copyList = a => a.map(v=>({...v}));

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
    Object.assign(t,{x,y,angle:Math.atan2(height/2-y,width/2-x),alive:true,cooldown:0,shield:false,rapid:0});
  });
  g.bullets=[]; g.items=[]; g.phase='playing'; g.remainingTicks=g.config.roundSeconds*TICK_RATE;
  g.roundWinners=[]; g.events=[{type:'roundStart',round:g.round}];
  g.roundTick=0; g.itemState=seedNumber(key+'/items');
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
    winners:[],roundWinners:[],reason:null,events:[],nextObject:1};
  nextRound(g);
  return g;
}

function nextItemRandom(g) {
  g.itemState=(Math.imul(g.itemState,1664525)+1013904223)>>>0;
  return g.itemState/4294967296;
}

function powerups(g) {
  if(!g.config.powerups) return;
  if(g.roundTick%(g.config.powerupSeconds*TICK_RATE)===0 && g.items.length<4) {
    const count=g.maze.cols*g.maze.rows, first=Math.floor(nextItemRandom(g)*count);
    for(let n=0;n<count;n++) {
      const k=(first+n)%count;
      const x=(k%g.maze.cols+.5)*g.maze.cell,y=(Math.floor(k/g.maze.cols)+.5)*g.maze.cell;
      if(g.items.some(v=>v.x===x && v.y===y) || g.tanks.some(t=>t.alive && Math.hypot(t.x-x,t.y-y)<25)) continue;
      const pool=g.config.powerupPool;
      g.items.push({x,y,type:pool[Math.floor(nextItemRandom(g)*pool.length)],id:g.nextObject++});
      break;
    }
  }
  g.items=g.items.filter(item=>{
    const owner=g.tanks.find(t=>t.alive && Math.hypot(t.x-item.x,t.y-item.y)<=BODY_RADIUS+8);
    if(!owner) return true;
    if(item.type==='shield') owner.shield=true;
    else owner.rapid=6*TICK_RATE;
    g.events.push({type:'pickup',id:owner.id,item:item.type});
    return false;
  });
}

function fire(g,t) {
  if(t.cooldown || g.bullets.filter(b=>b.owner===t.id).length>=g.config.maxBullets) return;
  const v=g.config.bulletSpeed;
  // 从车体中心扫过炮口，近墙射击也要经过碰撞检测，不能在墙背面凭空生成炮弹。
  g.bullets.push({id:g.nextObject++,owner:t.id,team:t.team,x:t.x,y:t.y,vx:Math.cos(t.angle)*v,
    vy:Math.sin(t.angle)*v,life:g.config.bulletLife*TICK_RATE,bounces:0,fresh:true});
  t.cooldown=t.rapid?5:13; t.stats.shots++;
  g.events.push({type:'shot',id:t.id});
}

function advanceShots(g) {
  const pending=[], byId=new Map(g.tanks.map(t=>[t.id,t]));
  g.bullets=g.bullets.filter(b=>{
    const shooter=byId.get(b.owner);
    const duration=1/TICK_RATE+(b.fresh?14/g.config.bulletSpeed:0);
    delete b.fresh;
    const exists=travel(g.maze,b,duration,g.config.maxBounces,(segment,dx,dy)=>{
      let soonest=Infinity,victim=null;
      for(const t of g.tanks) {
        if(!t.alive) continue;
        if(t.id===b.owner) {
          if(!g.config.selfDamage || b.bounces===0) continue;
        } else if(g.config.teams && !g.config.friendlyFire && t.team===shooter.team) continue;
        const hit=circleTime(segment.x,segment.y,dx,dy,t.x,t.y,BODY_RADIUS+SHOT_RADIUS);
        if(hit<soonest) {soonest=hit;victim=t;}
      }
      if(!victim) return false;
      pending.push({victim,shooter});
      return true;
    });
    b.life--;
    return exists && b.life>0;
  });
  // 全部炮弹先独立求交，再结算伤亡，同一帧内阵亡的坦克也可能完成最后一击。
  for(const {victim,shooter} of pending) {
    shooter.stats.hits++;
    if(!victim.alive) continue;
    if(victim.shield) {
      victim.shield=false; g.events.push({type:'shield',id:victim.id}); continue;
    }
    victim.alive=false; victim.stats.deaths++;
    const suicide=shooter.id===victim.id, friendly=!suicide && g.config.teams && shooter.team===victim.team;
    if(suicide) shooter.stats.suicides++;
    else if(friendly) shooter.stats.friendlyKills++;
    else shooter.stats.kills++;
    g.events.push({type:'kill',killer:shooter.id,victim:victim.id,suicide,friendly});
  }
}

function closeRound(g,surviving) {
  const group=surviving.size===1?[...surviving][0]:null;
  const victors=group===null?[]:g.tanks.filter(t=>side(g,t)===group);
  for(const t of victors) {t.score++;t.stats.roundWins++;}
  g.roundWinners=victors.map(t=>t.id);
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
  g.tick++;g.events=[];
  if(g.phase==='intermission') {
    if(--g.remainingTicks===0) nextRound(g);
    return g;
  }
  g.roundTick++;g.remainingTicks--;
  // 交替更新位移顺序，减少两辆坦克争夺狭窄通道时席位编号的偏置。
  for(let n=0;n<g.tanks.length;n++) {
    const t=g.tanks[(n+g.tick)%g.tanks.length];
    if(!t.alive) continue;
    t.stats.aliveTicks++;t.cooldown=Math.max(0,t.cooldown-1);t.rapid=Math.max(0,t.rapid-1);
    const a=actionsBySeatId[t.id]??{};
    const turn=Number(a.right===true)-Number(a.left===true);
    const speed=Number(a.forward===true)-Number(a.back===true);
    t.angle=wrap(t.angle+turn*g.config.turnSpeed/TICK_RATE);
    if(speed) {
      const distance=speed*g.config.tankSpeed*(speed<0?.72:1)/TICK_RATE;
      slide(g.maze,t,Math.cos(t.angle)*distance,Math.sin(t.angle)*distance,g.tanks);
    }
  }
  powerups(g);
  for(const t of g.tanks) if(t.alive && actionsBySeatId[t.id]?.fire===true) fire(g,t);
  advanceShots(g);
  const sides=new Set(g.tanks.filter(t=>t.alive).map(t=>side(g,t)));
  if(sides.size<=1 || g.remainingTicks===0) closeRound(g,sides);
  return g;
}

export function snapshot(g) {
  return {version:g.version,seed:g.seed,tick:g.tick,round:g.round,phase:g.phase,remainingTicks:g.remainingTicks,
    winners:[...g.winners],roundWinners:[...g.roundWinners],reason:g.reason,maze:g.maze,
    tanks:g.tanks.map(copyTank),bullets:copyList(g.bullets),items:copyList(g.items),
    events:g.events.map(e=>e.winners?{...e,winners:[...e.winners]}:{...e})};
}
export function observe(g,id) {
  const me=g.tanks.find(t=>t.id===id);
  if(!me) throw Error('参赛席位不存在');
  const allies=[], enemies=[];
  for(const t of g.tanks) {
    if(t.id===id || !t.alive) continue;
    (g.config.teams && t.team===me.team ? allies : enemies).push(copyTank(t));
  }
  return {version:1,tick:g.tick,round:g.round,remainingTicks:g.remainingTicks,phase:g.phase,
    config:g.config,maze:g.maze,self:copyTank(me),allies,enemies,bullets:copyList(g.bullets),items:copyList(g.items),
    scores:Object.fromEntries(g.tanks.map(t=>[t.id,t.score]))};
}
