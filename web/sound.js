// 战斗音由浏览器本地合成。每个房间只播放刚收到的新事件，低音量混音避免密集交火过响。
const cues = {
  shell:['triangle',195,53,.11,.31], spread:['sawtooth',155,47,.14,.17],
  missile:['sawtooth',96,290,.22,.12], rail:['sine',205,810,.46,.14], mine:['triangle',420,145,.10,.18],
  phase:['triangle',105,490,.62,.19], phasePulse:['sine',680,46,.31,.28],
  discharge:['sawtooth',920,120,.17,.16], detonate:['sawtooth',115,30,.26,.21],
  bounce:['sine',790,460,.055,.10], pickup:['sine',510,980,.15,.23],
  shield:['triangle',880,220,.19,.21], kill:['sawtooth',128,32,.27,.22],
  count:['sine',430,430,.09,.15], go:['sine',690,850,.19,.20],
};

export class BattleSound {
  constructor() {
    try {this.muted=localStorage.getItem('ricochet.sound.muted')==='1';} catch {this.muted=false;}
    this.voices=new Set();
  }
  unlock() {
    if(this.muted || document.hidden) return;
    try {
      if(!this.ctx) {
        const Context=window.AudioContext || window.webkitAudioContext;
        if(!Context) return;
        this.ctx=new Context();
        this.master=this.ctx.createGain();
        this.master.gain.value=.32;
        this.master.connect(this.ctx.destination);
      }
      if(this.ctx.state==='suspended') void this.ctx.resume().catch(()=>{});
    } catch {}
  }
  toggle() {
    this.muted=!this.muted;
    try {localStorage.setItem('ricochet.sound.muted',this.muted?'1':'0');} catch {}
    if(this.muted) this.silence();
    else {this.unlock();this.play('pickup');}
  }
  silence() {
    for(const tone of this.voices) {try {tone.stop();} catch {}}
    this.voices.clear();
  }
  play(key) {
    const cue=cues[key],ctx=this.ctx;
    if(!cue || !ctx || this.muted || document.hidden || ctx.state!=='running' || this.voices.size>=12) return;
    const [shape,high,low,seconds,level]=cue, start=ctx.currentTime;
    // 短攻音与指数衰减使开火边缘清晰，也防止切换音效时出现爆音。
    const tone=ctx.createOscillator(),gain=ctx.createGain();
    tone.type=shape; tone.frequency.setValueAtTime(high,start);
    tone.frequency.exponentialRampToValueAtTime(low,start+seconds);
    gain.gain.setValueAtTime(.0001,start); gain.gain.exponentialRampToValueAtTime(level,start+.008);
    gain.gain.exponentialRampToValueAtTime(.0001,start+seconds);
    tone.connect(gain);gain.connect(this.master);
    this.voices.add(tone);
    tone.onended=()=>{this.voices.delete(tone);tone.disconnect();gain.disconnect();};
    tone.start(start);tone.stop(start+seconds+.01);
  }
  update(prev,next,playing) {
    if(!playing || !prev || prev.seed!==next.seed) return;
    const count=Math.ceil((next.countdownTicks||0)/30), last=Math.ceil((prev.countdownTicks||0)/30);
    if(next.round!==prev.round || count!==last) {if(count || last)this.play(count?'count':'go');}
    if(next.round!==prev.round || next.tick<=prev.tick || count) return;
    const batch=new Set();
    for(const e of next.events||[]) {
      const cue=e.type==='shot'?(e.kind||'shell'):e.type==='discharge' && e.kind==='phase'?'phasePulse':e.type;
      if(cues[cue]) batch.add(cue);
    }
    for(const cue of batch)this.play(cue);
  }
}
