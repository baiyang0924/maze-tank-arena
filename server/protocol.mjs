import {randomBytes} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {observe, botAction} from '../engine/index.mjs';

export const PROTOCOL = 1;
export const STRIDE = 3;
export const DEADLINE_MS = 80;
export const BUTTONS = ['forward','back','left','right','fire'];
export const secret = () => randomBytes(24).toString('base64url');
export function sendWire(ws,raw) {
  if(ws?.readyState!==1)return;
  if(ws.fastSend)ws.fastSend(raw);
  else if(ws.bufferedAmount<2_000_000)ws.send(raw);
}
export const send = (ws,msg) => sendWire(ws,JSON.stringify(msg));
export function requireValue(valid, message) {
  if (!valid) throw new Error(message);
}
export function cleanAction(input) {
  requireValue(input && typeof input === 'object' && !Array.isArray(input), '动作格式无效');
  requireValue(Object.keys(input).every(k=>BUTTONS.includes(k) && typeof input[k] === 'boolean'), '动作只能包含五个布尔按键');
  return Object.fromEntries(BUTTONS.filter(k=>input[k]).map(k=>[k,true]));
}
export const mask = a => BUTTONS.reduce((bits,k,i)=>bits | ((a?.[k] ? 1 : 0)<<i),0);
export const unmask = bits => Object.fromEntries(BUTTONS.filter((_,i)=>bits & (1<<i)).map(k=>[k,true]));
const colors = ['#f6b64b','#56d7ca','#ee698a','#8daaf8','#bb93fd','#e38c56','#b4d35f','#88d2fd'];
export function cleanSeats(input, config) {
  requireValue(Array.isArray(input) && input.length <= config.maxSeats && input.length >= 2,'参赛人数须在 2 与席位上限之间');
  const ids = new Set();
  const result = input.map((s,i)=>{
    requireValue(s && typeof s === 'object','席位格式无效');
    const id = s.id ?? 'p'+(i+1);
    requireValue(typeof id==='string' && /^p[1-9][0-9]?$/.test(id) && !ids.has(id),'席位编号无效或重复');
    ids.add(id);
    requireValue(['local','remote','bot','algorithm'].includes(s.type),'席位类型无效');
    const name = s.name ?? ('玩家 '+(i+1));
    requireValue(typeof name==='string' && name.trim().length>=1 && name.trim().length<=32,'名称须为 1 至 32 个字符');
    const team = s.team ?? i+1, difficulty = s.difficulty ?? config.difficulty;
    requireValue(Number.isInteger(team) && team>=1 && team<=16,'队伍编号须为 1 至 16');
    requireValue(['easy','normal','hard','boss','laika'].includes(difficulty),'未知人机难度');
    const color=s.color??colors[i%colors.length], barrel=s.barrel??color, skin=s.skin??'classic';
    requireValue([color,barrel].every(v=>typeof v==='string' && /^#[0-9a-f]{6}$/i.test(v)),'请选择有效的外观颜色');
    requireValue(['classic','heavy','scout'].includes(skin),'未知坦克外观');
    return {id,name:name.trim(),type:s.type,team,color,barrel,skin,difficulty};
  });
  requireValue(new Set(result.map(s=>s.name)).size===result.length,'同一场的参赛者需要使用不同的名称');
  requireValue(!config.teams || new Set(result.map(s=>s.team)).size>=2,'组队对战需要至少两支队伍');
  return result;
}
export const metrics = () => ({decisions:0,timeouts:0,exceptions:0,disconnects:0,offlineDecisions:0,totalMs:0,maxMs:0});
export function timing(stat, elapsed) {
  stat.totalMs+=elapsed;
  stat.maxMs=Math.max(stat.maxMs,elapsed);
}
// 决策序号跨比赛单调递增，旧比赛的迟到消息没有机会被下一场使用。
let nextFrame=1;
export function askPeer(peer, observation, stat) {
  if (peer?.ws?.readyState!==1) {stat.offlineDecisions++; return Promise.resolve({});}
  const start=performance.now(), frame=nextFrame++;
  return new Promise(resolve=>{
    const finish=(action={},reason)=>{
      if (peer.pending?.frame!==frame) return;
      clearTimeout(timer);
      peer.pending=null;
      timing(stat,performance.now()-start);
      if (reason) stat[reason]++;
      resolve(action);
    };
    const timer=setTimeout(()=>finish({},'timeouts'),DEADLINE_MS);
    peer.pending={frame,finish,start};
    send(peer.ws,{type:'observe',version:PROTOCOL,frame,observation});
  });
}
export function acceptDecision(peer,msg) {
  const req=peer.pending;
  if (!req || msg.frame!==req.frame) return;
  if (performance.now()-req.start>DEADLINE_MS) return req.finish({},'timeouts');
  if (msg.error===true) return req.finish({},'exceptions');
  try {req.finish(cleanAction(msg.action));} catch {req.finish({},'exceptions');}
}
export async function decisions(game,seats,peers,stats) {
  const actions={};
  // 先把同一逻辑帧的观测发给所有外部进程，再计算内置算法。
  const live=seats.filter(s=>game.tanks.find(t=>t.id===s.id)?.alive);
  const external=live.filter(s=>s.type==='algorithm').map(async s=>{
    stats[s.id].decisions++;
    actions[s.id]=await askPeer(peers.get(s.id),observe(game,s.id),stats[s.id]);
  });
  for (const s of live.filter(s=>s.type==='bot')) {
    const stat=stats[s.id], obs=observe(game,s.id), start=performance.now();
    stat.decisions++;
    try {
      actions[s.id]=cleanAction(botAction(obs,s.difficulty));
      if (performance.now()-start>DEADLINE_MS) {actions[s.id]={};stat.timeouts++;}
    } catch {actions[s.id]={};stat.exceptions++;}
    timing(stat,performance.now()-start);
  }
  await Promise.all(external);
  return actions;
}
