import {armorMesh, material as M} from './armor-mesh.js';
import {eyePoint} from './chase-camera.js';

// Each vehicle is an opaque depth-tested mesh. The small raster target caps the cost at the size
// actually occupied by the vehicle, without needing a second GPU context on software-only browsers.
const palettes=new Map(),workspaces=new WeakMap(),lightMaps=new Map();
const MAP=128, shadowScale=3.48, TAU=Math.PI*2;
const lightHorizontal=.67,lightUp=Math.sqrt(1-lightHorizontal*lightHorizontal);
const neutral=[
  null,null,null,null,null,null,
  [89,104,105],[143,153,148],[47,55,59],[31,34,35],[22,27,28],[59,143,147],
  [224,197,141],[156,69,52],[99,88,67],[182,180,155],[135,189,211],[182,145,191],
];
const sheen=[.28,.22,.35,.48,.23,.52,.66,.85,.42,.06,.02,.88,.65,.55,.14,.12,.53,.53];
const finish=new Uint8Array(256*256);
function seeded(x,y) {
  let n=Math.imul(x,2246822519)^Math.imul(y,3266489917);
  n=Math.imul(n^(n>>>16),0x45d9f3b);
  return ((n^(n>>>16))>>>0)/4294967296;
}
function grainField(x,y,cell) {
  const u=x/cell,v=y/cell,a=Math.floor(u),b=Math.floor(v);
  const i=(u-a)**2*(3-2*(u-a)),j=(v-b)**2*(3-2*(v-b));
  return (1-j)*(seeded(a,b)*(1-i)+seeded(a+1,b)*i)+j*(seeded(a,b+1)*(1-i)+seeded(a+1,b+1)*i);
}
// A reusable, object-space swatch of worn enamel. Large tonal variation, granular coating,
// short paint chips and directional scuffs have different spatial frequencies.
for(let y=0;y<256;y++)for(let x=0;x<256;x++) {
  const tone=(grainField(x,y,37)-.5)*30+(grainField(x,y,9)-.5)*14+(seeded(x,y)-.5)*9;
  finish[y*256+x]=Math.max(0,Math.min(255,128+tone));
}
for(let n=0;n<470;n++){
  const x=Math.floor(seeded(n,8)*256),y=Math.floor(seeded(n,9)*256),l=1+Math.floor(seeded(n,10)**3*10);
  for(let k=0;k<l;k++){const i=((y+Math.floor(k*.25))&255)*256+((x+k)&255);finish[i]+=28;}
}
function rgb(s, fallback) {
  const n=/^#[\da-f]{6}$/i.test(s)?parseInt(s.slice(1),16):fallback;
  return [n>>16,(n>>8)&255,n&255];
}
function colors(t){
  const key=t.color+'/'+t.barrel;
  if(!palettes.has(key)){
    const p=rgb(t.color,0xc9aa64),b=rgb(t.barrel,(p[0]<<16)|(p[1]<<8)|p[2]);
    const mix=(v,n,add)=>v.map((x,i)=>x*n+add[i]);
    const table=neutral.slice();
    // Enamel retains the supplied livery while folding neutral steel and field dust into shadows.
    table[M.paint]=mix(p,.78,[15,17,16]);table[M.panel]=mix(p,.62,[19,22,23]);
    table[M.trim]=mix(p,.78,[30,31,26]);table[M.barrel]=mix(b,.73,[19,22,22]);
    table[M.darkPaint]=mix(p,.43,[18,22,23]);table[M.armorEdge]=mix(p,.59,[51,52,43]);
    if(palettes.size>=96)palettes.delete(palettes.keys().next().value);
    palettes.set(key,table);
  }
  return palettes.get(key);
}
function workspace(mesh) {
  let w=workspaces.get(mesh);
  if(!w){
    const verts=mesh.positions.length/3,n=mesh.faces.length;
    w={sx:new Float32Array(verts),sy:new Float32Array(verts),sz:new Float32Array(verts),tu:new Float32Array(verts),tv:new Float32Array(verts),
      shade:new Float32Array(n*6),visible:new Uint8Array(n)};
    for(let j=0,i=0;j<verts;j++,i+=3){
      const v=mesh.positions;
      w.tu[j]=125+v[i]*6.30+v[i+2]*2.6;
      w.tv[j]=110+v[i+1]*6.30-v[i+2]*3.8;
    }
    workspaces.set(mesh,w);
  }
  return w;
}

