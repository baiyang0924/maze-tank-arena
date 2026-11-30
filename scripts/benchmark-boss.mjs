// 每张图交换一次出生位。两个策略均只调用公开 observe()，使用相同的动作频率和截止时间。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createHash} from 'node:crypto';
import {createGame,observe,step} from '../engine/index.mjs';

import {STRIDE,DEADLINE_MS,cleanAction} from '../server/protocol.mjs';

const root=fileURLToPath(new URL('../',import.meta.url));
const split=process.argv[2]??'test';
if(!['train','test'].includes(split))throw Error('地图集应为 train 或 test');
const count=Number(process.argv[3]??(split==='train'?24:64));
if(!Number.isSafeInteger(count)||count<1||count>1000)throw Error('地图数应为1到1000');
const output=process.argv[4];
const rules=process.argv[5]??'classic';
if(!['classic','powerups'].includes(rules))throw Error('规则应为 classic 或 powerups');
// 可选两个发行版的 engine/policy.mjs，从解压的完整 engine 目录加载其原始依赖。
const currentFile=process.argv[6]??'engine/policy.mjs', baselineFile=process.argv[7]??'engine/v1/policy.mjs';
const {botAction}=await import(pathToFileURL(path.resolve(root,currentFile)));
const {botAction:previousBoss}=await import(pathToFileURL(path.resolve(root,baselineFile)));
const family=process.argv[8]??'boss-duel-v2';
const seats=[{id:'p1',name:'新版首领',type:'bot'},{id:'p2',name:'旧版首领',type:'bot'}];
const terrain=[[6,5],[10,7],[8,6],[12,8]];
const summary={wins:0,losses:0,draws:0,newShots:0,oldShots:0,newSuicides:0,oldSuicides:0};
const timing=[[],[]],timeouts=[0,0],games=[];
for(let i=0;i<count;i++) {
  const seed=family+'/'+split+'/'+i,[cols,rows]=terrain[i%terrain.length];
  const config={cols,rows,seed,targetScore:1,maxRounds:1,roundSeconds:45,powerups:rules==='powerups'};
  for(const spawnOffset of [0,1]) {
    const g=createGame(config,seats,seed,spawnOffset);
    let actions={};const pickups=[0,0];
    while(g.phase!=='finished') {
      if(g.tick%STRIDE===0) {
        actions={};
        // 轮换调用顺序，让冷热缓存与预热效应不固定落在同一选手身上。
        for(const n of [(g.tick/STRIDE+i+spawnOffset)%2,1-(g.tick/STRIDE+i+spawnOffset)%2]) {
          if(!g.tanks[n].alive)continue;
          const id=seats[n].id,obs=observe(g,id),start=performance.now();
          const action=cleanAction((n===0?botAction:previousBoss)(obs,'boss'));
          const ms=performance.now()-start;timing[n].push(ms);
          if(ms<=DEADLINE_MS) actions[id]=action;else {timeouts[n]++;actions[id]={};}
        }
      }
      step(g,actions);
      for(const e of g.events)if(e.type==='pickup')pickups[e.id==='p1'?0:1]++;
    }
    const result=g.winners.includes('p1')?'wins':g.winners.includes('p2')?'losses':'draws';
    summary[result]++;
    const [next,old]=g.tanks.map(t=>t.stats);
    summary.newShots+=next.shots;summary.oldShots+=old.shots;
    summary.newSuicides+=next.suicides;summary.oldSuicides+=old.suicides;
    games.push({seed,cols,rows,spawnOffset,result,ticks:g.tick,pickups,shots:[next.shots,old.shots],suicides:[next.suicides,old.suicides]});
  }
}
function latency(samples) {
  samples.sort((a,b)=>a-b);
  return {decisions:samples.length,meanMs:samples.reduce((s,n)=>s+n,0)/samples.length,
    p95Ms:samples[Math.ceil(samples.length*.95)-1],maxMs:samples.at(-1)};
}
const splits=[0,1].map(spawnOffset=>{
  const group=games.filter(g=>g.spawnOffset===spawnOffset);
  return {spawnOffset,wins:group.filter(g=>g.result==='wins').length,losses:group.filter(g=>g.result==='losses').length,draws:group.filter(g=>g.result==='draws').length};
});
assert.equal(summary.wins+summary.losses+summary.draws,count*2);
// 同图换位并非两个独立样本，以地图为单位做确定性 bootstrap（固定次数与抽样种子）。
let rng=0x923fc004;
function nextRandom(){rng=(Math.imul(rng,1664525)+1013904223)>>>0;return rng/4294967296;}
const rates=[],scoreRates=[];
for(let b=0;b<5000;b++){
  let wins=0,points=0;
  for(let i=0;i<count;i++){
    const pos=2*Math.floor(nextRandom()*count);
    for(const game of [games[pos],games[pos+1]]){
      wins+=Number(game.result==='wins');
      points+=game.result==='wins'?1:game.result==='draws'?.5:0;
    }
  }
  rates.push(wins/(count*2));
  scoreRates.push(points/(count*2));
}
rates.sort((a,b)=>a-b);
scoreRates.sort((a,b)=>a-b);
function digest(file){return createHash('sha256').update(fs.readFileSync(path.resolve(root,file),'utf8').replaceAll('\r\n','\n')).digest('hex');}
const report={split,rules,maps:count,games:count*2,decisionEveryTicks:STRIDE,deadlineMs:DEADLINE_MS,
  runtime:process.version,policySHA256:{boss:digest(path.join(path.dirname(currentFile),'boss.mjs')),shared:digest(currentFile),baseline:digest(baselineFile),baselineBoss:fs.existsSync(path.resolve(root,path.dirname(baselineFile),'boss.mjs'))?digest(path.join(path.dirname(baselineFile),'boss.mjs')):null},seedFamily:family,
  roundSeconds:45,secondsPerTick:1/30,summary,bySpawn:splits,winRate95ByMap:[rates[124],rates[4874]],
  scoreRate:(summary.wins+.5*summary.draws)/(count*2),scoreRate95ByMap:[scoreRates[124],scoreRates[4874]],
  pickups:[0,1].map(n=>games.reduce((total,g)=>total+g.pickups[n],0)),timeouts,latency:timing.map(latency)};
console.log(JSON.stringify(report,null,2));
if(output){
  const dest=path.resolve(root,output);fs.mkdirSync(path.dirname(dest),{recursive:true});
  fs.writeFileSync(dest,JSON.stringify({...report,matches:games},null,2));
}
