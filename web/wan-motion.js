const tickMs=1000/30;
const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
const wrap=a=>Math.atan2(Math.sin(a),Math.cos(a));
const byId=list=>new Map(list.map(v=>[v.id,v]));

function interpolateTank(latest,a,b,f) {
  if(!latest.alive || !a?.alive || !b?.alive || latest.aimPath)return latest;
  return {...latest,x:a.x+(b.x-a.x)*f,y:a.y+(b.y-a.y)*f,angle:a.angle+wrap(b.angle-a.angle)*f};
}

function interpolateBullet(latest,a,b,f) {
  if(latest.kind==='rail' || latest.kind==='phase' || latest.kind==='mine')return latest;
  // 新出现的炮弹从最早的实际位置入场。发生反弹的区间内维持已知姿态，
  // 直到下一段开始；跨越墙角的直线捷径会把炮弹画进墙里。
  const from=a??b??latest,to=b??from;
  const mix=from.bounces===to.bounces?f:0;
  return {...latest,x:from.x+(to.x-from.x)*mix,y:from.y+(to.y-from.y)*mix,vx:from.vx,vy:from.vy};
}

// 接收时间带有公网抖动，服务器帧号才是姿态的采样时刻。每帧按连续的播放时钟取样。
export class WanMotion {
  constructor(){this.clear();}
  clear() {
    this.frames=[];this.jitter=0;this.blend=false;
  }
  accept(state,now,active) {
    const last=this.frames.at(-1)?.state;
    if(!active || !last || state.seed!==last.seed || state.round!==last.round ||
      !state.tanks.length || state.phase!=='playing' || state.countdownTicks ||
      state.phase!==last.phase || last.countdownTicks || state.tick<last.tick ||
      state.tick-last.tick>16 || now-this.received>550) {
      this.clear();this.cursor=state.tick;this.clock=now;
    }else if(state.tick===last.tick) {
      this.frames.pop();
    }else {
      this.advance(now);
      const variation=Math.abs((now-this.received)/tickMs-(state.tick-last.tick));
      this.jitter=.78*this.jitter+.22*Math.min(variation,6);
    }
    this.frames.push({state,tanks:byId(state.tanks),bullets:byId(state.bullets)});
    if(this.frames.length>12)this.frames.shift();
    this.received=now;this.blend=this.cursor<state.tick;
  }
  advance(now) {
    const latest=this.frames.at(-1);
    if(!latest)return;
    const depth=latest.state.tick-this.cursor;
    const target=clamp(2+this.jitter,2,4.5);
    const rate=clamp(1+(depth-target)*.14,.70,1.38);
    this.cursor=Math.min(latest.state.tick,this.cursor+Math.max(0,now-this.clock)/tickMs*rate);
    this.clock=now;
  }
  sample(now) {
    const latest=this.frames.at(-1);
    if(!latest)return null;
    this.advance(now);
    this.blend=this.cursor<latest.state.tick;
    if(!this.blend)return latest.state;
    while(this.frames.length>2 && this.frames[1].state.tick<=this.cursor)this.frames.shift();
    const [a,b]=this.frames;
    if(!b)return latest.state;
    const f=clamp((this.cursor-a.state.tick)/(b.state.tick-a.state.tick),0,1);
    return {...latest.state,
      tanks:latest.state.tanks.map(t=>interpolateTank(t,a.tanks.get(t.id),b.tanks.get(t.id),f)),
      bullets:latest.state.bullets.map(p=>{
        const from=a.bullets.get(p.id),to=b.bullets.get(p.id);
        // 生命周期取最新裁定。仍在追赶出生帧时，先显示第一次收到的位置。
        if(!from && !to)return this.frames.find(entry=>entry.bullets.has(p.id)).bullets.get(p.id);
        return interpolateBullet(p,from,to,f);
      })};
  }
}
