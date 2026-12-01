// 维修厂地坪完全烘焙到世界坐标。转向、暂停和回放会使用同一层纹理与磨损。
const textures=new WeakMap();
function noise(x,y,seed=0){
  let h=Math.imul(x+11,374761393)+Math.imul(y+seed,668265263);
  h=Math.imul(h^(h>>>13),1274126177);
  return ((h^(h>>>16))>>>0)/4294967296;
}
function line(c,x1,y1,x2,y2,color,width) {
  c.beginPath();c.moveTo(x1,y1);c.lineTo(x2,y2);c.strokeStyle=color;c.lineWidth=width;c.stroke();
}
function outline(c,x,y,w,h,r,fill) {
  c.beginPath();c.moveTo(x+r,y);c.lineTo(x+w-r,y);c.lineTo(x+w,y+r);
  c.lineTo(x+w,y+h-r);c.lineTo(x+w-r,y+h);c.lineTo(x+r,y+h);
  c.lineTo(x,y+h-r);c.lineTo(x,y+r);c.closePath();c.fillStyle=fill;c.fill();
}
function circle(c,x,y,r,color) {
  c.fillStyle=color;c.beginPath();c.arc(x,y,r,0,2*Math.PI);c.fill();
}
function radial(c,x,y,r,inner,outer) {
  const g=c.createRadialGradient(x,y,0,x,y,r);g.addColorStop(0,inner);g.addColorStop(1,outer);
  c.fillStyle=g;c.fillRect(x-r,y-r,r*2,r*2);
}
function seamlessTexture(image) {
  if(textures.has(image))return textures.get(image);
  const size=512,tile=document.createElement('canvas');tile.width=tile.height=size*2;
  const c=tile.getContext('2d');c.imageSmoothingQuality='high';
  // 相邻样本用镜像边连接；摄像机掠过图块边界时不会出现明暗接缝。
  for(let y=0;y<2;y++)for(let x=0;x<2;x++){
    c.save();c.translate(x?size*2:0,y?size*2:0);c.scale(x?-1:1,y?-1:1);
    c.drawImage(image,0,0,size,size);c.restore();
  }
  textures.set(image,tile);return tile;
}
function material(c,m,texture) {
  const {width:w,height:h}=m;
  const base=c.createLinearGradient(0,0,w,h);
  base.addColorStop(0,'#48565a');base.addColorStop(.5,'#454c4b');base.addColorStop(1,'#384348');
  c.fillStyle=base;c.fillRect(0,0,w,h);
  if(texture) {
    const tile=seamlessTexture(texture);
    c.save();c.scale(.31,.31);c.globalAlpha=.56;
    c.fillStyle=c.createPattern(tile,'repeat');c.fillRect(0,0,w/.31,h/.31);
    c.restore();
  }
  // 成对的主伸缩缝和零散填缝区跨越格位，不会把整片场地变成等大的方砖。
  const slabW=m.cell*1.58,slabH=m.cell*.9;
  for(let row=0;row*slabH<h;row++)for(let col=-1;(col-.5)*slabW<w;col++) {
    const x=(col+(row%2)*.5)*slabW,y=row*slabH,v=noise(col,row,12);
    c.fillStyle=v>.55?'rgba(214,192,150,.036)':'rgba(23,40,49,.07)';
    c.fillRect(x,y,slabW,slabH);
    const shadow=row%3===0?'#252b2b90':'#2c323365';
    line(c,x,y,x+slabW,y,shadow,row%3===0?.82:.58);
    line(c,x,y,x,y+slabH,'#282e3069',.66);
    line(c,x+.7,y+.7,x+slabW-1,y+.7,'#c7c1a84d',.48);
    if(v<.22) {
      const at=x+slabW*(.2+noise(row,col,23)*.55);
      c.beginPath();c.moveTo(at-6,y+.55);c.lineTo(at-2,y+1.3);c.lineTo(at-1,y+2.5);
      c.lineTo(at+.5,y+1.6);c.lineTo(at+4,y+1.2);c.lineTo(at+8,y+.45);c.fillStyle='#3b3a335e';c.fill();
    }
  }
}
function paintedEdge(c,x,y,length,horizontal,seed) {
  c.save();c.translate(x,y);if(!horizontal)c.rotate(Math.PI/2);
  // 工位边漆在轮迹经过处成块露出旧漆，不用虚线箭头与弹路争夺注意力。
  let at=1;
  for(let i=0;at<length;i++) {
    const span=Math.min(length-at,6+noise(i,15,seed)*23);
    c.fillStyle=i%3?'#b7a77b68':'#a1957375';
    c.fillRect(at,0,span,1.3);
    for(let n=0;n<5;n++) {
      c.fillStyle='#5b61594f';
      c.fillRect(at+span*noise(i,n,seed),noise(i+9,n,seed)*.85,.7+noise(n,i,34)*1.4,.5);
    }
    at+=span+.6+noise(i,11,seed)*1.9;
  }
  c.restore();
}
function toolingBay(c,x,y,w,h,seed,texture) {
  c.save();c.translate(x,y);
  const steel=c.createLinearGradient(0,0,w,h);
  steel.addColorStop(0,'#43595a');steel.addColorStop(.4,'#4a6260');steel.addColorStop(.8,'#3e5356');steel.addColorStop(1,'#435353');
  c.fillStyle=steel;c.fillRect(0,0,w,h);
  if(texture){
    c.save();c.beginPath();c.rect(0,0,w,h);c.clip();c.scale(.23,.23);
    c.globalCompositeOperation='soft-light';c.globalAlpha=.82;
    c.fillStyle=c.createPattern(seamlessTexture(texture),'repeat');c.fillRect(0,0,w/.23,h/.23);c.restore();
  }
  const pieces=Math.max(2,Math.round(w/43));
  for(let i=0;i<=pieces;i++){
    const u=w*i/pieces;
    line(c,u,0,u,h,'#222e31a6',1.1);line(c,u+.7,0,u+.7,h,'#97a9a147',.55);
    for(const v of [3,h-3]){
      if(i===pieces)continue;
      for(const d of [3,w/pieces-3]){
        circle(c,u+d,v,.67,'#253637');circle(c,u+d-.12,v-.15,.3,'#8f9c8e');
      }
    }
  }
  // 运载小车的两条齐平槽轨，横向拼缝和接缝油痕连续贯穿工位。
  for(const v of [h*.31,h*.71]){
    c.fillStyle='#273738';c.fillRect(1,v-1.55,w-2,3);
    c.fillStyle='#839089';c.fillRect(1,v-1.55,w-2,.72);
    c.fillStyle='#6b756e';c.fillRect(1,v+1.05,w-2,.49);
  }
  line(c,0,0,w,0,'#243439',1.15);line(c,0,h,w,h,'#293b3a',1.05);
  paintedEdge(c,1,-3.1,w-2,true,seed);paintedEdge(c,1,h+2.1,w-2,true,seed+6);
  for(let i=0;i<2;i++){
    const px=w*(.22+i*.53),py=h*.51;
    outline(c,px-8,py-2.6,16,5.2,1.4,'#75847a');outline(c,px-7.5,py-2.1,15,4.1,1.1,'#273739');
    for(let u=-5;u<6;u+=2.6)line(c,px+u,py-1.7,px+u-.6,py+1.5,'#62736b',.78);
  }
  c.restore();
}
function workshop(c,m,texture) {
  const {width:w,height:h,cell}=m;
  // 工位成组布置，在迷宫两端形成容易辨认的方位标，不向通道内添加实体。
  const bx=Math.min(w*.40,cell*2.8),bh=Math.min(h*.18,cell*.89);
  const x1=w*.08,y1=h*.67,x2=w*.56,y2=h*.18;
  toolingBay(c,x1,y1,bx,bh,21,texture);toolingBay(c,x2,y2,bx,bh,58,texture);
  return (x,y)=>[[x1,y1],[x2,y2]].some(([bx0,by0])=>
    x>bx0-17 && x<bx0+bx+17 && y>by0-14 && y<by0+bh+14);
}
// 检修坑和舱盖均为齐平地件。叶片的明暗与边框阴影区分凹槽和可碰撞矮墙。
function serviceGrate(c,x,y,angle,seed) {
  c.save();c.translate(x,y);c.rotate(angle);
  radial(c,0,0,25,'#19262a48','#19262a00');
  outline(c,-18.5,-8.3,37,16.6,2.6,'#353b38');
  outline(c,-18.0,-8.1,36,16,2.1,'#929588');
  outline(c,-17.2,-7.4,34.4,14.8,1.6,'#525e5d');
  outline(c,-14.4,-5.8,28.8,11.6,.8,'#202a2b');
  c.save();c.beginPath();c.rect(-14,-5.7,28,11.4);c.clip();
  for(let i=-18;i<16;i+=3.8) {
    line(c,i,-6,i+3.4,6,'#434c47',2.45);
    line(c,i-.7,-5.3,i+2.6,5.2,'#879080',.65);
  }
  c.restore();line(c,-14,-5.4,14,-5.4,'#171f20',.8);
  for(const u of [-16,16])for(const v of [-5,5]){
    circle(c,u,v,.65,'#283432');circle(c,u-.12,v-.18,.31,'#adb1a0');
  }
  if(seed>.5) {
    c.fillStyle='#a38b626e';c.fillRect(-11,6.6,7,.65);
  }
  c.restore();
}
function cover(c,x,y,seed) {
  c.save();c.translate(x,y);
  radial(c,0,0,15,'#28302b51','#28302b00');
  circle(c,0,0,6.9,'#373e3c');circle(c,-.15,-.32,6.45,'#8b9285');circle(c,0,0,5.85,'#434e4b');
  c.save();c.rotate(seed*4);
  for(let i=-3;i<=3;i++) {
    const half=Math.sqrt(25-i*i*1.8);
    line(c,-half,i*1.35,half,i*1.35,'#6b7469',.48);
  }
  for(const u of [-3.5,3.5]){
    line(c,u,-1.25,u,1.25,'#222d2a',1.35);
    line(c,u+.55,-1.1,u+.55,1.1,'#9a9c87',.38);
  }
  c.restore();c.restore();
}
function wearPaint(c,x,y,angle,seed) {
  c.save();c.translate(x,y);c.rotate(angle);
  const grey='#cdc2a357',ochre='#c295548c';
  // 喷涂边框有细小磨断，避开瞄准线使用的连续点划样式。
  for(const v of [-10,10]){
    line(c,-16,v,-8,v,grey,1.2);line(c,-16,v,-16,v-Math.sign(v)*4,grey,1.2);
    line(c,16,v,10,v,grey,1.1);line(c,16,v,16,v-Math.sign(v)*4,grey,1.1);
  }
  for(let i=0;i<3;i++){
    const u=-13+i*4;
    c.fillStyle=ochre;c.beginPath();c.moveTo(u,4.4);c.lineTo(u+1.65,4.4);
    c.lineTo(u+5.3,-4.4);c.lineTo(u+3.65,-4.4);c.closePath();c.fill();
  }
  c.fillStyle='#676b5a';for(let n=0;n<38;n++)
    c.fillRect(-17+noise(n,9,seed)*35,-11+noise(n,12,seed)*22,.5+noise(n,13,seed)*1.3,.4);
  c.restore();
}
function openEdges(m) {
  const closed=new Set(),cell=m.cell;
  for(const w of m.walls) {
    const horizontal=w.y1===w.y2, start=(horizontal?Math.min(w.x1,w.x2):Math.min(w.y1,w.y2))/cell;
    const end=(horizontal?Math.max(w.x1,w.x2):Math.max(w.y1,w.y2))/cell;
    for(let n=Math.floor(start);n<end;n++)
      closed.add(horizontal?'h/'+n+'/'+Math.round(w.y1/cell):'v/'+Math.round(w.x1/cell)+'/'+n);
  }
  return closed;
}
function treadWear(c,m,row,col,closed) {
  const cell=m.cell,x=(col+.5)*cell,y=(row+.5)*cell,dirs=[];
  if(!closed.has('h/'+col+'/'+row))dirs.push([0,-1]);
  if(!closed.has('h/'+col+'/'+(row+1)))dirs.push([0,1]);
  if(!closed.has('v/'+col+'/'+row))dirs.push([-1,0]);
  if(!closed.has('v/'+(col+1)+'/'+row))dirs.push([1,0]);
  if(dirs.length<2)return;
  const a=dirs[0],b=dirs[1+Math.floor(noise(row,col,14)*(dirs.length-1))];
  for(let i=0;i<=22;i++){
    const t=i/22,u=1-t,dx=-u*a[0]+t*b[0],dy=-u*a[1]+t*b[1],len=Math.hypot(dx,dy);
    if(!len)continue;
    const px=x+cell*.53*(u*u*a[0]+t*t*b[0]),py=y+cell*.53*(u*u*a[1]+t*t*b[1]);
    const nx=-dy/len,ny=dx/len;
    for(const side of [-1,1]) {
      const fade=Math.sin(t*Math.PI)*(.04+.14*noise(i,row,31+col));
      c.strokeStyle='rgba(30,33,29,'+fade+')';c.lineWidth=.82+noise(i,col,row)*.6;
      c.beginPath();c.moveTo(px+nx*(side*7.5-1.25),py+ny*(side*7.5-1.25));
      c.lineTo(px+nx*(side*7.5+1.25),py+ny*(side*7.5+1.25));c.stroke();
    }
  }
}
function skylights(c,m) {
  const {width:w,height:h,cell}=m;
  // 高侧窗的光斑与桁架半影按整个厂房连续落在地坪，不随每片面板重复。
  c.save();c.transform(1,0,-.32,1,0,0);
  for(let x=-cell;x<w+h*.32;x+=cell*3.9) {
    const g=c.createLinearGradient(x,0,x+cell*3.9,0);
    for(const [p,color] of [[0,'#21323825'],[.14,'#25363e33'],[.19,'#24343b13'],[.27,'#d6ba7d12'],
      [.31,'#efd5a31c'],[.46,'#efddab22'],[.515,'#66706b0d'],[.54,'#d6cca316'],[.73,'#b5c2af0b'],[1,'#21323825']])g.addColorStop(p,color);
    c.fillStyle=g;c.fillRect(x,0,cell*3.9,h);
  }
  c.restore();
  radial(c,w*.12,h*.15,Math.max(w,h)*.55,'#a2c7cc1a','#a2c7cc00');
  radial(c,w*.78,h*.86,Math.max(w,h)*.52,'#cda56b24','#cda56b00');
}
export function foundryFloor(c,m,texture) {
  c.save();c.beginPath();c.rect(0,0,m.width,m.height);c.clip();
  material(c,m,texture);
  const inBay=workshop(c,m,texture);
  const closed=openEdges(m);
  for(let row=0;row<m.rows;row++)for(let col=0;col<m.cols;col++) {
    const x=(col+.5)*m.cell,y=(row+.5)*m.cell,k=noise(col,row,23);
    if(!inBay(x,y)) {
      if(k<.075)serviceGrate(c,x+4,y-7,(col+row)%2*Math.PI/2,k);
      else if(k<.14)cover(c,x+10,y+8,k);
      else if(k>.925)wearPaint(c,x,y,(col+row)%2*Math.PI/2,col+row*17);
    }
    if(noise(col,row,57)<.30)treadWear(c,m,row,col,closed);
  }
  skylights(c,m);
  c.restore();
}
