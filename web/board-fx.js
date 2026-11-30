import {supplies} from './supplies.js';
const TAU=Math.PI*2;
const circles=(c,x,y,r)=>{c.beginPath();c.arc(x,y,Math.max(.01,r),0,TAU);};
function disc(c,x,y,r,fill){c.fillStyle=fill;circles(c,x,y,r);c.fill();}
function ring(c,x,y,r,color,width){c.strokeStyle=color;c.lineWidth=width;circles(c,x,y,r);c.stroke();}
function halo(c,x,y,r,color) {
  const g=c.createRadialGradient(x,y,0,x,y,r);
  g.addColorStop(0,color);g.addColorStop(1,'rgba(0,0,0,0)');
  c.fillStyle=g;c.fillRect(x-r,y-r,2*r,2*r);
}
function stroke(c,x1,y1,x2,y2,color,width){
  c.beginPath();c.moveTo(x1,y1);c.lineTo(x2,y2);c.strokeStyle=color;c.lineWidth=width;c.stroke();
}
function polygon(c,points,fill,outline,width=.65){
  c.beginPath();points.forEach(([x,y],i)=>i?c.lineTo(x,y):c.moveTo(x,y));c.closePath();c.fillStyle=fill;c.fill();
  if(outline){c.strokeStyle=outline;c.lineWidth=width;c.stroke();}
}
const beamColors={rail:{beam:'#79c6ff',core:'#defaff'},phase:{beam:'#e991fa',core:'#ffddff'}};
function pathOf(beam){
  return beam.path || [{x:beam.x,y:beam.y},{x:beam.endX,y:beam.endY}];
}
function layoutPath(points){
  const pen=new Path2D();
  pen.moveTo(points[0].x,points[0].y);
  for(const p of points.slice(1))pen.lineTo(p.x,p.y);
  return pen;
}
function traced(c,path,color,width){
  c.strokeStyle=color;c.lineWidth=width;c.stroke(path);
}
function beamLine(c,kind,points,mode,strength,tick) {
  if(!points || points.length<2 || !points.every(p=>Number.isFinite(p.x)&&Number.isFinite(p.y)))return;
  const {beam,core}=beamColors[kind], pen=layoutPath(points);
  c.save();c.lineCap='round';c.lineJoin='round';
  c.globalAlpha=strength;
  if(mode==='fire') {
    traced(c,pen,beam+'25',8);traced(c,pen,beam+'8f',3.7);traced(c,pen,core,1.5);
  } else if(mode==='warning') {
    traced(c,pen,beam+'45',3);
    c.setLineDash(kind==='phase'?[9,2,1.3,2]:[5,3]);c.lineDashOffset=-tick%18;
    traced(c,pen,core,1.22);
  } else {
    c.setLineDash(kind==='phase'?[6,2,1,3]:[1.7,3]);c.lineDashOffset=0;
    traced(c,pen,beam,1.03);
  }
  c.setLineDash([]);
  for(const p of points.slice(1,-1)){
    if(mode==='fire')halo(c,p.x,p.y,7,beam+'9a');
    ring(c,p.x,p.y,mode==='fire'?2.3:1.6,core,mode==='aim'?.56:.85);
  }
  c.restore();
}
export function guidance(c,state,roles) {
  for(const t of state.tanks||[])if(t.alive && t.aimPath && beamColors[t.weapon]) {
    const own=roles.get(t.id)?.kind==='self';
    beamLine(c,t.weapon,t.aimPath,'aim',own?.85:.56,state.tick);
  }
  for(const b of state.bullets||[])if(beamColors[b.kind]) {
    beamLine(c,b.kind,pathOf(b),'warning',.79+(Math.sin(state.tick*.65)*.15),state.tick);
  }
}
function sparkBurst(c,f,life,size,count,color) {
  // 以事件编号固定粒子扇区。回看、暂停、逐帧和不同刷新率均得到同一姿态。
  let bits=((Number(f.id)||1)*2654435761)>>>0;
  const rand=()=>{bits=(Math.imul(bits,1664525)+1013904223)>>>0;return bits/4294967296;};
  c.lineCap='round';
  for(let i=0;i<count;i++) {
    const a=(i+rand()*.8)*TAU/count,reach=size*(.47+rand()*.53),r=(.16+life*.84)*reach;
    const tail=r-Math.min(r,1.9+(1-life)*reach*.22);
    stroke(c,f.x+Math.cos(a)*tail,f.y+Math.sin(a)*tail,f.x+Math.cos(a)*r,f.y+Math.sin(a)*r,color,.6+rand()*.8);
  }
}
export function battleFlashes(c,state) {
  const tick=state.tick||0;
  for(const f of state.flashes||[]){
    const age=tick-(f.born??(f.until-5)),duration=Math.max(1,f.until-(f.born??(f.until-5)));
    const life=Math.max(0,Math.min(1,age/duration));
    c.save();c.lineCap='round';c.globalAlpha=Math.min(1,(1-life)*1.7);
    if(beamColors[f.kind]){
      beamLine(c,f.kind,pathOf(f),'fire',c.globalAlpha,tick);
      const hit=pathOf(f).at(-1);
      if(hit)halo(c,hit.x,hit.y,8+3*life,beamColors[f.kind].beam+'8c');
    } else if(f.kind==='muzzle') {
      if(!['rail','phase','mine'].includes(f.weaponKind)){
        const a=f.angle||0,dx=Math.cos(a),dy=Math.sin(a),l=10*(1-life);
        const local=(u,v)=>[f.x+dx*u-dy*v,f.y+dy*u+dx*v];
        halo(c,f.x,f.y,9,'#ffcb7955');
        polygon(c,[local(-1,0),local(2,-2.4),local(l,0),local(2,2.4)],'#ffe4ac');
      }
    } else if(f.kind==='shield'){
      halo(c,f.x,f.y,25,'#92eafa55');ring(c,f.x,f.y,13+life*10,'#a4f4f6',1.6-life);
      sparkBurst(c,f,life,20,7,'#c4fff2');
    } else if(f.kind==='pickup') {
      const col=supplies[f.item]?.color??'#d2edb2';
      ring(c,f.x,f.y,11+life*10,col+'ab',.85);sparkBurst(c,f,life,18,5,col);
    } else if(f.kind==='bounce'){
      sparkBurst(c,f,life,7,5,'#f4ce89');halo(c,f.x,f.y,4,'#ffcd7e70');
    } else if(f.kind==='kill' || f.kind==='mine') {
      const blast=f.kind==='mine',r=blast?29:26;
      const angle=(f.id||0)*2.39996;
      // 火舌和烟团有不同的体积、方向和冷却速度，薄冲击波停留在火团边缘。
      const hot=Math.max(0,1-life*1.55);
      for(let n=0;n<8;n++){
        const a=angle+n*2.39996,reach=(6+n%4*1.6)+life*(8+n*.8);
        const x=f.x+Math.cos(a)*reach+life*3,y=f.y+Math.sin(a)*reach-life*4;
        const puff=4.7+n%3*1.5+4*life;
        const cloud=c.createRadialGradient(x-puff*.28,y-puff*.34,.15,x,y,puff);
        cloud.addColorStop(0,hot>.2?'#db8643d9':'#9c98869c');
        cloud.addColorStop(.32,hot>.2?'#a15c37e8':'#656766af');
        cloud.addColorStop(.72,'#484346cf');cloud.addColorStop(1,'#30333900');
        disc(c,x,y,puff,cloud);
      }
      halo(c,f.x,f.y,r*1.13,'#ff9b4597');
      ring(c,f.x,f.y,14+(r-8)*life,'#ffcd8059',1.15-life*.55);
      sparkBurst(c,f,.59+.41*life,r*1.23,blast?11:12,'#ffe7b9');
      if(hot>0) {
        const outline=[];
        for(let k=0;k<20;k++){
          const a=angle+k*TAU/20+.08*Math.sin(k*2.6);
          const reach=hot*((k%2?6.5:10.3)+3.4*Math.sin(k*3.9+angle));
          outline.push([f.x+Math.cos(a)*reach,f.y+Math.sin(a)*reach]);
        }
        const flame=c.createRadialGradient(f.x-1,f.y-1,0,f.x,f.y,14*hot);
        flame.addColorStop(0,'#ffffe8');flame.addColorStop(.33,'#ffedac');flame.addColorStop(.64,'#ffb754');
        flame.addColorStop(1,'#f47739dd');
        polygon(c,outline,flame);
      }
      for(let n=0;n<4;n++){
        const a=angle+n*1.59,dist=(.23+.79*life)*(14+n*3),x=f.x+Math.cos(a)*dist,y=f.y+Math.sin(a)*dist;
        stroke(c,x,y,x+Math.cos(a+.7)*2.3,y+Math.sin(a+.7)*2.3,'#553e32',1.7);
        disc(c,x,y,.66,'#ffe2a8');
      }
    }
    c.restore();
  }
}
function sign(c,kind,tint){
  c.strokeStyle=tint;c.fillStyle=tint;c.lineWidth=1.32;c.lineCap='round';c.lineJoin='round';c.beginPath();
  if(kind==='shield') {
    c.moveTo(0,-4.1);c.lineTo(3.9,-2.9);c.lineTo(3,1.1);c.lineTo(0,4);c.lineTo(-3,1.1);c.lineTo(-3.9,-2.9);c.closePath();
  }else if(kind==='rapid'){
    for(const x of [-2.4,1.2]){c.moveTo(x-1.2,-3);c.lineTo(x+1.2,0);c.lineTo(x-1.2,3);}
  }else if(kind==='rail'){
    c.moveTo(1,-4.7);c.lineTo(-2.7,.25);c.lineTo(1.6,.25);c.lineTo(-1.2,4.5);
  }else if(kind==='phase'){
    c.moveTo(-4,3);c.lineTo(4,-3);c.moveTo(-2.8,-3.5);c.lineTo(-2.8,-.2);c.moveTo(2.8,.1);c.lineTo(2.8,3.5);
  }else if(kind==='spread'){
    for(const x of [-3.7,0,3.7]){c.moveTo(0,3.6);c.lineTo(x,-3.4);}
  }else if(kind==='missile'){
    c.moveTo(-3,3);c.lineTo(-1,-1.2);c.lineTo(3.8,-3.8);c.lineTo(1.6,1.1);c.closePath();
  }else{
    for(let i=0;i<8;i++){const a=i*TAU/8;c.moveTo(2.1*Math.cos(a),2.1*Math.sin(a));c.lineTo(3.8*Math.cos(a),3.8*Math.sin(a));}
    c.moveTo(2.1,0);c.arc(0,0,2.1,0,TAU);
  }
  c.stroke();
}
export function drops(c,state) {
  const tick=state.tick||0;
  for(const item of state.items||[]){
    const tint=supplies[item.type]?.color??'#ffda91';
    c.save();c.translate(item.x,item.y);
    c.fillStyle='#09131585';c.beginPath();c.ellipse(1.2,3.3,9.8,7,0,0,TAU);c.fill();
    const pulse=.5+.5*Math.sin((tick+item.id*1.4)*.11);
    polygon(c,[[-7.3,-6],[-4.8,-8.5],[5.1,-8.5],[7.7,-5.8],[7.7,5.2],[4.8,8],[-5,8],[-7.3,5.5]],'#26343a','#0e171c',1.15);
    polygon(c,[[-6.2,-5.6],[-4.1,-7.4],[4.5,-7.4],[6.4,-5.5],[6.4,4.8],[4.4,6.7],[-4.6,6.7],[-6.2,4.8]],'#182831',tint+'c9',.72);
    stroke(c,-3.4,6.6,3.5,6.6,tint,.85+pulse*.38);
    sign(c,item.type,tint);c.restore();
  }
}
export function projectiles(c,state,scale) {
  for(const b of state.bullets||[]){
    if(beamColors[b.kind])continue;
    c.save();c.translate(b.x,b.y);
    if(b.kind==='mine') {
      c.fillStyle='#10191d85';c.beginPath();c.ellipse(1.4,2,7,5.4,0,0,TAU);c.fill();
      polygon(c,[[-6,-2.5],[-3,-4.7],[2.9,-4.7],[6,-2.5],[6,2.5],[3,4.7],[-3,4.7],[-6,2.5]],b.arm?'#676f5f':'#8f9a75','#182325',1);
      disc(c,0,0,3.5,'#394842');ring(c,0,0,3.4,'#c7d39b',.65);
      const lit=!b.arm&&((state.tick+b.id)%20)<9;
      disc(c,0,-.2,1.45,b.arm?'#ddd29d':lit?'#ffb68e':'#df6546');
      for(const x of [-4.6,4.6])stroke(c,x,-1.4,x,1.4,'#c3c9a7',.65);
    }else{
      const direction=Math.atan2(b.vy,b.vx);
      c.rotate(direction);c.lineCap='round';
      if(b.kind==='missile'){
        const len=7+2*Math.sin(state.tick*.9);
        polygon(c,[[-5,-2.2],[-5-len,0],[-5,2.2]],'#ff8e45aa');
        polygon(c,[[-4.5,-1.4],[-9,0],[-4.5,1.4]],'#ffe3a6');
        polygon(c,[[-6,-3.6],[-2,-2.5],[2,-2.5],[6.6,0],[2,2.5],[-2,2.5],[-6,3.6],[-4.6,0]],'#ed9478','#47352e');
        stroke(c,-2.5,-1.2,2.5,-1.2,'#ffe4b9',1.1);
      }else{
        const tint=supplies[b.kind]?.color || (b.rapid?'#ffb76e':'#ffe3a1');
        const radius=Math.min(5.5,Math.max(2.65,2.1/scale));
        const trail=c.createLinearGradient(-10,0,0,0);trail.addColorStop(0,'#efc27c00');trail.addColorStop(1,tint+'b5');
        stroke(c,-11,0,-1.1,0,trail,3.4);halo(c,0,0,radius+2.1,tint+'85');
        // 末层保留明亮实心弹芯，近炮口亦有足够可见像素。
        disc(c,0,0,radius,tint);
      }
    }
    c.restore();
  }
}