function shadowMap(mesh,heading) {
  // 32 cached soft-shadow directions retain world lighting as the tank rotates. Per-pixel shadow
  // comparisons use a bias under half a world unit and fade across the two nearest texels.
  const bin=((Math.round(heading*32/TAU)%32)+32)%32;
  const key=mesh.key+':'+bin;
  if(lightMaps.has(key))return lightMaps.get(key);
  const cs=Math.cos(bin*TAU/32),sn=Math.sin(bin*TAU/32),lx=cs*lightHorizontal,ly=sn*lightHorizontal;
  const v=mesh.positions,ids=mesh.indices,n=v.length/3, u=new Float32Array(n),s=new Float32Array(n),z=new Float32Array(n);
  for(let j=0,i=0;j<n;j++,i+=3){
    const x=v[i],y=v[i+1],h=v[i+2];
    u[j]=MAP*.5+shadowScale*(-sn*x+cs*y);
    s[j]=MAP*.5+shadowScale*(-lightUp*(cs*x+sn*y)+lightHorizontal*h);
    z[j]=-(lx*x+ly*y+lightUp*h);
  }
  const depth=new Float32Array(MAP*MAP).fill(Infinity);
  for(let i=0;i<ids.length;i+=3) {
    const a=ids[i],b=ids[i+1],c=ids[i+2],x=u[a],y=s[a],bx=u[b]-x,by=s[b]-y,cx=u[c]-x,cy=s[c]-y;
    const det=bx*cy-by*cx;if(Math.abs(det)<.001)continue;
    const x0=Math.max(0,Math.ceil(Math.min(x,u[b],u[c]))),x1=Math.min(MAP-1,Math.floor(Math.max(x,u[b],u[c])));
    const y0=Math.max(0,Math.ceil(Math.min(y,s[b],s[c]))),y1=Math.min(MAP-1,Math.floor(Math.max(y,s[b],s[c])));
    const jx=cy/det,jy=-cx/det,kx=-by/det,ky=bx/det,dj=z[b]-z[a],dk=z[c]-z[a];
    for(let py=y0;py<=y1;py++) {
      let j=(x0-x)*jx+(py-y)*jy,k=(x0-x)*kx+(py-y)*ky;
      for(let px=x0,at=py*MAP+px;px<=x1;px++,at++,j+=jx,k+=kx) {
        if(j<0||k<0||j+k>1)continue;
        const d=z[a]+j*dj+k*dk;
        if(d<depth[at])depth[at]=d;
      }
    }
  }
  const result={u,v:s,z,depth};
  if(lightMaps.size>=128)lightMaps.delete(lightMaps.keys().next().value);
  lightMaps.set(key,result);
  return result;
}

const buffers=new Map();
function buffer(width,height){
  const w=Math.ceil(width/16)*16,h=Math.ceil(height/16)*16,key=w+'x'+h;
  let buf=buffers.get(key);
  if(!buf){
    const canvas=document.createElement('canvas');canvas.width=w;canvas.height=h;
    const ctx=canvas.getContext('2d'),im=ctx.createImageData(w,h);
    buf={canvas,ctx,im,w,pixels:new Uint32Array(im.data.buffer),depth:new Float32Array(w*h)};
    if(buffers.size>=28)buffers.delete(buffers.keys().next().value);
    buffers.set(key,buf);
  }
  buf.depth.fill(Infinity);buf.pixels.fill(0);
  return buf;
}
function illuminate(mesh,work,t,eye,heading){
  const table=colors(t),lx=Math.cos(heading)*lightHorizontal,ly=Math.sin(heading)*lightHorizontal;
  const [ex,ey,ez]=eye,el=Math.hypot(ex,ey,ez)||1;
  const halfX=lx+ex/el,halfY=ly+ey/el,halfZ=lightUp+ez/el;
  const hl=Math.hypot(halfX,halfY,halfZ)||1;
  for(let i=0;i<mesh.faces.length;i++) {
    const f=mesh.faces[i],{nx,ny,nz,mat}=f;
    const front=nx*(ex-f.x)+ny*(ey-f.y)+nz*(ez-f.z)>0;
    work.visible[i]=front;
    if(!front)continue;
    const tint=table[mat],sky=.5+.5*nz,sun=Math.max(0,nx*lx+ny*ly+nz*lightUp);
    const nHalf=Math.max(0,(nx*halfX+ny*halfY+nz*halfZ)/hl);
    const polish=sheen[mat],spec=polish*(17*Math.pow(nHalf,5)+104*Math.pow(nHalf,22));
    const ndv=Math.max(0,(nx*ex+ny*ey+nz*ez)/el),reflectionUp=2*ndv*nz-ez/el;
    const horizon=polish*(6+16*Math.exp(-((reflectionUp-.15)**2)*11))*(1-.55*ndv);
    const ambient=(.33+.28*sky)*(.83+.17*Math.min(1,f.z/4.8));
    const offset=i*6;
    for(let ch=0;ch<3;ch++){
      const cool=ch===2?1.08:ch===0?.97:1.04;
      const warm=ch===0?1.04:ch===2?.90:.99;
      work.shade[offset+ch]=tint[ch]*ambient*cool+3+horizon*(ch===0?.62:ch===1?.91:1.11);
      work.shade[offset+3+ch]=(tint[ch]*.60*sun+spec)*warm;
    }
  }
}

