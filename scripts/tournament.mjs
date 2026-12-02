import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import {spawn} from 'node:child_process';
import {once} from 'node:events';
import {WebSocketServer} from 'ws';
import {createGame,normalizeConfig} from '../engine/index.mjs';
import {cleanSeats,secret,metrics,decisions,acceptDecision,send,STRIDE,DEADLINE_MS} from '../server/protocol.mjs';
import {RecordStore,recording,advance} from '../server/records.mjs';

const root=fileURLToPath(new URL('../',import.meta.url)), args=process.argv.slice(2);
const arg=(name,def)=>args.includes(name)?args[args.indexOf(name)+1]:def;
const settings=JSON.parse(fs.readFileSync(path.resolve(root,arg('--config','scripts/tournament-config.json'))));
const requested=Number(arg('--games',settings.games)), split=arg('--split',settings.split);
const mapCount=settings.mapsPerSplit, entries=settings.competitors;
if(!Number.isInteger(requested)||requested<1||requested>100000||!['train','test'].includes(split)||
   !Number.isInteger(mapCount)||mapCount<1||mapCount>10000||!Array.isArray(entries)||entries.length<2||entries.length>16)
  throw Error('检查比赛场数、地图集和选手数');
if(new Set(entries.map(e=>e.name)).size!==entries.length) throw Error('选手名称需要唯一');
for(const e of entries) if(e.script && !fs.existsSync(path.resolve(root,e.script))) throw Error('没有找到算法文件 '+e.script);
const baseConfig=normalizeConfig({targetScore:1,maxRounds:1,roundSeconds:settings.roundSeconds,cols:settings.cols,rows:settings.rows,
  ...(settings.stormMode===undefined?{}:{stormMode:settings.stormMode})});
const bundledPython=path.join(root,'runtime/python/python.exe');
const python=process.env.ARENA_PYTHON ?? (process.platform==='win32' ? (fs.existsSync(bundledPython) ? bundledPython : 'python') : 'python3');
const dataDir=path.resolve(root,arg('--data',process.env.ARENA_DATA??'data'));
const stamp=new Date().toISOString().replaceAll(':','-').replaceAll('.','-');
const output=path.join(dataDir,'tournaments',stamp);
fs.mkdirSync(output,{recursive:true});
const records=new RecordStore(path.join(dataDir,'records'));
const wss=new WebSocketServer({host:'127.0.0.1',port:0,maxPayload:16384});
await once(wss,'listening');
const wsUrl='ws://127.0.0.1:'+wss.address().port+'/ws';
let current=null;
wss.on('connection',ws=>{
  let peer;
  ws.on('error',()=>{});
  ws.on('close',()=>{if(peer){peer.ws=null;if(peer.inGame) peer.stat.disconnects++;peer.pending?.finish();}});
  ws.on('message',raw=>{
    try {
      const m=JSON.parse(raw.toString());
      if(peer && m.type==='decision') return acceptDecision(peer,m);
      const slot=current?.get(m.seatId);
      if(!slot || slot.key!==m.key || m.type!=='algorithm' || m.code!=='BATCH' || slot.ws) return ws.close();
      peer=slot;peer.ws=ws;send(ws,{type:'welcome',role:'algorithm',seatIds:[m.seatId]});peer.connected();
    } catch {ws.close();}
  });
});
function launch(e,seat,peers,stat) {
  let connected,reject;
  const ready=new Promise((resolve,rej)=>{connected=resolve;reject=rej;});
  const key=secret(), peer={connected,key,ws:null,stat,inGame:false};peers.set(seat.id,peer);
  const child=spawn(python,['-B',path.join(root,'scripts/limited-bot.py'),path.resolve(root,e.script),'--url',wsUrl,'--seat',seat.id,'--code','BATCH'],
    {cwd:root,env:{...process.env,ARENA_BOT_KEY:key,PYTHONIOENCODING:'utf-8'},stdio:['ignore','ignore','pipe'],windowsHide:true});
  let stderr='';child.stderr.on('data',data=>{stderr=(stderr+data).slice(-3000);});
  child.on('error',reject);child.once('exit',code=>reject(Error('算法提前退出 '+code+' '+stderr)));
  const timeout=setTimeout(()=>reject(Error(e.name+' 连接超时 '+stderr)),8000);
  return {child,peer,ready:ready.finally(()=>clearTimeout(timeout))};
}
const pairs=[];
for(let a=0;a<entries.length;a++) for(let b=a+1;b<entries.length;b++) pairs.push([a,b]);
const cycle=pairs.length*2,total=Math.ceil(requested/cycle)*cycle;
const games=[];
function counter(){return {games:0,wins:0,losses:0,draws:0,unresolved:0,suicides:0,deaths:0,timeouts:0,exceptions:0,decisions:0,disconnects:0,offlineDecisions:0};}
const totals=Object.fromEntries(entries.map(e=>[e.name,counter()]));
// Wilson 分数区间。重复的同图换位场次彼此有关，区间只作描述。
function interval(k,n){if(!n) return [0,1];const z=1.95996398454,p=k/n,den=1+z*z/n,mid=p+z*z/(2*n),d=z*Math.sqrt(p*(1-p)/n+z*z/(4*n*n));return [Math.max(0,(mid-d)/den),Math.min(1,(mid+d)/den)];}
try {
  for(let i=0;i<total;i++) {
    const mapIndex=Math.floor(i/cycle)%mapCount,seed='arena-v1/'+split+'/'+mapIndex,offset=i%2;
    const pair=pairs[Math.floor(i/2)%pairs.length].map(j=>entries[j]);
    const config={...baseConfig,seed};
    const seats=cleanSeats(pair.map((e,k)=>({id:'p'+(k+1),name:e.name,type:e.script?'algorithm':'bot',difficulty:e.difficulty??'boss'})),config);
    const stats=Object.fromEntries(seats.map(s=>[s.id,metrics()]));
    const peers=new Map(),workers=[];
    current=peers;
    const row={index:i+1,seed,spawnOffset:offset,competitors:pair.map(e=>e.name),result:'unresolved',winners:[],stats:{}};
    try {
      for(let n=0;n<2;n++) if(pair[n].script) workers.push(launch(pair[n],seats[n],peers,stats[seats[n].id]));
      await Promise.all(workers.map(w=>w.ready));
      workers.forEach(w=>w.peer.inGame=true);
      const game=createGame(config,seats,seed,offset),rec=recording(config,seats,seed,offset);
      let act={};
      while(game.phase!=='finished') {
        if(game.phase==='playing' && game.tick%STRIDE===0) act=await decisions(game,seats,peers,stats);
        for(const s of seats) if(s.type==='algorithm' && !peers.get(s.id)?.ws) act[s.id]={};
        advance(game,rec,act);
      }
      const meta=records.save(rec,game,stats,'算法评测');
      row.record=rec.id;row.winners=meta.participants.filter(p=>meta.winners.includes(p.id)).map(p=>p.name);
      row.result=row.winners.length?'win':'draw';
      for(const p of meta.participants) row.stats[p.name]={...p.algorithm,suicides:p.suicides,deaths:p.deaths};
    } catch(error) {row.problem=error.message;console.error('未决',i+1,error.message);}
    finally {
      current=null;
      for(const w of workers) {w.peer.inGame=false;send(w.peer.ws,{type:'over'});}
      await Promise.all(workers.map(async w=>{
        if(w.child.exitCode!==null || w.child.signalCode!==null) return;
        const timer=setTimeout(()=>w.child.kill(),500);
        try{await once(w.child,'close');}catch{} finally{clearTimeout(timer);}
      }));
    }
    games.push(row);
    for(const e of pair) {
      const c=totals[e.name],r=row.stats[e.name]??{}; c.games++;
      c[row.result==='unresolved'?'unresolved':row.result==='draw'?'draws':row.winners.includes(e.name)?'wins':'losses']++;
      for(const k of ['suicides','deaths','decisions','timeouts','exceptions','disconnects','offlineDecisions']) c[k]+=r[k]??0;
    }
    if((i+1)%10===0 || i+1===total) console.log('已完成',i+1,'/',total);
  }
} finally {for(const ws of wss.clients) ws.terminate();wss.close();}
for(const row of Object.values(totals)) {
  for(const k of ['wins','losses','draws','unresolved']) {row[k+'Rate']=row[k]/row.games;row[k+'95']=interval(row[k],row.games);}
  row.suicideRate=row.suicides/Math.max(1,row.deaths);
  row.timeoutRate=row.timeouts/Math.max(1,row.decisions);row.exceptionRate=row.exceptions/Math.max(1,row.decisions);
}
const resourceLimits={platform:process.platform,architecture:process.arch,refereeNode:process.version,
  localPython:{logicalProcessors:1,memoryMiB:512,processes:1},allCompetitorsExternal:entries.every(e=>Boolean(e.script))};
