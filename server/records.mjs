import fs from 'node:fs';
import path from 'node:path';
import {randomUUID} from 'node:crypto';
import {gzipSync,gunzipSync} from 'node:zlib';
import * as currentEngine from '../engine/index.mjs';
import * as suppliesEngine from '../engine/v17/index.mjs';
import * as hullEngine from '../engine/v16/index.mjs';
import * as rocketEngine from '../engine/v15/index.mjs';
import * as beamEngine from '../engine/v14/index.mjs';
import * as weaponEngine from '../engine/v13/index.mjs';
import * as previousEngine from '../engine/v11/index.mjs';
import * as originalEngine from '../engine/v1/index.mjs';
import {mask,unmask,PROTOCOL} from './protocol.mjs';

const playbackEngines = new Map([currentEngine,suppliesEngine,hullEngine,rocketEngine,beamEngine,weaponEngine,previousEngine,originalEngine]
  .map(engine=>[engine.ENGINE_VERSION ?? '1.0.0',engine]));

export function recording(config,seats,seed,spawnOffset=0) {
  return {version:PROTOCOL,engineVersion:currentEngine.ENGINE_VERSION,id:randomUUID(),created:new Date().toISOString(),
    config,seats,seed,spawnOffset,actionFormat:'每行对应一帧，按席位顺序，以低五位表示 forward/back/left/right/fire',actions:[],checkpoints:[]};
}
export function advance(game,rec,actions) {
  if (game.phase==='finished') return;
  rec.actions.push(rec.seats.map(s=>mask(actions[s.id])));
  currentEngine.step(game,actions);
  // 每 30 秒保存一次完整物理状态，长录像拖动进度时至多补算 899 帧。
  if(game.tick%900===0) rec.checkpoints.push(structuredClone(game));
}
export function summary(rec,game,stats,code) {
  return {id:rec.id,created:rec.created,code,seed:rec.seed,ticks:game.tick,winners:[...game.winners],
    participants:game.tanks.map(t=>({id:t.id,name:t.name,team:t.team,color:t.color,type:t.type,score:t.score,
      ...t.stats,algorithm:stats[t.id]}))};
}
export class RecordStore {
  constructor(directory) {
    this.dir=directory;
    fs.mkdirSync(directory,{recursive:true});
    this.index=[];
    this.cache=new Map();
    this.known=new Set();
    this.refresh();
  }
  refresh() {
    if(Date.now()-this.lastRead<1000) return;
    this.lastRead=Date.now();
    // 批量赛在独立进程写入，只有原子落盘的元数据才对大厅可见。
    for (const fn of fs.readdirSync(this.dir).filter(x=>x.endsWith('.meta.json')&&!this.known.has(x))) {
      try {
        this.index.push(JSON.parse(fs.readFileSync(path.join(this.dir,fn),'utf8')));
        this.known.add(fn);
      } catch (err) {console.error('比赛索引读取失败',fn,err.message);}
    }
    this.index.sort((a,b)=>b.created.localeCompare(a.created));
  }
  save(rec,game,stats,code) {
    rec.result=summary(rec,game,stats,code);
    const base=path.join(this.dir,rec.id);
    fs.writeFileSync(base+'.gz.tmp',gzipSync(JSON.stringify(rec),{level:3}));
    fs.renameSync(base+'.gz.tmp',base+'.json.gz');
    fs.writeFileSync(base+'.meta.tmp',JSON.stringify(rec.result));
    fs.renameSync(base+'.meta.tmp',base+'.meta.json');
    this.known.add(rec.id+'.meta.json');
    this.index.unshift(rec.result);
    return rec.result;
  }
  get(id) {
    if (!/^[a-f0-9-]{36}$/.test(id) || !this.index.some(x=>x.id===id)) return null;
    if (!this.cache.has(id)) {
      const rec=JSON.parse(gunzipSync(fs.readFileSync(path.join(this.dir,id+'.json.gz'))));
      if (this.cache.size>=3) this.cache.delete(this.cache.keys().next().value);
      this.cache.set(id,{rec,game:null});
    }
    return this.cache.get(id);
  }
  frames(id,tick,count) {
    const entry=this.get(id);
    if (!entry) return null;
    const {rec}=entry;
    const engine=playbackEngines.get(rec.engineVersion ?? '1.0.0');
    if(!engine) throw Error('当前播放器不支持这份录像的引擎版本');
    const {createGame,step,snapshot}=engine;
    tick=Math.min(tick,rec.actions.length);
    const checkpoint=rec.checkpoints?.findLast(s=>s.tick<=tick);
    if (!entry.game || entry.game.tick>tick || (checkpoint && entry.game.tick<checkpoint.tick)) {
      entry.game=checkpoint?structuredClone(checkpoint):createGame(rec.config,rec.seats,rec.seed,rec.spawnOffset);
    }
    const game=entry.game;
    const replayStep=()=>step(game,Object.fromEntries(rec.actions[game.tick].map((bits,i)=>[rec.seats[i].id,unmask(bits)])));
    while (game.tick<tick) replayStep();
    const states=[snapshot(game)];
    while (states.length<count && game.tick<rec.actions.length) {replayStep();states.push(snapshot(game));}
    return {id,totalTicks:rec.actions.length,state:states[0],states};
  }
  leaderboard(records=this.index) {
    const entries=new Map();
    for (const match of [...records].reverse()) {
      for (const p of match.participants) {
        const row=entries.get(p.name)??{name:p.name,played:0,wins:0,streak:0,bestStreak:0,kills:0,deaths:0};
        row.played++; row.kills+=p.kills; row.deaths+=p.deaths;
        if (match.winners.includes(p.id)) {row.wins++;row.streak++;} else row.streak=0;
        row.bestStreak=Math.max(row.bestStreak,row.streak);
        row.winRate=row.wins/row.played;
        entries.set(p.name,row);
      }
    }
    return [...entries.values()].sort((a,b)=>b.wins-a.wins || b.winRate-a.winRate || b.kills-a.kills);
  }
}
