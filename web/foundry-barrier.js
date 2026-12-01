import {clipFace, eyePoint, nearPlane, screenPoint, wallHeight} from './chase-camera.js';
import {wallSkin} from './foundry-wall.js';

function facet(c,k,vertices,color) {
  const p=clipFace(k,vertices);
  if(p.length<3)return;
  c.fillStyle=color;c.beginPath();c.moveTo(p[0].x,p[0].y);
  for(let i=1;i<p.length;i++)c.lineTo(p[i].x,p[i].y);
  c.closePath();c.fill();
}
function mapped(c,k,vertices,image,fallback) {
  if(vertices.some(p=>p.depth<nearPlane)){facet(c,k,vertices,fallback);return;}
  const [a,b,d,e]=vertices.map(p=>screenPoint(k,p));
  // 矮墙侧面和墙顶都狭长。用两端中线建立局部贴图基，裁切到真实投影轮廓。
  const ux=(b.x+d.x-a.x-e.x)/2,uy=(b.y+d.y-a.y-e.y)/2;
  const vx=(e.x+d.x-a.x-b.x)/2,vy=(e.y+d.y-a.y-b.y)/2;
  const ox=(a.x+b.x+d.x+e.x)/4-(ux+vx)/2,oy=(a.y+b.y+d.y+e.y)/4-(uy+vy)/2;
  c.save();c.beginPath();c.moveTo(a.x,a.y);c.lineTo(b.x,b.y);c.lineTo(d.x,d.y);c.lineTo(e.x,e.y);c.closePath();c.clip();
  c.transform(ux/image.width,uy/image.width,vx/image.height,vy/image.height,ox,oy);
  c.drawImage(image,-.45,-.55,image.width+.9,image.height+1.1);c.restore();
}
export function wallModel(c,k,w) {
  const cos=Math.cos(w.angle),sin=Math.sin(w.angle),ax=cos*k.cos+sin*k.sin,ay=-sin*k.cos+cos*k.sin;
  const dx=k.eyeX-w.x,dy=k.eyeY-w.y,ex=dx*cos+dy*sin,ey=-dx*sin+dy*cos;
  const o=eyePoint(k,w.x,w.y);
  const v=(x,y,z)=>({right:o.right-ay*x+ax*y,up:o.up+(ax*x+ay*y)*k.sinTilt+z*k.cosTilt,
    depth:o.depth+(ax*x+ay*y)*k.cosTilt-z*k.sinTilt});
  const h=w.half,z=wallHeight;
  if(w.type==='joint') {
    const outer=[[-2.65,-3.45],[2.45,-3.45],[3.45,-2.4],[3.45,2.5],[2.5,3.45],[-2.5,3.45],[-3.45,2.5],[-3.45,-2.55]];
    const lid=outer.map(([x,y])=>v(x,y,z+.22)),base=outer.map(([x,y])=>v(x,y,0));
    for(let i=0;i<outer.length;i++){
      const j=(i+1)%outer.length,[x,y]=outer[i],nx=outer[j][1]-y,ny=x-outer[j][0];
      if((ex-x)*nx+(ey-y)*ny>0)facet(c,k,[base[i],base[j],lid[j],lid[i]],nx+ny<0?'#657069':'#414b46');
    }
    facet(c,k,lid,'#91958b');
    facet(c,k,outer.map(([x,y])=>v(x*.76,y*.76,z+.23)),'#606d64');
    facet(c,k,outer.map(([x,y])=>v(x*.43-.10,y*.43-.10,z+.26)),'#afb1a1');
    facet(c,k,[v(-.75,.1,z+.28),v(-.5,.5,z+.28),v(.76,-.07,z+.28),v(.5,-.45,z+.28)],'#48564d');
    return;
  }
  const side=Math.sign(ey),end=Math.sign(ex),skin=wallSkin(w.index);
  const top=[v(-h,-2.12,z),v(h,-2.12,z),v(h,2.12,z),v(-h,2.12,z)];
  if(Math.abs(ex)>h){
    facet(c,k,[v(end*h,-2.7,.05),v(end*h,2.7,.05),v(end*h,2.7,z-.7),
      v(end*h,2.12,z),v(end*h,-2.12,z),v(end*h,-2.7,z-.7)],'#525950');
  }
  if(Math.abs(ey)>2.12) {
    const y=2.7*side,ys=2.12*side,lit=sin*side-cos*side>0;
    const rim=side<0?[top[0],top[1]]:[top[3],top[2]];
    const shoulder=[v(-h,y,z-.7),v(h,y,z-.7)];
    const footing=[v(-h,y,.12),v(h,y,.12)];
    const vertical=[shoulder[0],shoulder[1],footing[1],footing[0]];
    if(k.f/o.depth>1.65) {
      mapped(c,k,vertical,skin.side,'#66685c');
      if(!lit)facet(c,k,vertical,'#1d303443');
    } else facet(c,k,vertical,lit?'#77745f':'#57615a');
    facet(c,k,[rim[0],rim[1],shoulder[1],shoulder[0]],lit?'#bdbaa8':'#858d80');
    facet(c,k,[v(-h,ys*.98,z-.04),v(h,ys*.98,z-.04),rim[1],rim[0]],'#c6c4b055');
  }
  mapped(c,k,top,skin.cap,'#898b7e');
}
