import {sendWire} from './protocol.mjs';
import {entityLists} from '../web/state-stream.js';

const topSkip=new Set(['maze',...entityLists]);
const windowFrames=8;
const softBuffer=16*1024;
const keyInterval=180;
const object=v=>v!==null && typeof v==='object' && !Array.isArray(v);

function fieldsChanged(before,after,skip) {
  let patch;
  for(const key of Object.keys(after)) {
    if(skip?.has(key))continue;
    const a=before[key],b=after[key];
    if(a===b)continue;
    let value=b;
    if(object(a) && object(b)) {
      value=fieldsChanged(a,b);
      if(!value)continue;
    } else if(Array.isArray(a) && Array.isArray(b) && a.length===b.length &&
              (!a.length || JSON.stringify(a)===JSON.stringify(b)))continue;
    (patch??={})[key]=value;
  }
  const removed=Object.keys(before).filter(key=>!skip?.has(key) && !Object.hasOwn(after,key));
  if(removed.length)(patch??={})['-']=removed;
  return patch;
}

function listChanges(before,after) {
  const previous=new Map(before.map(v=>[v.id,v])), ids=new Set(after.map(v=>v.id));
  const remove=before.filter(v=>!ids.has(v.id)).map(v=>v.id);
  const add=[],edit=[];
  for(const item of after) {
    const old=previous.get(item.id);
    if(!old){add.push(item);continue;}
    const patch=fieldsChanged(old,item);
    if(patch)edit.push([item.id,patch]);
  }
  const natural=before.filter(v=>ids.has(v.id)).concat(add);
  const reordered=after.some((v,i)=>v.id!==natural[i].id);
  if(!edit.length && !remove.length && !add.length && !reordered)return;
  return {...(edit.length?{edit}:{}),...(add.length?{add}:{}),...(remove.length?{remove}:{}),
    ...(reordered?{order:after.map(v=>v.id)}:{})};
}

// 同一轮广播有多个访客共享同一对快照，仅计算一次差异；慢连接仍用它最后收到的基线。
const deltas=new WeakMap();
export function stateDelta(before,after) {
  let sources=deltas.get(after);
  if(!sources){sources=new WeakMap();deltas.set(after,sources);}
  const cached=sources.get(before);
  if(cached)return cached;
  const delta={fields:fieldsChanged(before,after,topSkip)??{}};
  for(const name of entityLists) {
    const change=listChanges(before[name],after[name]);
    if(change)delta[name]=change;
  }
  sources.set(before,delta);
  return delta;
}

export class StateSender {
  constructor(ws) {
    this.ws=ws;
    this.frame=0;
    this.confirmed=0;
    this.pendingEvents=[];
  }
  offer(game,state,inputSeq=-1,inputTick=0,force=false) {
    const newGame=game!==this.game;
    const latest=this.latest;
    const boundary=newGame || !latest || state.round!==latest.round || state.phase!==latest.phase ||
      state.tick<latest.tick || (latest.countdownTicks>0 && state.countdownTicks===0);
    if(newGame) {
      this.game=game;this.previous=null;this.pendingEvents=[];
    } else if(this.pending && latest.tick!==state.tick) {
      // 过时的位置无需排队，但中间帧的拾取、开火、击毁等事件仍按发生顺序带过去。
      this.pendingEvents.push(...latest.events);
    }
    this.latest=state;this.pending=true;this.inputSeq=inputSeq;this.inputTick=inputTick;
    if(this.pendingEvents.length>512){this.ws.close(1013,'state stream stalled');return;}
    this.flush(force || boundary);
  }
  acknowledge(frame) {
    if(!Number.isSafeInteger(frame) || frame<=this.confirmed || frame>this.frame)return;
    this.confirmed=frame;this.flush(false);
  }
  sync(force=false) {
    if(!this.latest || (!force && performance.now()-(this.lastSync??-Infinity)<400))return;
    this.lastSync=performance.now();
    this.previous=null;this.pending=true;this.flush(true);
  }
  flush(force) {
    if(!this.pending || this.ws.readyState!==1)return;
    // 持续拥塞时断开这一端，用已有的席位重连流程重新取得房间和关键帧。
    if(!this.ws.fastSend && this.ws.bufferedAmount>=2_000_000){this.ws.close(1013,'state stream stalled');return;}
    if(!force && (this.frame-this.confirmed>=windowFrames || (!this.ws.fastSend && this.ws.bufferedAmount>softBuffer)))return;
    const state=this.pendingEvents.length?{...this.latest,events:[...this.pendingEvents,...this.latest.events]}:this.latest;
    const previous=this.previous;
    const key=!previous || state.maze!==previous.maze || state.round!==previous.round ||
      state.tick<previous.tick || state.tick-this.keyTick>=keyInterval;
    const packet=key?{type:'state',state}:{type:'delta',base:this.frame,...stateDelta(previous,state)};
    packet.frame=++this.frame;packet.inputSeq=this.inputSeq;packet.inputTick=this.inputTick;
    sendWire(this.ws,JSON.stringify(packet));
    if(key)this.keyTick=state.tick;
    this.previous=state;this.pending=false;this.pendingEvents=[];
  }
}
