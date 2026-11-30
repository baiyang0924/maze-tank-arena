import {send} from './protocol.mjs';

const defaultProvider=async options=>{
  const {startPublicTunnel}=await import('../scripts/tunnel-provider.mjs');
  return startPublicTunnel(options);
};

export class InternetInvites {
  constructor(makeGateway,provider=defaultProvider) {
    this.makeGateway=makeGateway;
    this.provider=provider;
    this.shares=new Map();
  }
  status(room,ws) {
    const s=this.shares.get(room);
    return {...(s?.view??{status:'closed'}),canManage:Boolean(ws?.localOwner)};
  }
  publish(room) {
    send(room.host?.ws,{type:'internet',...this.status(room,room.host?.ws)});
  }
  async open(room) {
    const previous=this.shares.get(room);
    if(previous && previous.view.status!=='error') {this.publish(room);return;}
    const slot={abort:new AbortController(),view:{status:'starting',message:'正在为这个房间建立临时连接…'}};
    this.shares.set(room,slot);this.publish(room);
    const active=()=>this.shares.get(room)===slot && !slot.abort.signal.aborted;
    const fail=error=>{
      if(!active()) return;
      slot.view={status:'error',message:'异地邀请暂时无法连接。'+String(error?.message??error??'请稍后重试。').slice(0,280)};
      slot.abort.abort();this.publish(room);
      void this.dispose(slot);
    };
    try {
      slot.gateway=await this.makeGateway(room,()=>slot.origin);
      if(!active()) {await this.dispose(slot);return;}
      slot.tunnel=await this.provider({port:slot.gateway.port,signal:slot.abort.signal,
        onStatus:message=>{
          if(active() && slot.view.status==='starting') {slot.view.message=String(message);this.publish(room);}
        },onExit:fail});
      if(!active()) {await this.dispose(slot);return;}
      const url=new URL(slot.tunnel.url);
      if(url.protocol!=='https:') throw Error('服务没有提供 HTTPS 地址。');
      slot.origin=url.origin;
      url.searchParams.set('room',room.code);
      slot.view={status:'open',url:url.href,provider:slot.tunnel.provider,
        ...(slot.tunnel.visitorPassword?{visitorPassword:slot.tunnel.visitorPassword}:{})};
      this.publish(room);
    } catch(error) {fail(error);}
  }
  async dispose(slot) {
    // 先关该房间专用入口，即使外部提供方释放链接需要几秒，访客也无法继续接入。
    const {gateway,tunnel}=slot;
    slot.gateway=null;slot.tunnel=null;
    await Promise.allSettled([gateway?.close(),tunnel?.close()]);
  }
  async close(room) {
    const slot=this.shares.get(room);
    if(slot) {
      this.shares.delete(room);slot.abort.abort();
      this.publish(room);
      await this.dispose(slot);
    } else this.publish(room);
  }
  async closeAll() {
    await Promise.all([...this.shares.keys()].map(room=>this.close(room)));
  }
}