function raster(ctx,mesh,t,view,ss,heading){
  const w=workspace(mesh),pos=mesh.positions;
  const {ax,ay,sin,cos,rx,up,depth,focal,screenX,screenY,eye}=view;
  let left=Infinity,top=Infinity,right=-Infinity,bottom=-Infinity;
  for(let i=0,j=0;i<pos.length;i+=3,j++){
    const x=pos[i],y=pos[i+1],h=pos[i+2];
    let sx,sy,sz;
    if(view.ortho){sx=x*focal;sy=y*focal;sz=-h;}
    else {
      const ahead=ax*x+ay*y;
      sz=depth+ahead*cos-h*sin;
      if(sz<20)return;
      const fac=focal/sz;
      sx=(rx-ay*x+ax*y)*fac-rx*focal/depth;
      sy=-(up+ahead*sin+h*cos)*fac+up*focal/depth;
    }
    sx*=ss;sy*=ss;w.sx[j]=sx;w.sy[j]=sy;w.sz[j]=sz;
    left=Math.min(left,sx);right=Math.max(right,sx);top=Math.min(top,sy);bottom=Math.max(bottom,sy);
  }
  left=Math.floor(left)-1;top=Math.floor(top)-1;
  const width=Math.ceil(right)-left+2,height=Math.ceil(bottom)-top+2;
  if(width<1||height<1||width>1100||height>1100)return;
  const target=buffer(width,height),zbuffer=target.depth,output=target.pixels;
  const shadow=shadowMap(mesh,heading),shDepth=shadow.depth,ids=mesh.indices,fi=mesh.triFaces,shade=w.shade,edge=mesh.altitudes;
  illuminate(mesh,w,t,eye,heading);
  for(let i=0,tri=0;i<ids.length;i+=3,tri++){
    const face=fi[tri];if(!w.visible[face])continue;
    const a=ids[i],b=ids[i+1],c=ids[i+2],x=w.sx[a]-left,y=w.sy[a]-top;
    const bx=w.sx[b]-w.sx[a],by=w.sy[b]-w.sy[a],cx=w.sx[c]-w.sx[a],cy=w.sy[c]-w.sy[a];
    const det=bx*cy-by*cx;
    if(Math.abs(det)<.006)continue;
    const x0=Math.ceil(x+Math.min(0,bx,cx)-.5),x1=Math.floor(x+Math.max(0,bx,cx)-.5);
    const y0=Math.ceil(y+Math.min(0,by,cy)-.5),y1=Math.floor(y+Math.max(0,by,cy)-.5);
    if(x1<x0||y1<y0)continue;
    const jx=cy/det,jy=-cx/det,kx=-by/det,ky=bx/det,dj=w.sz[b]-w.sz[a],dk=w.sz[c]-w.sz[a],o=face*6;
    const painted=mesh.faces[face].mat<=M.armorEdge;
    const txj=w.tu[b]-w.tu[a],txk=w.tu[c]-w.tu[a],tyj=w.tv[b]-w.tv[a],tyk=w.tv[c]-w.tv[a];
    const uj=shadow.u[b]-shadow.u[a],uk=shadow.u[c]-shadow.u[a];
    const vj=shadow.v[b]-shadow.v[a],vk=shadow.v[c]-shadow.v[a];
    const hj=shadow.z[b]-shadow.z[a],hk=shadow.z[c]-shadow.z[a];
    for(let py=y0;py<=y1;py++){
      let j=(x0+.5-x)*jx+(py+.5-y)*jy,k=(x0+.5-x)*kx+(py+.5-y)*ky;
      for(let px=x0,at=py*target.w+x0;px<=x1;px++,at++,j+=jx,k+=kx){
        if(j<-.001||k<-.001||j+k>1.001)continue;
        const z=w.sz[a]+j*dj+k*dk;
        if(z>zbuffer[at]+.0001)continue;
        zbuffer[at]=z;
        const u=shadow.u[a]+j*uj+k*uk,v=shadow.v[a]+j*vj+k*vk,h=shadow.z[a]+j*hj+k*hk-.42;
        const ix=Math.floor(u),iy=Math.floor(v),su=u-ix,sv=v-iy,idx=iy*MAP+ix;
        const lit0=(shDepth[idx]>=h?1-su:0)+(shDepth[idx+1]>=h?su:0);
        const lit1=(shDepth[idx+MAP]>=h?1-su:0)+(shDepth[idx+MAP+1]>=h?su:0);
        const light=.22+.78*((1-sv)*lit0+sv*lit1);
        const tx=(w.tu[a]+txj*j+txk*k)|0,ty=(w.tv[a]+tyj*j+tyk*k)|0;
        const polish=finish[((ty&255)<<8)|(tx&255)]-128;
        let grain=polish*(painted?.82:.35);
        if(painted){
          const seam=Math.min((1-j-k)*edge[i],edge[i+1]===10000?100:j*edge[i+1],edge[i+2]===10000?100:k*edge[i+2]);
          if(seam<.18)grain+=(1-Math.max(0,seam)/.18)*Math.max(0,polish+18)*.76;
        }
        const r=Math.max(0,Math.min(255,shade[o]+shade[o+3]*light+grain))|0;
        const g=Math.max(0,Math.min(255,shade[o+1]+shade[o+4]*light+grain))|0;
        const blue=Math.max(0,Math.min(255,shade[o+2]+shade[o+5]*light+grain))|0;
        output[at]=(255<<24)|(blue<<16)|(g<<8)|r;
      }
    }
  }
  target.ctx.putImageData(target.im,0,0,0,0,width,height);
  ctx.drawImage(target.canvas,0,0,width,height,screenX+left/ss,screenY+top/ss,width/ss,height/ss);
}

