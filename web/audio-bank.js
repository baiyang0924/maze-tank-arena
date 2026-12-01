// 本地合成的战斗音源。每个事件的机械声、喷气声和低频冲击分别做包络与滤波。
const floor=.0001;
const airBuffers=new WeakMap();
function air(ctx) {
  if(airBuffers.has(ctx))return airBuffers.get(ctx);
  const buffer=ctx.createBuffer(1,ctx.sampleRate*2,ctx.sampleRate);
  const samples=buffer.getChannelData(0);
  let seed=0x810dcf;
  for(let i=0;i<samples.length;i++) {
    seed=(Math.imul(seed,1664525)+1013904223)>>>0;
    samples[i]=seed/2147483648-1;
  }
  airBuffers.set(ctx,buffer);
  return buffer;
}
function sweep(param,from,to,start,end) {
  param.setValueAtTime(from,start);
  param.exponentialRampToValueAtTime(to,end);
}
function outlet(ctx,target,pan,level) {
  const gain=ctx.createGain(),stereo=ctx.createStereoPanner?.();
  gain.gain.value=level;
  if(stereo){stereo.pan.value=pan;gain.connect(stereo);stereo.connect(target);}
  else gain.connect(target);
  return {gain,stereo,disconnect(){gain.disconnect();stereo?.disconnect();}};
}

// 这些是听觉参数，单位分别为秒、Hz 与线性增益。
const cues={
  burst(v) {
    v.air(0,.07,'bandpass',2100,700,.48,.002);
    v.tone(0,.11,'triangle',175,55,.3);
  },
  pulse(v) {
    v.tone(0,.23,'sine',280,70,.32);
    v.air(.015,.24,'bandpass',2600,520,.25,.018);
  },
  shell(v) {
    v.air(0,.075,'bandpass',2100,530,.63,.002);
    v.tone(0,.18,'sine',145,41,.53);
    v.air(.016,.23,'lowpass',1150,135,.64,.01);
    v.tone(.054,.03,'triangle',690,240,.045);
  },
  spread(v) {
    for(const d of [0,.019,.042]) {
      v.air(d,.09,'bandpass',1900,570,.42);
      v.tone(d,.14,'sine',120+d*430,53,.26);
    }
    v.air(.038,.24,'lowpass',1150,150,.55);
  },
  bounce(v) {
    v.air(0,.027,'highpass',1600,3200,.13);
    v.tone(.002,.085,'triangle',1400,610,.125);
    v.tone(.007,.052,'sine',2180,1080,.052);
  },
  missile(v) {
    v.air(0,.07,'highpass',1150,4300,.56,.002);
    v.tone(.003,.22,'sine',128,45,.52);
    v.air(.014,.49,'bandpass',420,1770,1.28,.057,.8);
    v.air(.022,.53,'lowpass',1850,350,.99,.035);
    v.tone(.043,.30,'triangle',176,337,.065,.047);
  },
  missileBurst(v) {
    v.air(0,.075,'highpass',980,4600,.70,.002);
    v.tone(.003,.45,'sine',135,31,.76,.006);
    v.air(.006,.49,'lowpass',2700,135,1.52,.014);
    v.air(.07,.62,'bandpass',590,148,.90,.065,.65);
    for(const [delay,freq] of [[.11,1940],[.177,2680],[.247,1510]])
      v.air(delay,.038,'bandpass',freq,660,.17);
  },
  kill(v) {
    v.air(0,.13,'bandpass',1700,390,.93);
    v.tone(0,.39,'sine',106,28,.68);
    v.air(.023,.48,'lowpass',1420,115,1.12,.026);
    v.tone(.092,.15,'triangle',310,114,.09);
  },
  rail(v) {
    v.tone(0,.51,'sine',160,870,.16,.18);
    v.tone(.05,.48,'triangle',320,1290,.09,.16);
    v.air(.12,.37,'bandpass',1100,2700,.17,.13);
  },
  discharge(v) {
    v.air(0,.11,'bandpass',3700,920,.71);
    v.tone(0,.20,'sawtooth',1220,97,.18);
    v.tone(.018,.23,'sine',205,37,.39);
  },
  phase(v) {
    v.tone(0,.66,'triangle',105,425,.13,.22);
    v.tone(.035,.63,'sine',166,715,.18,.20);
    v.air(.12,.55,'bandpass',530,1220,.3,.20);
  },
  phasePulse(v) {
    v.tone(0,.34,'sine',1040,41,.36);
    v.air(.006,.28,'bandpass',2850,230,.73);
    v.tone(.038,.34,'triangle',380,57,.12);
  },
  mine(v) {
    v.air(0,.063,'bandpass',1470,650,.34);
    v.tone(0,.075,'triangle',430,116,.22);
    v.tone(.067,.062,'sine',870,766,.13);
  },
  detonate(v) {
    v.air(0,.15,'lowpass',4250,370,1.28);
    v.tone(.002,.42,'sine',95,27,.71);
    v.air(.036,.47,'bandpass',550,120,.92,.037);
  },
  pickup(v) {
    v.tone(0,.105,'sine',490,660,.22);
    v.tone(.07,.155,'sine',825,986,.235);
  },
  shield(v) {
    v.tone(0,.28,'triangle',748,256,.19);
    v.tone(.016,.33,'sine',1080,424,.12);
    v.air(.015,.16,'bandpass',2840,660,.29);
  },
  count(v) {v.tone(0,.10,'sine',435,426,.23);},
  go(v) {v.tone(0,.20,'sine',650,835,.27);v.tone(.012,.16,'sine',978,1250,.09);}
};
export const hasCue=key=>Object.hasOwn(cues,key);
export function playCue(ctx,target,key,pan,level,onEnd) {
  if(!hasCue(key))return null;
  const out=outlet(ctx,target,pan,level),notes=new Set(),start=ctx.currentTime;
  let closed=false,index=0;
  function close(){
    if(closed)return;
    closed=true;out.disconnect();
    for(const source of notes)source.stop();
    onEnd();
  }
  function layer(source,filter,delay,duration,volume,attack) {
    const gain=ctx.createGain(),t=start+delay;
    sweep(gain.gain,floor,volume,t,t+attack);
    gain.gain.exponentialRampToValueAtTime(floor,t+duration);
    if(filter){source.connect(filter);filter.connect(gain);}
    else source.connect(gain);
    gain.connect(out.gain);notes.add(source);
    source.onended=()=>{
      notes.delete(source);source.disconnect();filter?.disconnect();gain.disconnect();
      if(!notes.size)close();
    };
    if(filter)source.start(t,(ctx.currentTime*.741 + (++index)*.381)%2);
    else source.start(t);
    source.stop(t+duration+.006);
  }
  cues[key]({
    tone(delay,duration,type,from,to,volume,attack=.004) {
      const source=ctx.createOscillator();source.type=type;
      sweep(source.frequency,from,to,start+delay,start+delay+duration);
      layer(source,null,delay,duration,volume,attack);
    },
    air(delay,duration,type,from,to,volume,attack=.004,q=.7) {
      const source=ctx.createBufferSource(),filter=ctx.createBiquadFilter();
      source.buffer=air(ctx);source.loop=true;filter.type=type;filter.Q.value=q;
      sweep(filter.frequency,from,to,start+delay,start+delay+duration);
      layer(source,filter,delay,duration,volume,attack);
    },
  });
  return {stop:close};
}

