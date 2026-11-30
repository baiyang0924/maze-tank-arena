import {tankSprite} from './board-art.js';
import {clipFace, clipLine, eyePoint, screenPoint, wallHeight} from './chase-camera.js';

const TAU=Math.PI*2;
const palettes=new Map();
function shade(hex, factor) {
  return '#'+[1,3,5].map(i=>Math.round(Math.min(255,parseInt(hex.slice(i,i+2),16)*factor)).toString(16).padStart(2,'0')).join('');
}
function paint(hex) {
  hex=/^#[0-9a-f]{6}$/i.test(hex)?hex:'#e3ba79';
  if(!palettes.has(hex)) {
    if(palettes.size>=128)palettes.delete(palettes.keys().next().value);
    palettes.set(hex,[.46,.66,.87,1,1.22].map(n=>shade(hex,n)));
  }
  return palettes.get(hex);
}
function box(x1,y1,x2,y2) { return [[x1,y1],[x2,y1],[x2,y2],[x1,y2]]; }
function bevel(x1,y1,x2,y2,r=1) {
  return [[x1+r,y1],[x2-r,y1],[x2,y1+r],[x2,y2-r],[x2-r,y2],[x1+r,y2],[x1,y2-r],[x1,y1+r]];
}
function ellipse(x,y,rx,ry,steps=12) {
  return Array.from({length:steps},(_,i)=>[x+rx*Math.cos(i*TAU/steps),y+ry*Math.sin(i*TAU/steps)]);
}
// 同一刚体直接在眼坐标下变换；各面的近裁剪和朝向检验适用于墙体、炮塔及履带。
function model(ctx,lens,x,y,angle) {
  const c=Math.cos(angle),s=Math.sin(angle), ax=c*lens.cos+s*lens.sin, ay=-s*lens.cos+c*lens.sin;
  const origin=eyePoint(lens,x,y), dx=lens.eyeX-x,dy=lens.eyeY-y;
  return {ctx,lens,ex:dx*c+dy*s,ey:-dx*s+dy*c,
    vertex:(u,v,z)=>({right:origin.right-ay*u+ax*v,
      up:origin.up+(ax*u+ay*v)*lens.sinTilt+z*lens.cosTilt,
      depth:origin.depth+(ax*u+ay*v)*lens.cosTilt-z*lens.sinTilt})};
}
function face(m,vertices,color,edge) {
  const points=clipFace(m.lens,vertices);
  if(points.length<3)return;
  const c=m.ctx;c.beginPath();c.moveTo(points[0].x,points[0].y);
  for(let i=1;i<points.length;i++)c.lineTo(points[i].x,points[i].y);
  c.closePath();c.fillStyle=color;c.fill();
  if(edge){c.strokeStyle=edge;c.lineWidth=.65;c.stroke();}
}
function plate(m,shape,z,color,edge) {
  face(m,shape.map(([x,y])=>m.vertex(x,y,z)),color,edge);
}
// 原有装甲贴图分层贴在履带顶板、车身和抬高的炮塔上，使车漆、碰痕和装甲缝可随车辆转向。
function armorSurface(m,t,outline,z,alpha=1) {
  const origin=m.vertex(0,0,z),u=m.vertex(1,0,z),v=m.vertex(0,1,z);
  if(Math.min(origin.depth,u.depth,v.depth)<32)return;
  const points=clipFace(m.lens,outline.map(([x,y])=>m.vertex(x,y,z)));
  if(points.length<3)return;
  const c=m.ctx,o=screenPoint(m.lens,origin),a=screenPoint(m.lens,u),b=screenPoint(m.lens,v);
  c.save();c.beginPath();
  points.forEach((p,i)=>i?c.lineTo(p.x,p.y):c.moveTo(p.x,p.y));
  c.closePath();c.clip();c.globalAlpha=alpha;
  c.transform(a.x-o.x,a.y-o.y,b.x-o.x,b.y-o.y,o.x,o.y);
  c.drawImage(tankSprite(t),-20,-20,40,40);
  c.restore();
}
function stroke(m,start,end,color,width) {
  const pts=clipLine(m.lens,m.vertex(...start),m.vertex(...end));
  if(!pts)return;
  const [a,b]=pts,c=m.ctx;
  c.strokeStyle=color;c.lineWidth=Math.max(.5,Math.min(7,width*(a.scale+b.scale)/2));
  c.beginPath();c.moveTo(a.x,a.y);c.lineTo(b.x,b.y);c.stroke();
}
function prism(m,shape,bottom,top,colors,edge) {
  const base=shape.map(([x,y])=>m.vertex(x,y,bottom));
  const lid=shape.map(([x,y])=>m.vertex(x,y,top));
  for(let i=0;i<shape.length;i++) {
    const j=(i+1)%shape.length,[x,y]=shape[i],dx=shape[j][0]-x,dy=shape[j][1]-y;
    if((m.ex-x)*dy-(m.ey-y)*dx<=0)continue;
    face(m,[base[i],base[j],lid[j],lid[i]],dy>=Math.abs(dx)*.45?colors[0]:colors[1]);
  }
  face(m,lid,colors[2],edge);
}
function groundShadow(m,rx,ry) {plate(m,ellipse(1.3,2,rx,ry,14),.03,'#0a1318a6');}

