// 从正式房间的决策入口计时，包含观测复制、内置首领、指令校验及单席超时处理。
import {mkdirSync,writeFileSync} from 'node:fs';
import {dirname} from 'node:path';
import {createGame,step,ENGINE_VERSION} from '../engine/index.mjs';
import {decisions,metrics,STRIDE,DEADLINE_MS} from '../server/protocol.mjs';

const config={maxSeats:16,cols:12,rows:8,teams:true,targetScore:1,maxRounds:1,roundSeconds:30,powerups:true,powerupSeconds:1};
const seats=Array.from({length:16},(_,i)=>({id:'p'+(i+1),team:i%4+1,type:'bot',difficulty:'boss'}));
const peers=new Map();
const newStats=()=>Object.fromEntries(seats.map(s=>[s.id,metrics()]));
const stats=newStats(), batches=[],fullBatches=[],physics=[];
const picked=new Set(), rooms=[];
function distribution(values) {
  values.sort((a,b)=>a-b);
  return {samples:values.length,p95Ms:+values[Math.ceil(values.length*.95)-1].toFixed(3),maxMs:+values.at(-1).toFixed(3)};
}
function totals(data) {
  const seats=Object.values(data);
  return {decisions:seats.reduce((n,s)=>n+s.decisions,0),timeouts:seats.reduce((n,s)=>n+s.timeouts,0),
    exceptions:seats.reduce((n,s)=>n+s.exceptions,0),maxSingleMs:+Math.max(...seats.map(s=>s.maxMs)).toFixed(3)};
}
for(let i=0;i<4;i++) {
  const seed='arena-boss15-fullroom/'+i,game=createGame(config,seats,seed);
  let inputs={};
  while(game.phase!=='finished') {
    if(game.tick%STRIDE===0) {
      const allAlive=game.tanks.every(t=>t.alive),start=performance.now();
      inputs=await decisions(game,seats,peers,stats);
      const duration=performance.now()-start;
      batches.push(duration);
      if(allAlive)fullBatches.push(duration);
    }
    const start=performance.now();
    step(game,inputs);
    physics.push(performance.now()-start);
    for(const event of game.events)if(event.type==='pickup')picked.add(event.item);
  }
  rooms.push({seed,ticks:game.tick});
}
const railStats=newStats(),railBatches=[];
for(let i=0;i<24;i++) {
  const game=createGame(config,seats,'arena-boss15-fullrail/'+i);
  for(const tank of game.tanks)Object.assign(tank,{weapon:'rail',weaponAmmo:1});
  const start=performance.now();
  await decisions(game,seats,peers,railStats);
  railBatches.push(performance.now()-start);
}
const report={engine:ENGINE_VERSION,runtime:process.version,seatCount:seats.length,config,rooms,decisionStride:STRIDE,deadlineMs:DEADLINE_MS,
  picked:[...picked].sort(),batch:distribution(batches),allAliveBatch:distribution(fullBatches),physics:distribution(physics),...totals(stats),
  allRailStress:{maps:24,batch:distribution(railBatches),...totals(railStats)}};
const dest=process.argv[2];
if(dest){mkdirSync(dirname(dest),{recursive:true});writeFileSync(dest,JSON.stringify(report,null,2)+'\n');}
console.log(JSON.stringify(report,null,2));