export function rocketMotor(ctx,target,id,pan) {
  const out=outlet(ctx,target,pan,floor),nodes=[];
  // 两股去相关噪声提供低沉的推进气流和较亮的喷流。慢速起伏抑制循环感。
  function jet(type,freq,q,level,offset) {
    const source=ctx.createBufferSource(),filter=ctx.createBiquadFilter(),gain=ctx.createGain();
    source.buffer=air(ctx);source.loop=true;
    source.playbackRate.value=.91+((id+offset)%7)*.031;
    filter.type=type;filter.frequency.value=freq;filter.Q.value=q;gain.gain.value=level;
    source.connect(filter);filter.connect(gain);gain.connect(out.gain);
    source.start(ctx.currentTime,(id*.163+offset)%2);
    nodes.push(source,filter,gain);
    return gain;
  }
  const jetGain=jet('bandpass',1110,.86,.66,.87);
  jet('lowpass',820,.53,.93,.19);
  const flutter=ctx.createOscillator(),depth=ctx.createGain(),whine=ctx.createOscillator(),whineGain=ctx.createGain();
  flutter.frequency.value=16+(id%5);depth.gain.value=.16;
  flutter.connect(depth);depth.connect(jetGain.gain);flutter.start();
  whine.type='triangle';whine.frequency.value=143+(id%7)*6;whineGain.gain.value=.045;
  whine.connect(whineGain);whineGain.connect(out.gain);whine.start();
  nodes.push(flutter,depth,whine,whineGain);
  let stopped=false;
  return {
    move(pan,level) {
      const t=ctx.currentTime;
      out.stereo?.pan.setTargetAtTime(pan,t,.055);
      out.gain.gain.setTargetAtTime(level,t,.042);
    },
    stop(){
      if(stopped)return;
      stopped=true;
      out.disconnect();
      for(const node of nodes){node.stop?.();node.disconnect();}
    }
  };
}