export function buildWallModels(maze) {
  const panels=[],joints=new Map();
  for(const w of maze.walls) {
    const dx=w.x2-w.x1,dy=w.y2-w.y1,length=Math.hypot(dx,dy);
    for(const [x,y] of [[w.x1,w.y1],[w.x2,w.y2]])joints.set(x+','+y,{type:'joint',x,y,half:3.6,angle:0});
    const pieces=Math.max(1,Math.ceil(length/32));
    for(let j=0;j<pieces;j++) {
      const start=j*length/pieces+(j===0?3.1:0),end=(j+1)*length/pieces-(j===pieces-1?3.1:0);
      if(end<=start)continue;
      const u=(start+end)/(2*length);
      panels.push({type:'wall',x:w.x1+dx*u,y:w.y1+dy*u,angle:Math.atan2(dy,dx),half:(end-start)/2,
        index:panels.length});
    }
  }
  return panels.concat([...joints.values()]);
}
const wallMetal=['#415257','#59696b','#93a19d'];
export function wallModel(c,lens,w) {
  const m=model(c,lens,w.x,w.y,w.angle),h=w.half,top=wallHeight;
  if(w.type==='joint') {
    prism(m,bevel(-3.45,-3.45,3.45,3.45,.95),0,top+.28,['#36474c','#4a5d62','#839390']);
    plate(m,bevel(-2.25,-2.25,2.25,2.25,.8),top+.32,'#627378');
    ring(m,0,0,top+.38,1.03,1.03,'#a4b1ac');
    stroke(m,[-.5,.36,top+.4],[.5,-.36,top+.4],'#4d6062',.36);
    return;
  }
  prism(m,box(-h,-2.7,h,2.7),0,top,wallMetal);
  plate(m,box(-h+.65,-2.15,h-.65,-1.7),top+.02,'#c8cec0');
  plate(m,box(-h+.7,-1.25,h-.7,1.7),top+.02,'#728484');
  plate(m,bevel(-h+2.3,-.8,h-2.3,1.1,.5),top+.04,'#4d6166');
  stroke(m,[-h+1,-2.3,top+.05],[-h+1,2.3,top+.05],'#455458',.55);
  const sign=w.index%4===0;
  if(sign)plate(m,box(-3,-.5,3,.5),top+.07,'#d6aa65');
  // 面向玩家的立面留出排水暗槽，边角保留厚度以便区分真正的掩体。
  if(Math.abs(m.ey)>2.7) {
    const side=Math.sign(m.ey)*2.72;
    stroke(m,[-h+1.5,side,top*.44],[h-1.5,side,top*.44],'#34464b',.48);
  }
}