export function drawArmorTop(ctx,t,pixelScale=5){
  const mesh=armorMesh(t.skin,t.weapon,true);
  // Account for the outer Canvas scale: raster in world units, supersample the cached top-down sprite.
  raster(ctx,mesh,t,{ortho:true,focal:1,screenX:0,screenY:0,eye:[0,0,10000]},pixelScale*1.4,-2.25);
}
export function drawArmorChase(ctx,lens,t){
  const origin=eyePoint(lens,t.x,t.y);
  if(origin.depth<28)return;
  const cs=Math.cos(t.angle),sn=Math.sin(t.angle),ax=cs*lens.cos+sn*lens.sin,ay=-sn*lens.cos+cs*lens.sin;
  const ex=lens.eyeX-t.x,ey=lens.eyeY-t.y,scale=lens.f/origin.depth;
  const mesh=armorMesh(t.skin,t.weapon,scale>1.83);
  const ss=Math.min(3,Math.max(1.55,(ctx.getTransform().a||1)*1.7));
  raster(ctx,mesh,t,{ax,ay,sin:lens.sinTilt,cos:lens.cosTilt,rx:origin.right,up:origin.up,depth:origin.depth,
    focal:lens.f,screenX:lens.cx+origin.right*scale,screenY:lens.cy-origin.up*scale,
    eye:[ex*cs+ey*sn,-ex*sn+ey*cs,lens.distance*lens.sinTilt]},ss,-2.25-t.angle);
}
