// 解码得到的快照与本地裁判使用相同的数据结构。没变化的地图和实体可直接复用。
export const entityLists=['tanks','bullets','items','flashes'];

function merge(before, patch) {
  const result={...before};
  for(const [field,value] of Object.entries(patch)) {
    if(field==='-') {
      for(const key of value)delete result[key];
    } else if(value && typeof value==='object' && !Array.isArray(value) &&
              before[field] && typeof before[field]==='object' && !Array.isArray(before[field])) {
      result[field]=merge(before[field],value);
    } else result[field]=value;
  }
  return result;
}
function mergeList(previous, changes) {
  const updates=new Map(changes.edit),removed=new Set(changes.remove);
  const result=[];
  for(const entity of previous) {
    if(removed.has(entity.id))continue;
    const patch=updates.get(entity.id);
    result.push(patch?merge(entity,patch):entity);
  }
  if(changes.add)result.push(...changes.add);
  if(!changes.order)return result;
  const byId=new Map(result.map(entity=>[entity.id,entity]));
  return changes.order.map(id=>byId.get(id));
}

export class StateReader {
  constructor({ack,sync}={}) {
    this.ack=ack;
    this.sync=sync;
    this.frame=0;
    this.state=null;
    this.awaitingKey=false;
  }
  read(packet) {
    if(packet.type!=='state' && packet.type!=='delta')return packet;
    if(!Number.isSafeInteger(packet.frame))return packet;
    if(packet.frame<=this.frame)return null;
    let next;
    if(packet.type==='state') {
      next=packet.state;
      this.awaitingKey=false;
    } else {
      if(!this.state || this.awaitingKey || packet.base!==this.frame) {
        if(!this.awaitingKey){this.awaitingKey=true;this.sync?.();}
        return null;
      }
      next=merge(this.state,packet.fields);
      for(const list of entityLists)if(packet[list])next[list]=mergeList(this.state[list],packet[list]);
    }
    this.frame=packet.frame;
    this.state=next;
    // 每两次更新确认一次，以免慢速代理把整段比赛积压在 TCP 转发进程中。
    if(packet.type==='state' || packet.frame%2===0)this.ack?.(packet.frame);
    return {type:'state',state:next,frame:packet.frame,inputSeq:packet.inputSeq,inputTick:packet.inputTick};
  }
}