const track=['#161f22','#263034','#39454a'];
function tread(m,y,half) {
  prism(m,bevel(-10.2,y-half,10.0,y+half,1.25),.45,4.35,track);
  for(let x=-8.6;x<9;x+=2.35) {
    plate(m,box(x,y-half+.25,x+.68,y+half-.25),4.39,'#737b78');
    if((m.ey-y)*y>0) {
      const edge=y+Math.sign(y)*half;
      stroke(m,[x,edge,1.6],[x+.85,edge,3.85],'#505e60',.32);
    }
  }
}
function ring(m,x,y,z,rx,ry,color) {plate(m,ellipse(x,y,rx,ry),z,color);}
function tube(m,start,end,z,r,colors) {
  const segments=10,cap=[],eyeHeight=m.lens.distance*m.lens.sinTilt;
  for(let i=0;i<segments;i++) {
    const a=i*TAU/segments,b=(i+1)*TAU/segments,mid=(a+b)*.5;
    const nx=Math.cos(mid),nz=Math.sin(mid);
    const y1=r*Math.cos(a),z1=z+r*Math.sin(a),y2=r*Math.cos(b),z2=z+r*Math.sin(b);
    cap.push(m.vertex(end,y1,z1));
    if(nx*m.ey+nz*(eyeHeight-z)>0) {
      const light=Math.max(0,Math.min(4,Math.round(1.7+2.3*(-.52*nx+.85*nz))));
      face(m,[m.vertex(start,y1,z1),m.vertex(end,y1,z1),m.vertex(end,y2,z2),m.vertex(start,y2,z2)],colors[light]);
    }
  }
  if(m.ex>end)face(m,cap,colors[0]);
}
function cannon(m,colors,weapon) {
  const body=colors[2],teeth=weapon==='rail'||weapon==='phase';
  const steel=['#374345','#506263','#a7b3a8'];
  prism(m,bevel(1,-2.45,7.7,2.45,.65),7.5,10,[colors[0],colors[1],body]);
  if(teeth){
    for(const y of [-1.8,1.8]){
      prism(m,box(5,y-.85,15,y+.85),8,9.7,steel);
      plate(m,box(6.5,y-.48,13.4,y+.48),9.72,weapon==='rail'?'#a5e7ff':'#efbaff');
    }
  } else {
    tube(m,5.6,13.8,8.85,1.24,colors);
    tube(m,7.2,8.25,8.85,1.52,paint('#889792'));
    tube(m,11.9,15.2,8.85,1.53,colors);
    tube(m,13.45,13.9,8.85,1.55,paint('#546466'));
    if(m.ex>15.2) {
      const bore=ellipse(0,0,1,1.05,10).map(([y,h])=>m.vertex(15.23,y,8.85+h));
      face(m,bore,'#172327');
    }
  }
}
export function tankModel(c,lens,t,role) {
  const m=model(c,lens,t.x,t.y,t.angle);
  groundShadow(m,13,10.4);
  if(!t.alive) {
    prism(m,bevel(-8,-5,4.6,5,2.3),0,2.4,['#302e2d','#3b3934','#4e4d46']);
    plate(m,box(-5,-3,-1,-1.7),2.45,'#726c5c');
    prism(m,bevel(5,-3,9.4,1.1,1.2),0,1.5,['#343332','#48443d','#5e5a4e']);return;
  }
  const colors=paint(t.color),cannonColors=paint(t.barrel||t.color);
  const half=t.skin==='scout'?8.4:t.skin==='heavy'?10.4:9.4;
  const tracks=[-half+1.9,half-1.9].sort((a,b)=>Math.abs(m.ey-b)-Math.abs(m.ey-a));
  for(const y of tracks) {
    tread(m,y,1.9);
    armorSurface(m,t,bevel(-10.2,y-1.88,10,y+1.88,1.2),4.44,.92);
  }
  const hull=bevel(-10.1,-half+3.2,9.8,half-3.2,2.6);
  prism(m,hull,1.15,5.2,[colors[0],colors[1],colors[2]],'#263034');
  plate(m,bevel(-8.9,-half+3.75,8.5,half-3.75,2.2),5.27,colors[3]);
  for(const side of [-1,1]) {
    const y=side*(half-2.2);
    plate(m,bevel(-6.6,y-.95,7.7,y+.95,.52),4.45,colors[2]);
    stroke(m,[-5.9,y-.4,4.5],[6.7,y-.4,4.5],colors[4],.3);
  }
  plate(m,box(-7.8,-3.5,-4.4,3.5),5.3,'#2e3b3c');
  for(let v=-2.8;v<=3;v+=1.15)stroke(m,[-7.45,v,5.35],[-4.75,v,5.35],'#7a8884',.44);
  for(const y of [-4,4])plate(m,box(7.25,y-.8,8.6,y+.8),5.35,'#ffe2a1');
  armorSurface(m,t,hull,5.32,.9);
  const turret=bevel(-4.4,-4.4,5.4,4.4,2.0);
  prism(m,turret,5.3,8.7,[colors[0],colors[1],colors[3]],'#33403f');
  plate(m,bevel(-3.5,-3.7,4.4,3.7,1.65),8.75,colors[2]);
  ring(m,-1.1,-.4,8.8,2.7,2.25,'#43514f');
  ring(m,-1.1,-.4,8.85,2.12,1.78,colors[3]);
  stroke(m,[-2.4,-.5,8.95],[-.15,-.5,8.95],colors[0],.45);
  plate(m,box(.2,2.05,2.8,2.8),8.85,'#b4d3d1');
  armorSurface(m,t,turret,8.88,.94);
  cannon(m,cannonColors,t.weapon);
  if(role?.team) {
    plate(m,box(-9.65,-half+2.7,-7.85,half-2.7),5.39,role.color);
    if(m.ex < -10)face(m,[m.vertex(-10.18,-3.4,4.4),m.vertex(-10.18,3.4,4.4),m.vertex(-10.18,3.4,2),
      m.vertex(-10.18,-3.4,2)],role.color);
  }
  if(role?.kind==='self')plate(m,[[-16,-2.6],[-11.8,0],[-16,2.6]],.45,role.color,'#e8e8d6');
  else if(role?.kind==='ally')plate(m,[[-15.5,0],[-13.3,-2],[-11,0],[-13.3,2]],.5,role.color,'#20343b');
  else if(role?.kind==='enemy'){
    stroke(m,[-14,-2.3,.5],[-11.7,0,.5],role.color,.8);
    stroke(m,[-11.7,0,.5],[-14,2.3,.5],role.color,.8);
  }
  if(t.shield) {
    const rim=ellipse(0,0,14,13,32);
    for(let i=0;i<rim.length;i++)if(i%8<6){
      const a=rim[i],b=rim[(i+1)%rim.length];
      stroke(m,[...a,4],[...b,4],'#aae9eee8',.5);
    }
    const p=screenPoint(lens,m.vertex(0,0,5.3)),r=13.8*p.scale;
    c.beginPath();c.ellipse(p.x,p.y,r,r*.86,0,0,TAU);c.strokeStyle='#a8e6e773';c.lineWidth=.9;c.stroke();
  }
}