const report={version:1,split,requested,total,settings,mapCount,resourceLimits,deadlineMs:DEADLINE_MS,decisionEveryTicks:STRIDE,totals,games};
fs.writeFileSync(path.join(output,'report.json'),JSON.stringify(report,null,2));
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const pct=n=>(n*100).toFixed(1)+'%';
const table=(titles,rows)=>'<table><thead><tr>'+titles.map(x=>'<th>'+esc(x)+'</th>').join('')+'</tr></thead><tbody>'+rows.map(r=>'<tr>'+r.map(v=>'<td>'+esc(v)+'</td>').join('')+'</tr>').join('')+'</tbody></table>';
const table1=table(['选手','场数','胜率（95% 区间）','负率','平局','未决','自杀/死亡','超时/决策','异常/决策'],Object.entries(totals).map(([n,s])=>[n,s.games,pct(s.winsRate)+'（'+s.wins95.map(pct).join(' – ')+'）',...[s.lossesRate,s.drawsRate,s.unresolvedRate,s.suicideRate,s.timeoutRate,s.exceptionRate].map(pct)]));
const table2=table(['场次','地图','1号出生点选手','2号出生点选手','获胜者'],games.map(r=>[r.index,r.seed,r.competitors[r.spawnOffset],r.competitors[1-r.spawnOffset],r.winners.join('、')||(r.result==='draw'?'平局':'未决')]));
fs.writeFileSync(path.join(output,'report.html'),'<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>竞技场 · 算法比赛报告</title><style>*{box-sizing:border-box}body{margin:4vw auto;max-width:1160px;background:#14191c;color:#f2eadc;font:16px/1.6 system-ui}h1{color:#ffbf55}table{border-collapse:collapse;width:100%;margin:20px 0}th,td{text-align:left;padding:9px;border-bottom:1px solid #374044}th{color:#f7bd62}</style><h1>算法比赛报告</h1><p>'+total+' 场 · '+(split==='test'?'测试地图集':'训练地图集')+' · 每张图双方交换出生位置 · 每 '+STRIDE+' 帧决策一次</p>'+table1+'<p>胜负、平局与未决均以参赛场数为分母。无法开赛计为未决。胜率使用 Wilson 区间，同图换位的结果可能相关。</p><h2>逐图与出生点</h2>'+table2+'</html>');
fs.writeFileSync(path.join(output,'environment.json'),JSON.stringify(resourceLimits,null,2));
fs.writeFileSync(path.join(dataDir,'tournaments','latest.txt'),output);
console.log('报告：',path.join(output,'report.html'));
if(games.some(g=>g.result==='unresolved')) process.exitCode=2;
