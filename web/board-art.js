// 所有尺寸以迷宫世界单位绘制。背景和车体材质单独烘焙，以便动态层只画姿态和特效。
const TAU=Math.PI*2;
function poly(c, points, fill, stroke, width=.65) {
  c.beginPath();
  points.forEach(([x,y],i)=>i ? c.lineTo(x,y) : c.moveTo(x,y));c.closePath();
  c.fillStyle=fill;c.fill();
  if(stroke){c.strokeStyle=stroke;c.lineWidth=width;c.stroke();}
}
function line(c,x1,y1,x2,y2,stroke,width) {
  c.strokeStyle=stroke;c.lineWidth=width;c.beginPath();c.moveTo(x1,y1);c.lineTo(x2,y2);c.stroke();
}
function disc(c,x,y,r,fill) {
  c.fillStyle=fill;c.beginPath();c.arc(x,y,r,0,TAU);c.fill();
}
function linear(c,x1,y1,x2,y2,stops) {
  const g=c.createLinearGradient(x1,y1,x2,y2);
  for(const [offset,color] of stops) g.addColorStop(offset,color);
  return g;
}
function glow(c,x,y,r,inside,outside) {
  const g=c.createRadialGradient(x,y,0,x,y,r);
  g.addColorStop(0,inside);g.addColorStop(1,outside);c.fillStyle=g;c.fillRect(x-r,y-r,r*2,r*2);
}
function noise(x,y,s=0){
  let n=Math.imul(x+1,2246822519)^Math.imul(y+1,3266489917)^s;
  n=Math.imul(n^(n>>>16),0x45d9f3b);
  return ((n^(n>>>16))>>>0)/4294967296;
}
function grate(c,x,y) {
  c.fillStyle='#141d20';c.fillRect(x,y,27,11);
  c.fillStyle='#495155';c.fillRect(x,y+10,27,.7);
  for(let i=2;i<25;i+=3){
    c.fillStyle='#303b3d';c.fillRect(x+i,y+1,1.5,8.2);
    c.fillStyle='#626c6b';c.fillRect(x+i,y+1,.55,7.3);
  }
}
function drawDeck(c,m) {
  const {cell,width,height}=m;
  c.fillStyle=linear(c,0,0,width,height,[[0,'#465257'],[.32,'#343f43'],[.65,'#3d494a'],[1,'#27343a']]);
  c.fillRect(0,0,width,height);
  for(let row=0;row<m.rows;row++)for(let col=0;col<m.cols;col++) {
    const x=col*cell,y=row*cell,k=noise(col,row);
    // 低对比度接缝和埋入式检修板标出地面尺度，不参与碰撞。
    c.fillStyle=k>.54?'rgba(124,143,137,.075)':'rgba(5,13,20,.115)';
    c.fillRect(x+.6,y+.6,cell-1.2,cell-1.2);
    line(c,x,y,x+cell,y,'#101b205c',1);
    line(c,x,y,x,y+cell,'#101b205c',1);
    line(c,x+1.1,y+1.1,x+cell-1.1,y+1.1,'#acb6a820',.6);
    if(k<.21){
      c.save();c.translate(x+cell*.5,y+cell*.5);c.rotate((col+row)%2*Math.PI/2);
      poly(c,[[-18,-10],[15,-10],[18,-7],[18,10],[-15,10],[-18,7]],'#29363a','#6c777066',.64);
      grate(c,-13.5,-5.5);c.restore();
    } else if(k>.81) {
      const ox=x+10,oy=y+cell-14;
      for(let i=0;i<4;i++)line(c,ox+i*3,oy,ox+i*3+2,oy-4,'#d7a95859',1.5);
      line(c,ox+15,oy-1,ox+28,oy-1,'#aab9b140',.6);
    } else if(k>.65) {
      for(const d of [5,cell-5])for(const e of [5,cell-5])disc(c,x+d,y+e,.85,'#17222577');
    }
  }
}
function drawWall(c,w,index) {
  const dx=w.x2-w.x1,dy=w.y2-w.y1,length=Math.hypot(dx,dy);
  if(!length)return;
  c.save();c.translate(w.x1,w.y1);c.rotate(Math.atan2(dy,dx));
  // 面板的下沿、钢帽和铆钉都围绕真正墙线绘制。端点节点覆盖段与段之间的接缝。
  const wallMetal=linear(c,0,-4,0,4,[[0,'#bdc5bf'],[.14,'#8a9a9b'],[.31,'#748387'],[.71,'#62757a'],[.86,'#52656c'],[1,'#2c3a42']]);
  poly(c,[[0,-2.8],[2,-4.2],[length-2,-4.2],[length,-2.8],[length,3.6],[length-2,4.6],[1,4.6],[0,3.4]],wallMetal,'#1b2930',.7);
  line(c,2,-3.45,length-2,-3.45,'#d2dacf',.72);
  line(c,2,2.65,length-2,2.65,'#a3aaa585',.55);
  const mid=length*.5;
  poly(c,[[mid-12,-2.45],[mid+9,-2.45],[mid+12,.4],[mid+10,1.65],[mid-12,1.65]],'#43545c','#929e9b',.44);
  line(c,mid-9,-.3,mid+6,-.3,'#27383f',1.05);
  if(index%4===0) {
    line(c,mid-7,-.45,mid-1,-.45,'#d4a65e',1.22);
    line(c,mid-7,-.6,mid-4,-.6,'#f2cf92',.45);
  }
  for(const x of [5.5,length-5.5]){
    c.fillStyle='#3b4a4e';c.fillRect(x-.7,-3.3,1.3,6.1);
    c.fillStyle='#b7c2b7';c.fillRect(x+.55,-3.3,.55,6);
    disc(c,x+2,.1,.75,'#273137');disc(c,x+1.8,-.13,.38,'#a9b5b3');
  }
  c.restore();
}
function drawWalls(c,m) {
  c.save();c.lineCap='square';c.lineJoin='round';
  const path=new Path2D(), junctions=new Map();
  for(const w of m.walls){
    path.moveTo(w.x1,w.y1);path.lineTo(w.x2,w.y2);
    for(const [x,y] of [[w.x1,w.y1],[w.x2,w.y2]])junctions.set(x+','+y,[x,y]);
  }
  // 地面投影先整体绘制，不在相交的墙段间累加不自然的黑边。
  c.save();c.translate(2.8,5);c.strokeStyle='#10191d93';c.lineWidth=10.5;c.stroke(path);c.restore();
  c.save();c.translate(1.5,2.9);c.strokeStyle='#14232a';c.lineWidth=8.8;c.stroke(path);c.restore();
  for(let i=0;i<m.walls.length;i++)drawWall(c,m.walls[i],i);
  for(const [x,y] of junctions.values()){
    poly(c,[[x-3.7,y-4.1],[x+2.5,y-4.1],[x+4.1,y-2.5],[x+4.1,y+3.3],[x+2.6,y+4.1],[x-3,y+4.1],[x-4.1,y+3],[x-4.1,y-2.5]],'#697a7d','#35434a',.66);
    line(c,x-2.9,y-3.4,x+2.2,y-3.4,'#bcc7bb',.75);
    disc(c,x,y,1.45,'#3b4b50');disc(c,x-.16,y-.28,.85,'#9aaaa7');
    line(c,x-.6,y+.1,x+.4,y-.55,'#36494c',.35);
  }
  c.restore();
}
let texture, hull;
function loadArt(name) {
  return new Promise(resolve=>{
    if(typeof Image==='undefined'){resolve(null);return;}
    const img=new Image();
    img.onload=()=>resolve(img);img.onerror=()=>resolve(null);
    img.src=new URL('./art/'+name,import.meta.url).href;
  });
}
// 图片随页面预载，可离线运行。首次绘制早于解码时，保留程序装甲和地坪。
export const artworkReady=Promise.all([
  loadArt('foundry-deck.webp').then(img=>{texture=img;}),
  loadArt('armored-hull.webp').then(img=>{if(img)hull=paintMask(img);}),
]);
export function textureReady(){return Boolean(texture);}
export function paintDeck(c,maze) {
  drawDeck(c,maze);
  if(textureReady()){
    // 材质覆盖在格间薄板上。坐标随世界单位缩放，不会随显示器尺寸改变纹理密度。
    c.save();c.beginPath();c.rect(0,0,maze.width,maze.height);c.clip();c.scale(.48,.48);
    c.fillStyle=c.createPattern(texture,'repeat');c.globalCompositeOperation='soft-light';c.globalAlpha=.9;
    c.fillRect(0,0,maze.width/.48,maze.height/.48);c.restore();
  }
  c.save();c.beginPath();c.rect(0,0,maze.width,maze.height);c.clip();
  glow(c,maze.width*.12,maze.height*.06,maze.width*.42,'#95c5cb21','#95c5cb00');
  glow(c,maze.width*.83,maze.height*.78,maze.width*.34,'#e0a35b21','#e0a35b00');
  c.restore();
}
export function paintArena(c,maze) {
  paintDeck(c,maze);
  drawWalls(c,maze);
}
const sprites=new Map();
function paintMask(img) {
  const surface=document.createElement('canvas');
  surface.width=img.naturalWidth;surface.height=img.naturalHeight;
  const ctx=surface.getContext('2d',{willReadFrequently:true});
  ctx.drawImage(img,0,0);
  const image=ctx.getImageData(0,0,surface.width,surface.height), pixels=image.data;
  const panels=[];
  // 洋红标出可换漆的车体，青绿标出炮管。金属原色、擦痕、履带及透明边缘保留。
  for(let i=0;i<pixels.length;i+=4){
    if(!pixels[i+3])continue;
    const r=pixels[i],g=pixels[i+1],b=pixels[i+2],max=Math.max(r,g,b),min=Math.min(r,g,b);
    let barrel=false;
    if(r>g*1.19 && b>g*1.10 && r>b*.99)barrel=false;
    else if(g>r*1.24 && b>r*1.18)barrel=true;
    else continue;
    const blend=Math.min(1,(max-min)/28);
    panels.push({i,barrel,shade:Math.min(1.05,max/205)*blend,grey:(1-blend)*max+Math.max(0,max-205)*.54});
  }
  return {ctx,surface,image,panels};
}
function components(hex){return [1,3,5].map(i=>Number.parseInt(hex.slice(i,i+2),16));}
function armor(c,t) {
  const depth=t.skin==='heavy'?23:t.skin==='scout'?18.7:21.3;
  if(hull) {
    const body=components(t.color), cannon=components(t.barrel), pixels=hull.image.data;
    for(const {i,barrel,shade,grey} of hull.panels){
      const paint=barrel?cannon:body;
      for(let channel=0;channel<3;channel++)pixels[i+channel]=paint[channel]*shade+grey;
    }
    hull.ctx.putImageData(hull.image,0,0);
    c.drawImage(hull.surface,-11.35,-depth/2,26.5,depth);
  }else{
    c.fillStyle='#293237';c.fillRect(-10,-depth/2,20,depth);
    poly(c,[[-9,-7],[6,-7],[10,-4],[10,4],[6,7],[-9,7]],t.color,'#172128');
    c.fillStyle=t.barrel;c.fillRect(1,-1.8,14,3.6);disc(c,-.3,0,3.2,'#40535b');
  }
  if(t.weapon==='rail'||t.weapon==='phase'){
    const tint=t.weapon==='rail'?'#a7e7ff':'#f1c0ff';
    for(const y of [-2.1,2.1]){
      c.fillStyle='#24373f';c.fillRect(4.3,y-1.15,10.9,2.3);
      c.fillStyle='#a7b1b1';c.fillRect(4.6,y-.8,10.2,1.5);
      c.fillStyle=tint;c.fillRect(7,y-.51,4.9,.8);
    }
  }
}
export function tankSprite(t) {
  const color=/^#[a-f\d]{6}$/i.test(t.color)?t.color:'#e4ae56';
  const barrel=/^#[a-f\d]{6}$/i.test(t.barrel)?t.barrel:color;
  const key=[Boolean(hull),color,barrel,t.skin,t.weapon==='rail'||t.weapon==='phase'?t.weapon:'shell'].join('.');
  if(sprites.has(key))return sprites.get(key);
  const size=40,res=5,canvas=document.createElement('canvas');
  canvas.width=size*res;canvas.height=size*res;
  const c=canvas.getContext('2d');c.setTransform(res,0,0,res,size*res/2,size*res/2);
  armor(c,{...t,color,barrel});
  if(sprites.size>=96)sprites.delete(sprites.keys().next().value);
  sprites.set(key,canvas);return canvas;
}
