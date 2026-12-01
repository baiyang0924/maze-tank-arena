import {drawArmorChase} from './armor-render.js';
import {clipFace, clipLine, eyePoint, screenPoint} from './chase-camera.js';

const TAU=Math.PI*2;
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
function groundShadow(m,rx,ry) {
  const p=screenPoint(m.lens,m.vertex(1.3,1.5,.03));
  const u=screenPoint(m.lens,m.vertex(rx+3.2,1.5,.03)),v=screenPoint(m.lens,m.vertex(1.3,ry+3.9,.03)),c=m.ctx;
  c.save();c.transform(u.x-p.x,u.y-p.y,v.x-p.x,v.y-p.y,p.x,p.y);
  const shade=c.createRadialGradient(0,0,.12,0,0,1);
  shade.addColorStop(0,'#071017bb');shade.addColorStop(.67,'#08131b8f');shade.addColorStop(1,'#0b151a00');
  c.fillStyle=shade;c.fillRect(-1,-1,2,2);c.restore();
}

export {buildWallModels} from './foundry-wall.js';
export {wallModel} from './foundry-barrier.js';

function exhaust(m,t,half) {
  if(!t.boost)return;
  const flicker=1+.10*Math.sin(t.boost*1.7);
  for(const sign of [-1,1]){
    const y=sign*(half-2);
    plate(m,[[-9.6,y-.9],[-16.0*flicker,y],[-9.6,y+.9]],2.05,'#70d3c966');
    plate(m,[[-9.65,y-.53],[-13.45*flicker,y],[-9.65,y+.53]],2.10,'#cfefbbd0');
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
  const half=t.skin==='scout'?8.4:t.skin==='heavy'?10.4:9.4;
  exhaust(m,t,half);
  drawArmorChase(c,lens,t);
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
