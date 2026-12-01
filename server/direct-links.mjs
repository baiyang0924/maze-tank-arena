import {randomUUID} from 'node:crypto';

function direct(ws,message) {
  if(ws?.readyState===1)ws.send(JSON.stringify(message));
}

// 直连仅服务于已经通过该房间邀请加入的双方。房主页面只转发浏览器数据，所有动作仍交由原席位裁判。
export class DirectLinks {
  constructor(rooms) {
    this.rooms=rooms;
    this.links=new Map();
    this.guests=new Map();
  }
  close(link) {
    if(!link || !this.links.delete(link.id))return;
    this.guests.delete(link.guest);
    delete link.guest.fastSend;
    for(const ws of [link.guest,link.host])direct(ws,{type:'direct:end',id:link.id});
    if(link.skipped)queueMicrotask(()=>{
      const ws=link.guest,p=this.rooms.clients.get(ws);
      if(ws.readyState!==1 || !p || p.room!==link.room || ws.fastSend)return;
      // 备份线路曾跳过位置包。切回来时重发当前房间、计分和关键帧，避免旧增量基线残留。
      direct(ws,{type:'room',room:this.rooms.view(p.room,p)});
      if(p.room.game)p.stream?.sync(true);
      if(p.room.phase==='finished' && p.room.records.has(p.room.rec?.id))direct(ws,{type:'saved',id:p.room.rec.id});
    });
  }
  disconnect(ws) {
    for(const link of this.links.values())if(link.guest===ws || link.host===ws)this.close(link);
  }
  forwarded(host,m) {
    const link=this.links.get(m.id);
    if(!link || link.host!==host || !link.guest.fastSend)return false;
    // 同一房主可以为多名访客转发确认。每人单独限流，满房时不挤占房主按键的配额。
    const now=performance.now();
    link.quota=Math.min(100,link.quota+(now-link.last)*.10)-1;link.last=now;
    if(link.quota<0){this.close(link);return true;}
    if(!m.packet || !['action','stateAck'].includes(m.packet.type))return true;
    if(this.rooms.clients.get(link.guest)?.room!==link.room)return true;
    try{this.rooms.receive(link.guest,m.packet);}catch{this.close(link);}
    return true;
  }
  receive(ws,m) {
    const member=this.rooms.clients.get(ws),room=member?.room;
    if(!room)return;
    if(m.type==='direct:ping') {
      if(ws.sharedRoom===room && Number.isSafeInteger(m.n))direct(ws,{type:'direct:pong',n:m.n});
      return;
    }
    if(m.type==='direct:request') {
      if(ws.sharedRoom!==room || !['player','spectator'].includes(member.role) || this.guests.has(ws))return;
      if(Date.now()-(ws.lastDirectRequest??0)<12000)return;
      ws.lastDirectRequest=Date.now();
      const host=room.host.ws;
      if(!host?.localOwner || this.links.size>=256)return;
      const link={id:randomUUID(),guest:ws,host,room,signals:0,next:0,lastMirror:0,received:0,quota:100,last:performance.now()};
      this.links.set(link.id,link);this.guests.set(ws,link);
      direct(ws,{type:'direct:peer',id:link.id,host:false});
      direct(host,{type:'direct:peer',id:link.id,host:true});
      return;
    }
    const link=this.links.get(m.id);
    if(!link || link.room!==room || (ws!==link.host && ws!==link.guest))return;
    if(m.type==='direct:end')return this.close(link);
    if(m.type==='direct:received' && ws===link.guest) {
      if(Number.isSafeInteger(m.n) && m.n<=link.lastMirror && m.n>link.received)link.received=m.n;
    } else if(m.type==='direct:signal') {
      if(++link.signals>128 || !m.signal || typeof m.signal!=='object')return;
      const other=ws===link.host?link.guest:link.host;
      direct(other,{type:m.type,id:link.id,signal:m.signal});
    } else if(m.type==='direct:use' && ws===link.guest && !ws.fastSend) {
      // 中继通道先发出屏障，以便较快的浏览器线路不会越过仍在途的大厅或首帧消息。
      direct(ws,{type:'direct:begin',id:link.id});
      ws.fastSend=raw=>{
        const text='{"type":"direct:frame","id":"'+link.id+'","n":'+(++link.next)+',"packet":'+raw+'}';
        const fastWritable=link.host.readyState===1 && link.host.bufferedAmount<64000;
        if(fastWritable)link.host.send(text);
        const isState=raw.startsWith('{"type":"delta"') || raw.startsWith('{"type":"state"');
        const relayBusy=ws.bufferedAmount>16*1024 || link.lastMirror-link.received>48;
        if(isState && relayBusy && fastWritable){link.skipped=true;return;}
        if(ws.bufferedAmount>=2_000_000){this.close(link);return;}
        link.lastMirror=link.next;
        ws.send(text);
      };

    }
  }
}
