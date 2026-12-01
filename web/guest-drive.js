const frameMs=1000/30;
const historyMs=260;
const silenceMs=200;
const settleMs=85;
const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
const limit=(x,min,max)=>Math.max(min,Math.min(max,x));

function controls(command) {
  return {turn:Number(!!command.right)-Number(!!command.left),
    speed:Number(!!command.forward)-Number(!!command.back)};
}

// 仅绘制此浏览器驾驶的坦克。裁判照常发射炮弹、判断命中、阻挡和道具拾取。
export class GuestDrive {
  constructor(){this.clear();}
  clear() {
    this.self=null;
    this.history=[];
    this.correction=null;
    this.current={turn:0,speed:0};
    this.ack=-1;
  }
  command(id,seq,action,now) {
    if(this.self?.id!==id)return;
    const input={seq,at:now,...controls(action)};
    this.history.push(input);
    if(this.history.length>128)this.history.shift();
  }
  accept(state,id,rules,ack,inputTick,now) {
    const tank=state.tanks.find(t=>t.id===id && t.alive);
    if(!tank || state.phase!=='playing' || state.countdownTicks || !this.physics) {
      this.clear();
      return false;
    }
    const previous=this.state;
    const fresh=!this.self || this.self.id!==id || previous.round!==state.round ||
      previous.seed!==state.seed || previous.tick>state.tick || now-this.received>650;
    const before=fresh?null:this.pose(now);
    if(fresh)this.clear();
    this.self=tank;this.rules=rules;this.state=state;this.received=now;
    const applied=this.history.find(c=>c.seq===ack);
    if(applied)this.current=applied;
    this.ack=ack;
    // inputTick 标记此按键第一次参与权威物理的一拍。把裁判姿态放回本机的输入时间轴，
    // 再按顺序重放未被采样的转向和松键；晚到的快照也不会把同一次推进计算两遍。
    const active=this.current;
    this.baseAt=active.seq===ack && Number.isInteger(inputTick)
      ? limit(active.at+(state.tick-inputTick+1)*frameMs,now-historyMs,now)
      : Math.max(now-historyMs,Math.min(this.history.find(c=>c.seq>ack)?.at??now,now));
    this.history=this.history.filter(c=>c.seq>=ack);
    this.correction=null;
    if(before) {
      const target=this.pose(now),dx=before.x-target.x,dy=before.y-target.y,da=wrap(before.angle-target.angle);
      if(Math.hypot(dx,dy)<12 && Math.abs(da)<.65 && (Math.abs(dx)+Math.abs(dy)+Math.abs(da)>.001))
        this.correction={dx,dy,da,at:now};
    }
    return fresh;
  }
  pose(now) {
    const pose={...this.self};
    // 长时间没有新状态就停在最后一次有根据的位置。
    const end=Math.min(now,this.received+silenceMs);
    let at=this.baseAt,current=this.current;
    const advance=to=>{
      let duration=to-at;
      while(duration>.001 && (current.speed || current.turn)) {
        const ms=Math.min(frameMs,duration);
        this.physics.driveStep(pose,this.rules,this.state.maze,this.state.tanks,current.turn,current.speed,ms/frameMs);
        if(pose.boost>0)pose.boost=Math.max(0,pose.boost-ms/frameMs);
        duration-=ms;
      }
      if(duration>.001 && pose.boost>0)pose.boost=Math.max(0,pose.boost-duration/frameMs);
      at=to;
    };
    for(const cmd of this.history) {
      if(cmd.seq<=this.ack || cmd.at>end)continue;
      advance(Math.max(at,cmd.at));
      current=cmd;
    }
    advance(Math.max(at,end));
    if(this.correction) {
      const {dx,dy,da,at:start}=this.correction,k=limit(1-(now-start)/settleMs,0,1);
      const x=pose.x+dx*k,y=pose.y+dy*k;
      if(k && this.physics.canStand(this.state.maze,x,y,this.state.tanks,pose.id)) {pose.x=x;pose.y=y;}
      pose.angle=wrap(pose.angle+da*k);
    }
    return pose;
  }
  frame(frame,now) {
    if(!this.self || !frame)return frame;
    const pose=this.pose(now);
    // 只有驾驶姿态参与预测。增益和武器状态均取自同一份权威快照。
    const tank={...this.self,x:pose.x,y:pose.y,angle:pose.angle};
    if(tank.aimPath) tank.aimPath=this.physics.beamPath(this.state.maze,tank,tank.weapon,this.rules.maxBounces);
    return {...frame,tanks:frame.tanks.map(t=>t.id===tank.id?tank:t)};
  }
  animating(now) {
    if(!this.self)return false;
    const held=this.history.at(-1)??this.current;
    return Boolean((held.speed || held.turn) && now<this.received+silenceMs ||
      this.correction && now<this.correction.at+settleMs);
  }
}
