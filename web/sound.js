import {hasCue,playCue,rocketMotor} from './audio-bank.js';

const clamp=(v,min,max)=>Math.max(min,Math.min(max,v));
function position(state,point,listener) {
  if(!point || !Number.isFinite(point.x))return {pan:0,level:1};
  if(listener) {
    const dx=point.x-listener.x,dy=point.y-listener.y;
    const right=-Math.sin(listener.angle)*dx+Math.cos(listener.angle)*dy;
    return {pan:clamp(right/165,-.86,.86),level:.54+.46/(1+Math.hypot(dx,dy)/145)};
  }
  return {pan:clamp((point.x/(state.maze?.width||640)-.5)*1.65,-.83,.83),level:1};
}
export class BattleSound {
  constructor() {
    try {this.muted=localStorage.getItem('ricochet.sound.muted')==='1';} catch {this.muted=false;}
    this.voices=new Set();this.motors=new Map();
  }
  unlock() {
    if(this.muted || document.hidden)return;
    try {
      if(!this.ctx) {
        const Context=window.AudioContext || window.webkitAudioContext;
        if(!Context)return;
        this.ctx=new Context();
        this.mix=this.ctx.createDynamicsCompressor();
        this.mix.threshold.value=-15;this.mix.knee.value=14;this.mix.ratio.value=5;
        this.mix.attack.value=.003;this.mix.release.value=.16;
        this.master=this.ctx.createGain();this.master.gain.value=.62;
        this.mix.connect(this.master);this.master.connect(this.ctx.destination);
      }
      if(this.ctx.state==='suspended')void this.ctx.resume().catch(()=>{});
    } catch {}
  }
  toggle() {
    this.muted=!this.muted;
    try {localStorage.setItem('ricochet.sound.muted',this.muted?'1':'0');} catch {}
    if(this.muted)this.silence();
    else {this.unlock();this.play('pickup');}
  }
  stopMotors() {
    clearTimeout(this.motorTimeout);
    for(const motor of this.motors.values())motor.stop();
    this.motors.clear();
  }
  silence() {
    this.stopMotors();
    for(const voice of this.voices)voice.stop();
    this.voices.clear();
  }
  play(cue,pan=0,level=1) {
    if(!hasCue(cue) || this.muted || document.hidden || this.ctx?.state!=='running')return;
    if(this.voices.size>=24)this.voices.values().next().value.stop();
    const voice=playCue(this.ctx,this.mix,cue,pan,level,()=>this.voices.delete(voice));
    this.voices.add(voice);
  }
  fly(state,listener) {
    const rockets=state.phase==='playing' && !state.countdownTicks
      ? (state.bullets||[]).filter(b=>b.kind==='missile') : [];
    const present=new Set(rockets.map(b=>b.id));
    for(const [id,motor] of this.motors)if(!present.has(id)){motor.stop();this.motors.delete(id);}
    for(const b of rockets) {
      const {pan,level}=position(state,b,listener);
      let motor=this.motors.get(b.id);
      if(!motor){
        motor=rocketMotor(this.ctx,this.mix,b.id,pan);
        this.motors.set(b.id,motor);
      }
      motor.move(pan,level*.47/Math.sqrt(rockets.length));
    }
    clearTimeout(this.motorTimeout);
    // 没收到断线事件时，也让停在一帧的喷流退出。下一份快照会按在途弹体重建。
    if(rockets.length)this.motorTimeout=setTimeout(()=>this.stopMotors(),750);
  }
  update(prev,next,playing,camera) {
    if(!next || !playing || this.muted || document.hidden || this.ctx?.state!=='running'){
      this.silence();return;
    }
    const changed=!prev || prev.seed!==next.seed || next.tick<prev.tick || prev.round!==next.round;
    if(changed){this.silence();this.eventFrame=null;}
    const tanks=next.tanks||[];
    const listener=camera?.mode==='chase'?tanks.find(t=>t.id===camera.focusId):null;
    this.fly(next,listener);
    if(!prev || prev.seed!==next.seed || next.tick<prev.tick)return;
    const count=Math.ceil((next.countdownTicks||0)/30),last=Math.ceil((prev.countdownTicks||0)/30);
    if((next.round!==prev.round || count!==last) && (count || last))this.play(count?'count':'go');
    if(changed || next.tick<=prev.tick || count || this.eventFrame===next.tick)return;
    this.eventFrame=next.tick;
    // 避免同一侧的密集普通射击掩盖武器反馈；每枚追踪火箭都保留独立声源。
    const batch=new Set();
    for(const e of next.events||[]) {
      const cue=e.type==='shot'?e.kind||'shell':e.type==='discharge' && e.kind==='phase'?'phasePulse':e.type;
      if(!hasCue(cue))continue;
      const point=Number.isFinite(e.x)?e:tanks.find(t=>t.id===(e.victim??e.id));
      const {pan,level}=position(next,point,listener);
      const key=cue+'/'+Math.round(pan*2);
      if(cue!=='missile' && cue!=='missileBurst' && batch.has(key))continue;
      batch.add(key);this.play(cue,pan,level);
    }
  }
}
