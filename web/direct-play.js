// 邀请链接仍负责进房和保底。两端的游戏数据复用现有房间与裁判，按同一序号先到先用。
const rtcConfig={iceServers:[{urls:'stun:stun.cloudflare.com:3478'}]};
const median=values=>[...values].sort((a,b)=>a-b)[Math.floor(values.length/2)];
function raw(ws,value) {
  if(ws?.readyState===1)ws.send(JSON.stringify(value));
}
function remember(list,value) {
  list.push(Math.round(value));if(list.length>3)list.shift();
}
export class DirectPlay {
  constructor(socket,deliver,status) {
    this.ws=socket;this.deliver=deliver;this.status=status;
    this.peers=new Map();this.relay=[];this.pings=new Map();this.serial=0;
  }
  guest() {
    if(this.timer)return;
    this.nextAttempt=0;
    this.measure();this.timer=setInterval(()=>this.measure(),3000);
    for(const ms of [280,630])setTimeout(()=>{if(this.timer)this.measure();},ms);
  }
  measure() {
    const n=++this.serial,now=performance.now();
    if(!this.guestPeer && now>=this.nextAttempt && typeof RTCPeerConnection!=='undefined') {
      raw(this.ws,{type:'direct:request'});
      this.nextAttempt=now+30000;
    }
    this.pings.set(n,now);
    for(const [old,at] of this.pings)if(now-at>12000)this.pings.delete(old);
    raw(this.ws,{type:'direct:ping',n});
    const peer=this.guestPeer;
    if(peer?.channel?.readyState==='open')rawChannel(peer,{type:'ping',n});
    if(peer?.using && now-peer.lastPong>7500)this.drop(peer,true);
  }
  refresh() {
    if(!this.timer || !this.relay.length)return;
    const p=this.guestPeer,relay=median(this.relay);
    if(p && !p.using && !p.requested && p.times.length>=2 && this.relay.length>=2 &&
      median(p.times)+6<relay) {
      p.requested=true;raw(this.ws,{type:'direct:use',id:p.id});
    }
    const quick=p?.using && p.times.length && median(p.times)<relay;
    this.status(quick?'直连':'中继',quick?median(p.times):relay);
  }
  up(packet) {
    if(this.guestPeer?.using && ['action','stateAck'].includes(packet.type))
      rawChannel(this.guestPeer,{type:'input',packet});
  }
  // 返回 true 表示此消息属于线路管理，普通消息继续交给原有 WebSocket 处理程序。
  consume(m) {
    if(typeof m?.type!=='string' || !m.type.startsWith('direct:'))return false;
    if(m.type==='direct:pong') {
      const at=this.pings.get(m.n);
      if(at!=null){remember(this.relay,performance.now()-at);this.refresh();}
      return true;
    }
    if(m.type==='direct:peer') {
      if(this.peers.has(m.id))return true;
      if(typeof RTCPeerConnection==='undefined'){raw(this.ws,{type:'direct:end',id:m.id});return true;}
      try{this.makePeer(m);}catch{raw(this.ws,{type:'direct:end',id:m.id});}
      return true;
    }
    const p=this.peers.get(m.id);
    // 本地通道失效时，中继上的封装帧继续使用同一接收序号，直到有序的 end 屏障抵达。
    if(!p)return true;
    if(m.type==='direct:end')this.drop(p,false);
    else if(m.type==='direct:signal') {
      p.signals=p.signals.then(()=>this.signal(p,m.signal)).catch(()=>this.drop(p,true));
    } else if(m.type==='direct:begin' && !p.host) {
      p.using=true;this.drain(p);this.refresh();
    } else if(m.type==='direct:frame') {
      if(p.host){
        if(p.channel?.readyState==='open' && p.channel.bufferedAmount<64000)rawChannel(p,m);
        else this.drop(p,true);
      } else {
        if(m.n-(p.mirrorAck??0)>=8){p.mirrorAck=m.n;raw(this.ws,{type:'direct:received',id:p.id,n:m.n});}
        this.frame(p,m);
      }
    }
    return true;
  }
  makePeer({id,host}) {
    const pc=new RTCPeerConnection(rtcConfig);
    const p={id,host,pc,early:[],times:[],pending:new Map(),next:1,signals:Promise.resolve(),lastPong:performance.now()};
    this.peers.set(id,p);if(!host)this.guestPeer=p;
    const wire=signal=>raw(this.ws,{type:'direct:signal',id,signal});
    pc.onicecandidate=event=>{if(event.candidate)wire({ice:event.candidate.toJSON()});};
    pc.onconnectionstatechange=()=>{if(pc.connectionState==='failed')this.drop(p,true);};
    // 不能直连时保持中继，避免无休止的 ICE 探测。
    p.deadline=setTimeout(()=>{if(p.channel?.readyState!=='open')this.drop(p,true);},15000);
    if(host) {
      this.channel(p,pc.createDataChannel('arena'));
      p.signals=pc.createOffer().then(offer=>pc.setLocalDescription(offer)).then(()=>{
        wire({sdp:pc.localDescription.toJSON()});
      }).catch(()=>this.drop(p,true));
    } else pc.ondatachannel=e=>this.channel(p,e.channel);
  }
  async signal(p,signal) {
    if(!this.peers.has(p.id) || p.closing)return;
    if(signal.sdp) {
      if(signal.sdp.type!==(p.host?'answer':'offer') || p.pc.remoteDescription)return;
      await p.pc.setRemoteDescription(signal.sdp);
      for(const c of p.early)await p.pc.addIceCandidate(c);
      p.early=[];
      if(!p.host){
        await p.pc.setLocalDescription(await p.pc.createAnswer());
        raw(this.ws,{type:'direct:signal',id:p.id,signal:{sdp:p.pc.localDescription.toJSON()}});
      }
    } else if(signal.ice) {
      if(p.pc.remoteDescription)await p.pc.addIceCandidate(signal.ice);
      else p.early.push(signal.ice);
    }
  }
  channel(p,dc) {
    if(p.channel || dc.label!=='arena'){dc.close();return;}
    p.channel=dc;
    dc.onopen=()=>{
      clearTimeout(p.deadline);p.lastPong=performance.now();
      if(!p.host)for(const ms of [0,170,420])setTimeout(()=>{if(this.guestPeer===p && !p.closing)this.measure();},ms);
    };
    dc.onclose=()=>this.drop(p,true);
    dc.onmessage=e=>{
      if(typeof e.data!=='string' || e.data.length>(p.host?2048:1024*1024))return;
      let d;try{d=JSON.parse(e.data);}catch{return;}
      if(p.host) {
        if(d.type==='ping' && Number.isSafeInteger(d.n))rawChannel(p,{type:'pong',n:d.n});
        else if(d.type==='input' && ['action','stateAck'].includes(d.packet?.type))
          raw(this.ws,{type:'direct:up',id:p.id,packet:d.packet});
      } else if(d.type==='pong') {
        const at=this.pings.get(d.n);p.lastPong=performance.now();
        if(at!=null){remember(p.times,p.lastPong-at);this.refresh();}
      } else if(d.type==='direct:frame' && d.id===p.id)this.frame(p,d);
    };
  }
  frame(p,m) {
    if(!Number.isSafeInteger(m.n) || m.n<p.next || !m.packet)return;
    // 只缓存最近的局部乱序。中继保留每包，若两路差距很大，补齐后仍可顺序恢复。
    if(m.n-p.next>256)return;
    p.pending.set(m.n,m.packet);this.drain(p);
    if(p.using && p.pending.size && !p.gapTimer)
      p.gapTimer=setTimeout(()=>{p.gapTimer=0;if(p.pending.size)this.drop(p,true);},350);
  }
  drain(p) {
    while(p.using && p.pending.has(p.next)){
      const packet=p.pending.get(p.next);p.pending.delete(p.next++);
      this.deliver(packet);
    }
    if(!p.pending.size && p.gapTimer){clearTimeout(p.gapTimer);p.gapTimer=0;}
  }
  drop(p,tell) {
    if(!this.peers.has(p.id))return;
    if(tell && p.closing)return;
    if(!p.closing) {
      p.closing=true;clearTimeout(p.deadline);clearTimeout(p.gapTimer);
      if(p.channel){p.channel.onclose=null;p.channel.close();}
      p.pc.onconnectionstatechange=null;p.pc.close();
    }
    if(tell) {
      raw(this.ws,{type:'direct:end',id:p.id});
      // 等待 WSS end 后再释放序号窗口，以接住断开瞬间尚在途的权威帧。
      return;
    }
    this.peers.delete(p.id);
    if(this.guestPeer===p){this.guestPeer=null;this.refresh();}
  }
  reset(signal=false) {
    clearInterval(this.timer);this.timer=null;
    for(const p of this.peers.values()){
      if(signal)raw(this.ws,{type:'direct:end',id:p.id});
      this.drop(p,false);
    }
    this.relay=[];this.pings.clear();
  }
}
function rawChannel(p,data) {
  const channel=p.channel;
  if(channel?.readyState!=='open' || channel.bufferedAmount>128000)return;
  try{channel.send(JSON.stringify(data));}catch{/* 中继继续承载这一帧。 */}
}
