// 钢包边的预制护栏。平面和跟车视角共用面板分段、颜色、顶盖材质和固定件。
const skins = new Map();
const width = 192, capHeight = 36, sideHeight = 32;

function noise(x,y,seed) {
  let h=Math.imul(x+17,374761393)+Math.imul(y+seed,668265263);
  h=Math.imul(h^(h>>>13),1274126177);
  return ((h^(h>>>16))>>>0)/4294967296;
}
function surface(w,h) {
  const canvas=document.createElement('canvas');
  canvas.width=w;canvas.height=h;
  return canvas;
}
function hex(c,x,y,r,fill) {
  c.fillStyle=fill;c.beginPath();
  for(let n=0;n<6;n++) {
    const a=(n+.5)*Math.PI/3,px=x+Math.cos(a)*r,py=y+Math.sin(a)*r;
    if(n)c.lineTo(px,py);else c.moveTo(px,py);
  }
  c.closePath();c.fill();
}
function fastener(c,x,y,r) {
  c.fillStyle='#434441';c.beginPath();c.arc(x+.3,y+.7,r*1.26,0,Math.PI*2);c.fill();
  hex(c,x,y,r,'#b0ae9c');hex(c,x,y+.5,r*.69,'#65675d');
  c.fillStyle='#3f443f';c.fillRect(x-r*.46,y-.4,r*.92,.8);
}
function material(c,w,h,seed,base,side) {
  const img=c.createImageData(w,h);
  for(let y=0;y<h;y++)for(let x=0;x<w;x++) {
    const grain=(noise(x,y,seed)-.52)*15;
    const oxidized=Math.sin(x*.064+seed)*2+Math.sin(x*.11+y*.22+seed)*1.8;
    const edge=side ? 6-24*(y/h)**1.8 : 7-10*(Math.abs(y/h-.44)*2)**1.6;
    const l=grain+oxidized+edge;
    const i=(y*w+x)*4;
    img.data[i]=base[0]+l;img.data[i+1]=base[1]+l;img.data[i+2]=base[2]+l;
    img.data[i+3]=255;
  }
  c.putImageData(img,0,0);
}
function ironBand(c,x,y,w,h) {
  const g=c.createLinearGradient(0,y,0,y+h);
  for(const [at,color] of [[0,'#a7aba2'],[.17,'#797f78'],[.61,'#485652'],[1,'#293934']])g.addColorStop(at,color);
  c.fillStyle=g;c.fillRect(x,y,w,h);
}
function createSkin(seed) {
  const cap=surface(width,capHeight), side=surface(width,sideHeight);
  const c=cap.getContext('2d'),s=side.getContext('2d');
  material(c,width,capHeight,seed,[125+seed%3*4,130+seed%3*2,118],false);
  ironBand(c,0,0,width,4.5);ironBand(c,0,capHeight-4.5,width,4.5);
  c.fillStyle='#292f2c';c.fillRect(0,4.2,width,1.1);c.fillRect(0,31.5,width,1);
  for(const x of [5,172]){
    c.fillStyle='#494943';c.fillRect(x+1,4,15,28);
    const band=c.createLinearGradient(x,0,x+15,0);
    band.addColorStop(0,'#b6ad90');band.addColorStop(.15,'#888b7d');band.addColorStop(1,'#697269');
    c.fillStyle=band;c.fillRect(x,3,14,28);
    fastener(c,x+7,8,2.8);fastener(c,x+7,26,2.8);
  }
  // 收口缝、油污、装卸刮痕固定在模块自身，不随镜头跳动。
  c.fillStyle='#4c524d';c.fillRect(24,7,1.15,21);c.fillRect(166,7,1.15,21);
  c.fillStyle='#b5b6a37d';c.fillRect(25.1,7,.7,20);c.fillRect(167.1,7,.7,20);
  for(let n=0;n<31;n++) {
    const x=28+noise(n,3,seed)*134,y=5+noise(n,7,seed)*25;
    c.fillStyle=n%4?'#d4c7a957':'#4c402d55';
    c.fillRect(x,y,1.3+noise(n,13,seed)*5,.65+noise(n,17,seed)*1.25);
  }
  if(seed%3===0) {
    c.save();c.beginPath();c.rect(46,6,53,24);c.clip();
    c.fillStyle='#ba884d';c.fillRect(46,6,53,24);
    for(let x=28;x<108;x+=18) {
      c.fillStyle='#454c45';c.beginPath();c.moveTo(x,30);c.lineTo(x+8,30);
      c.lineTo(x+25,6);c.lineTo(x+17,6);c.fill();
    }
    for(let n=0;n<64;n++) {
      c.fillStyle=n%4?'#77796a':'#adab97';
      c.fillRect(44+noise(n,4,seed)*55,6+noise(n,6,seed)*25,noise(n,9,seed)*4+.7,1.2);
    }
    c.restore();
  }
  material(s,width,sideHeight,seed+15,[109,102+seed%3,86+seed%4],true);
  for(let n=0;n<32;n++){
    const x=noise(n,12,seed)*width,len=noise(n,17,seed)*17;
    s.fillStyle='#413b2726';s.fillRect(x,2,1.2+noise(n,4,seed)*2.6,len);
  }
  s.fillStyle='#43504a';s.fillRect(0,0,width,3);s.fillRect(0,26,width,6);
  for(const x of [6,172]){
    s.fillStyle='#35423d';s.fillRect(x,1,14,27);
    s.fillStyle='#6f7364';s.fillRect(x+1,2,9,22);
    fastener(s,x+6,15,2.4);
  }
  for(const x of [39,132]){
    s.fillStyle='#3c423c';s.fillRect(x,12,17,3);
    s.fillStyle='#8b8673';s.fillRect(x,15,16,1);
  }
  return {cap,side};
}
export function wallSkin(index) {
  const seed=index%9;
  if(!skins.has(seed))skins.set(seed,createSkin(seed));
  return skins.get(seed);
}
export function buildWallModels(maze) {
  const pieces=[],joints=new Map();
  for(const w of maze.walls) {
    const dx=w.x2-w.x1,dy=w.y2-w.y1,length=Math.hypot(dx,dy);
    if(!length)continue;
    for(const [x,y] of [[w.x1,w.y1],[w.x2,w.y2]])joints.set(x+','+y,{type:'joint',x,y,half:3.55,angle:0});
    const count=Math.max(1,Math.ceil(length/32));
    for(let i=0;i<count;i++){
      const start=i*length/count+(i===0?3.0:0),end=(i+1)*length/count-(i===count-1?3.0:0);
      if(end<=start)continue;
      const t=(start+end)/(2*length);
      pieces.push({type:'wall',x:w.x1+dx*t,y:w.y1+dy*t,angle:Math.atan2(dy,dx),half:(end-start)/2,index:pieces.length});
    }
  }
  return pieces.concat([...joints.values()]);
}
export function bakeWallShadows(c,maze) {
  const path=new Path2D();
  for(const w of maze.walls){path.moveTo(w.x1,w.y1);path.lineTo(w.x2,w.y2);}
  c.save();c.lineJoin='round';c.lineCap='square';
  // 一次烘焙整个掩体网的环境遮蔽、半影和接触阴影，交接处没有重复黑块。
  for(const [dx,dy,weight,color] of [[0,0,11.5,'#302b212e'],[2.1,3.6,9.5,'#19212636'],[1.5,2.8,7.6,'#111b204d'],[.7,1,7.2,'#111c2296']]){
    c.save();c.translate(dx,dy);c.lineWidth=weight;c.strokeStyle=color;c.stroke(path);c.restore();
  }
  c.restore();
}
export function paintPlanWalls(c,maze) {
  bakeWallShadows(c,maze);
  for(const w of buildWallModels(maze)){
    c.save();c.translate(w.x,w.y);c.rotate(w.angle);
    if(w.type==='wall') {
      const h=w.half,tex=wallSkin(w.index);
      c.fillStyle='#31403d';c.fillRect(-h,-3.15,h*2,6.9);
      c.drawImage(tex.side,-h,1.65,h*2,2.05);
      c.drawImage(tex.cap,-h,-3.1,h*2,5.6);
      c.fillStyle='#c4baa27d';c.fillRect(-h,-3.12,h*2,.37);
    } else {
      c.fillStyle='#33413d';c.fillRect(-3.55,-3.5,7.1,7.1);
      c.fillStyle='#949486';c.fillRect(-3.05,-3.1,6.1,6.1);
      c.fillStyle='#667267';c.fillRect(-2.5,-2.55,5,5);
      fastener(c,0,0,1.4);
    }
    c.restore();
  }
}
