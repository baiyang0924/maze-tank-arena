import {randomInt} from 'node:crypto';
import {performance} from 'node:perf_hooks';
import {createGame,normalizeConfig,snapshot} from '../engine/index.mjs';
import {secret,requireValue as check,send,cleanSeats,cleanAction,metrics,decisions,acceptDecision,STRIDE} from './protocol.mjs';
import {recording,advance} from './records.mjs';
import {StateSender} from './state-stream.mjs';

const GRACE=60000;
const COUNTDOWN=90;
const humanRound = r => r.seats.some(s=>s.type==='local' || s.type==='remote') ? COUNTDOWN : 0;
const opposite={forward:'back',back:'forward',left:'right',right:'left'};
function configFor(raw={}) {
  return normalizeConfig({seed:randomInt(0,0xffffffff),...raw});
}
export class Rooms {
  constructor(store,lan,invites=null) {
    this.store=store; this.lan=lan; this.invites=invites; this.rooms=new Map(); this.clients=new Map();
  }
  welcome(p) {
    p.stream=p.ws?.streamRequested && p.role!=='algorithm'?new StateSender(p.ws):null;
    send(p.ws,{type:'welcome',code:p.room.code,token:p.token,role:p.role,seatIds:p.ids,lan:p.ws?.sharedRoom?[]:this.lan});
  }
  sendState(p,r,message,force=false) {
    if(p.stream && p.ws)p.stream.offer(r.game,message.state,p.appliedSeq,p.appliedTick,force);
    else send(p.ws,message);
  }
  broadcast(r,msg,force=false) {
    for(const p of r.members)if(p.role!=='algorithm' && p.ws) {
      if(msg.type==='state')this.sendState(p,r,msg,force);
      else send(p.ws,msg);
    }
  }
  view(r,p) {
    const seats=r.seats.map(s=>{
      const owner=[...r.members].find(p=>p.ids.includes(s.id));
      return {...s,connected:s.type==='bot'||!!owner?.ws,ready:s.type==='bot'||!!owner?.ready};
    });
    return {code:r.code,phase:r.phase,config:r.config,seats,hostReady:r.host.ready,
      spectators:[...r.members].filter(m=>m.role==='spectator' && m.ws).length,
      ...(p===r.host?{algorithmKeys:Object.fromEntries(r.keys),internet:this.invites?.status(r,p.ws)}:{})};
  }
  roomInfo(r) {
    for(const p of r.members) if(p.role!=='algorithm') send(p.ws,{type:'room',room:this.view(r,p)});
  }
  state(r) {
    const state=snapshot(r.game);
    state.countdownTicks=r.countdownTicks;
    state.tanks=state.tanks.map(t=>{
      const stats=r.stats[t.id];
      return {...t,algorithmStats:{...stats,avgDecisionMs:stats.totalMs/Math.max(1,stats.decisions-stats.offlineDecisions)}};
    });
    return {type:'state',state};
  }
  attach(ws,r,role,ids) {
    const p={ws,room:r,role,ids,token:secret(),seq:new Map(),ready:role==='algorithm',since:Date.now()};
    r.members.add(p); this.clients.set(ws,p);
    return p;
  }
  enter(ws,msg) {
    check(!this.clients.has(ws),'请先离开当前房间');
    ws.streamRequested=ws.wan && msg.stateStream===1 && msg.type!=='algorithm';
    if(ws.sharedRoom) {
      check(msg.type!=='create' && String(msg.code)===ws.sharedRoom.code && this.rooms.get(String(msg.code))===ws.sharedRoom,'这个邀请只允许加入房主分享的房间');
      check(msg.type!=='resume' || msg.token!==ws.sharedRoom.host.token,'请从本机原地址恢复房主身份');
    }
    if(msg.type==='create') {
      check(this.rooms.size<100,'房间已满，请稍后再试');
      const config=configFor(msg.config),seats=cleanSeats(msg.seats,config);
      let code;
      do {code=String(randomInt(100000,1000000));} while(this.rooms.has(code));
      const r={code,config,seats,keys:new Map(),members:new Set(),phase:'lobby',generation:0,inputs:{},game:null,records:new Set()};
      for (const s of seats.filter(s=>s.type==='algorithm')) r.keys.set(s.id,secret());
      this.rooms.set(code,r);
      r.host=this.attach(ws,r,'host',seats.filter(s=>s.type==='local').map(s=>s.id));
      this.welcome(r.host);this.roomInfo(r);return;
    }
    const r=this.rooms.get(String(msg.code));
    check(r,'房间不存在或已关闭，请核对房间码');
    if (msg.type==='resume') {
      const p=[...r.members].find(p=>p.token===msg.token);
      check(p && !p.ws && Date.now()-p.since<GRACE,'重连凭据失效或席位仍在线');
      p.ws=ws;p.token=secret();p.seq.clear();p.appliedSeq=-1;p.appliedTick=0;
      this.clients.set(ws,p);this.welcome(p);
      if(p===r.host && r.autoPaused) {r.phase='playing';r.autoPaused=false;r.due=performance.now();}
    } else if(msg.type==='algorithm') {
      check(r.keys.has(msg.seatId) && r.keys.get(msg.seatId)===msg.key,'算法席位或密钥无效');
      let p=[...r.members].find(m=>m.role==='algorithm' && m.ids[0]===msg.seatId);
      check(!p?.ws,'该算法席位已连接');
      if(p) {p.ws=ws;this.clients.set(ws,p);} else p=this.attach(ws,r,'algorithm',[msg.seatId]);
      r.peers?.set(msg.seatId,p);
      this.welcome(p);
    } else {
      const spectator=msg.role==='spectator';
      check(spectator || (msg.role==='player' || !msg.role),'加入身份无效');
      check(spectator || r.phase==='lobby','比赛已开始，可以观战或用原凭据重连');
      check(r.members.size<40,'该房间已满');
      const seat=r.seats.find(s=>s.type==='remote' && (!msg.seatId||s.id===msg.seatId) && ![...r.members].some(m=>m.ids.includes(s.id)));
      check(spectator || seat,'没有空闲的远程真人席位');
      this.welcome(this.attach(ws,r,spectator?'spectator':'player',spectator?[]:[seat.id]));
    }
    this.roomInfo(r);
    if (r.game && this.clients.get(ws)?.role!=='algorithm')this.sendState(this.clients.get(ws),r,this.state(r),true);
  }
  receive(ws,msg) {
    check(msg && typeof msg==='object' && !Array.isArray(msg),'消息格式无效');
    if (['create','join','resume','algorithm'].includes(msg.type)) return this.enter(ws,msg);
    const p=this.clients.get(ws);
    check(p,'请先创建或加入房间');
    const r=p.room;
    if (msg.type==='leave') {this.leave(p);send(ws,{type:'left'});return;}
    if (msg.type==='decision') {check(p.role==='algorithm','该席位没有算法权限');acceptDecision(p,msg);return;}
    if(msg.type==='stateAck'){p.stream?.acknowledge(msg.frame);return;}
    if(msg.type==='stateSync'){p.stream?.sync();return;}
    if (msg.type==='action') {
      check(['host','player'].includes(p.role) && p.ids.includes(msg.seatId),'只能控制自己的真人席位');
      if (r.phase!=='playing') return;
      check(Number.isSafeInteger(msg.seq) && msg.seq>=0,'动作序号无效');
      if (msg.seq<=(p.seq.get(msg.seatId)??-1)) return;
      const id=msg.seatId,keys=cleanAction(msg.action);
      if(msg.reset===true) {
        check(Object.keys(keys).length===0,'松开全部按键时动作应为空');
        delete r.pendingPresses[id];
      } else if(!r.countdownTicks && r.game.phase==='playing' && r.game.tanks.some(t=>t.id===id && t.alive)) {
        // 两个相邻物理帧之间完成的点击保留一个采样；已经采到的长按在松键后立即停止。
        const edges=r.pendingPresses[id]??={};
        for(const key of Object.keys(keys)) {
          if(!r.inputs[id]?.[key]) edges[key]=true;
          if(opposite[key] && !keys[opposite[key]]) delete edges[opposite[key]];
        }
      }
      r.inputs[id]=keys;p.seq.set(id,msg.seq);
      if(p.stream && msg.seq>(p.appliedSeq??-1))p.pendingSeq=Math.max(p.pendingSeq??-1,msg.seq);
      r.inputChanged=true;
      return;
    }
    if (msg.type==='ready') {
      check(r.phase==='lobby' && ['host','player'].includes(p.role) && typeof msg.value==='boolean','当前无法设置准备状态');
      p.ready=msg.value;this.roomInfo(r);return;
    }
    check(p===r.host,'只有房主可以更改房间和比赛');
    switch(msg.type) {
      case 'internetOpen':
      case 'internetClose':
        check(ws.localOwner && this.invites,'请在开服电脑上打开本机游戏页面，使用房主身份邀请异地好友');
        if(msg.type==='internetOpen') void this.invites.open(r);
        else void this.invites.close(r);
        return;
      case 'update': {
        check(r.phase==='lobby','仅大厅可以更改设置');
        const config=normalizeConfig({...r.config,...msg.config}),seats=cleanSeats(msg.seats??r.seats,config);
        for (const m of r.members) if(m!==r.host && m.ids.length) {
          const old=r.seats.find(x=>x.id===m.ids[0]),fresh=seats.find(x=>x.id===m.ids[0]);
          check(fresh?.type===old?.type,'请先让已加入该席位的参赛者离开');
        }
        r.config=config;r.seats=seats;
        r.keys=new Map(seats.filter(s=>s.type==='algorithm').map(s=>[s.id,r.keys.get(s.id)??secret()]));
        r.host.ids=seats.filter(s=>s.type==='local').map(s=>s.id);
        for (const m of r.members) m.ready=m.role==='algorithm';
        this.welcome(r.host);break;
      }
      case 'start':
        if(r.phase==='playing') return;
        check(r.phase==='lobby','当前无法开始');
        this.start(r);break;
      case 'restart':
        if(r.phase==='playing' && performance.now()-r.started<500) return;
        this.start(r);break;
      case 'regenerate':
        r.config={...r.config,seed:randomInt(0,0xffffffff)};
        if (r.phase!=='lobby') this.start(r);
        break;
      case 'pause':
        if(r.phase==='paused') return;
        check(r.phase==='playing','当前无法暂停');this.freeze(r);break;
      case 'resumeGame':
        if(r.phase==='playing') return;
        check(r.phase==='paused','当前无法继续');r.phase='playing';r.autoPaused=false;r.due=performance.now();break;
      case 'lobby':
        this.cancel(r);r.game=null;r.phase='lobby';r.autoPaused=false;
        for (const m of r.members) m.ready=m.role==='algorithm';
        break;
      default: throw new Error('未知的房间指令');
    }
    this.roomInfo(r);
    if (r.game) this.broadcast(r,this.state(r),true);
  }
  cancel(r) {
    r.generation++;r.busy=false;r.inputs={};r.held={};r.pendingPresses={};r.inputChanged=false;
    for(const m of r.members){m.pending?.finish();delete m.pendingSeq;}
  }
  freeze(r) {this.cancel(r);r.phase='paused';}
  start(r) {
    const peers=new Map([...r.members].flatMap(p=>p.ids.map(id=>[id,p])));
    for (const s of r.seats.filter(s=>s.type==='remote'||s.type==='algorithm')) {
      check(peers.get(s.id)?.ws && peers.get(s.id)?.ready,s.name+' 尚未连接或准备');
    }
    const game=createGame(r.config,r.seats,r.config.seed);
    this.cancel(r);
    r.game=game;r.peers=peers;r.host.ready=true;r.phase='playing';r.autoPaused=false;
    for(const p of r.members){p.appliedSeq=-1;p.appliedTick=0;}
    r.rec=recording(r.config,r.seats,r.config.seed);
    r.stats=Object.fromEntries(r.seats.map(s=>[s.id,metrics()]));
    r.countdownTicks=humanRound(r);
    r.started=performance.now();r.due=r.started+(r.countdownTicks?1000/30:0);
  }
  async tick(r) {
    const generation=r.generation,game=r.game;
    r.busy=true;
    try {
      // 预备时间只属于真人房间。物理、道具、回合时限和录像的逻辑帧全部保持冻结。
      if(r.countdownTicks>0) {
        r.countdownTicks--;
        if(r.countdownTicks%3===0) this.broadcast(r,this.state(r));
        return;
      }
      if (game.phase==='playing' && game.tick%STRIDE===0) {
        const chosen=await decisions(game,r.seats,r.peers,r.stats);
        if (r.generation!==generation) return;
        r.held=chosen;
      }
      const actions={...r.held,...r.inputs};
      for(const [id,pressed] of Object.entries(r.pendingPresses)) actions[id]={...pressed,...r.inputs[id]};
      r.pendingPresses={};
      for(const s of r.seats) if(s.type==='algorithm' && !r.peers.get(s.id)?.ws) actions[s.id]={};
      const round=game.round;
      advance(game,r.rec,actions);
      for(const p of r.members)if(p.pendingSeq!==undefined) {
        p.appliedSeq=p.pendingSeq;p.appliedTick=game.tick;delete p.pendingSeq;
      }
      if(game.round!==round) {r.countdownTicks=humanRound(r);r.held={};}
      if (r.inputChanged || game.tick%2===0 || game.events?.length || game.phase==='finished') this.broadcast(r,this.state(r));
      r.inputChanged=false;
      if(game.phase==='finished') {
        r.phase='finished';
        this.store.save(r.rec,game,r.stats,r.code);
        r.records.add(r.rec.id);
        this.broadcast(r,{type:'saved',id:r.rec.id});
        for(const m of r.members) if(m.role==='algorithm') send(m.ws,{type:'over',winners:game.winners,id:r.rec.id});
        this.roomInfo(r);
      }
    } catch(err) {
      console.error('房间运行异常',r.code,err);
      this.freeze(r);this.broadcast(r,{type:'error',message:'比赛已暂停：'+err.message});this.roomInfo(r);
    } finally {
      if(r.generation===generation) {r.busy=false;r.due=Math.max(r.due+1000/30,performance.now()-30);}
    }
  }
  update() {
    const now=performance.now();
    for(const r of this.rooms.values()) {
      for(const p of [...r.members]) if(!p.ws && Date.now()-p.since>=GRACE) this.leave(p);
      if(this.rooms.has(r.code) && r.phase==='playing' && !r.busy && r.due<=now) void this.tick(r);
    }
  }
  disconnect(ws) {
    const p=this.clients.get(ws);
    if(!p) return;
    this.clients.delete(ws);p.ws=null;p.stream=null;delete p.pendingSeq;p.since=Date.now();
    const r=p.room;
    for(const id of p.ids) {
      delete r.inputs[id];
      if(r.held) delete r.held[id];
      if(r.pendingPresses) delete r.pendingPresses[id];
    }
    if(p.role==='algorithm') {
      if(r.phase==='playing' && r.stats) r.stats[p.ids[0]].disconnects++;
      p.pending?.finish();
    }
    if(p===r.host && r.phase==='playing') {this.freeze(r);r.autoPaused=true;}
    this.roomInfo(r);
  }
  leave(p) {
    const r=p.room;
    if(p.ws) this.disconnect(p.ws);
    if(p===r.host) {
      void this.invites?.close(r);
      this.cancel(r);this.rooms.delete(r.code);
      for(const m of r.members) if(m.ws) {
        send(m.ws,{type:'error',message:'房主已离开，房间已关闭'});send(m.ws,{type:'left'});this.clients.delete(m.ws);
      }
      r.members.clear();
    } else {
      r.members.delete(p);this.roomInfo(r);
    }
  }
}
