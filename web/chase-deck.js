import {paintDeck, textureReady} from './board-art.js';
import {bakeWallShadows} from './foundry-wall.js';

const pad = 166;
const density = 1.6;
const surfaces = new WeakMap();
const buffers = new WeakMap();

function apron(c, maze) {
  const {width, height, cell} = maze;
  c.fillStyle='#263237';c.fillRect(-pad,-pad,width+2*pad,height+2*pad);
  for(let x=-cell*3;x<=width+pad;x+=cell)for(let y=-cell*3;y<=height+pad;y+=cell) {
    if(x>=0 && x<width && y>=0 && y<height)continue;
    c.fillStyle=((x+y)/cell)%2?'#273439':'#29363b';
    c.fillRect(x+.6,y+.6,cell-1.2,cell-1.2);
    c.fillStyle='#354246';
    c.fillRect(x+3,y+2,cell-6,.55);
    c.fillStyle='#202c32';
    for(const offset of [9,cell-9])c.fillRect(x+offset,y+6,.9,cell-12);
  }
  const side=(x,y,angle,length)=>{
    c.save();c.translate(x,y);c.rotate(angle);
    // 场外检修沟按完整产线铺设：粗管、回流管、跨接板和承托梁都埋在护栏之外。
    c.fillStyle='#152127';c.fillRect(0,-26,length,20);
    for(const [at,r,colors] of [[-20,2.45,['#3c4139','#929383','#696f5e','#353e36']],
      [-13.2,1.65,['#353d3c','#8b7860','#705640','#342e29']]]) {
      const g=c.createLinearGradient(0,at-r,0,at+r);
      g.addColorStop(0,colors[0]);g.addColorStop(.24,colors[1]);g.addColorStop(.55,colors[2]);g.addColorStop(1,colors[3]);
      c.fillStyle=g;c.fillRect(0,at-r,length,r*2);
      for(let i=16;i<length;i+=42){
        c.fillStyle='#343e3c';c.fillRect(i-1,at-r-.25,3.5,r*2+.65);
        c.fillStyle='#7c8275';c.fillRect(i-.6,at-r-.25,.85,r*2+.3);
      }
    }
    for(let i=3;i<length;i+=cell) {
      c.fillStyle='#404e4d';c.fillRect(i,-26,4.6,20);
      c.fillStyle='#879389';c.fillRect(i-.2,-25.7,.95,19.2);
      const cover=Math.min(cell*.43,length-i);
      c.fillStyle='#4b5754';c.fillRect(i+4,-25,cover,17.6);
      c.fillStyle='#303d3e';c.fillRect(i+5,-23,cover-2,13.3);
      for(let j=5;j<cover;j+=3.8){
        c.fillStyle='#647269';c.fillRect(i+j,-22.8,1.28,12.7);
      }
      for(let j=6;j<24 && i+j+3<length;j+=5.4) {
        c.fillStyle='#9d8157';c.beginPath();c.moveTo(i+j,-31);c.lineTo(i+j+2.45,-31);
        c.lineTo(i+j+5,-35);c.lineTo(i+j+2.55,-35);c.closePath();c.fill();
      }
    }
    c.fillStyle='#839087';c.fillRect(0,-26.8,length,.95);
    c.fillStyle='#566361';c.fillRect(0,-6.5,length,1.25);
    c.restore();
  };
  side(0,0,0,width);side(width,0,Math.PI/2,height);
  side(width,height,Math.PI,width);side(0,height,-Math.PI/2,height);
}
function bake(maze) {
  const canvas=document.createElement('canvas');
  canvas.width=Math.ceil((maze.width+pad*2)*density);
  canvas.height=Math.ceil((maze.height+pad*2)*density);
  const c=canvas.getContext('2d',{willReadFrequently:true});
  c.setTransform(density,0,0,density,pad*density,pad*density);
  apron(c,maze);paintDeck(c,maze);
  bakeWallShadows(c,maze);
  const img=c.getImageData(0,0,canvas.width,canvas.height);
  return {width:canvas.width,height:canvas.height,texels:new Uint32Array(img.data.buffer)};
}
// 在纹素三角形内按面积混色。水泥颗粒与格栅随相机移动平滑过渡，每点只需三次读取。
function filtered(a,b,c,u,v) {
  const w=256-u-v;
  const rb=(((a&0xff00ff)*w+(b&0xff00ff)*u+(c&0xff00ff)*v)>>>8)&0xff00ff;
  const g=(((a&0xff00)*w+(b&0xff00)*u+(c&0xff00)*v)>>>8)&0xff00;
  return 0xff000000|rb|g;
}

// 逆投影每条水平扫描线，每行只需一次透视除法。纹理缓冲固定上限，所有实体仍按屏幕原分辨率绘制。
export function chaseDeck(context,canvas,lens,maze,geometry) {
  const textured=textureReady();
  let cached=surfaces.get(canvas);
  if(!cached || cached.geometry!==geometry || cached.textured!==textured) {
    cached={geometry,textured,atlas:bake(maze)};
    surfaces.set(canvas,cached);
  }
  const {width,height}=lens;
  const renderScale=Math.min(.94,860/width,540/height);
  const w=Math.max(1,Math.round(width*renderScale)),h=Math.max(1,Math.round(height*renderScale));
  let buffer=buffers.get(canvas);
  if(!buffer || buffer.width!==w || buffer.height!==h){
    const layer=document.createElement('canvas');layer.width=w;layer.height=h;
    const c=layer.getContext('2d');
    const image=c.createImageData(w,h);
    buffer={width:w,height:h,layer,c,image,output:new Uint32Array(image.data.buffer)};
    buffers.set(canvas,buffer);
  }
  // 车辆静止、只剩弹体运动时重复使用地坪投影，武器和车辆仍在各自的动态层逐帧绘制。
  const last=buffer.lens;
  if(buffer.atlas===cached.atlas && last && last.x===lens.x && last.y===lens.y && last.cos===lens.cos &&
      last.sin===lens.sin && last.cx===lens.cx && last.cy===lens.cy && last.f===lens.f &&
      last.width===width && last.height===height) {
    context.drawImage(buffer.layer,0,0,width,height);
    return;
  }
  buffer.lens=lens;buffer.atlas=cached.atlas;
  const atlas=cached.atlas, pixels=atlas.texels, out=buffer.output, stride=atlas.width;
  const {cx,cy,f,distance,cos,sin,sinTilt,cosTilt}=lens;
  const sky=0xff302922;
  let index=0;
  for(let y=0;y<h;y++) {
    const v=cy-(y+.5)*height/h, denominator=f*sinTilt-v*cosTilt;
    if(denominator<=0){out.fill(sky,index,index+w);index+=w;continue;}
    const ahead=v*distance/denominator, worldScale=(distance+ahead*cosTilt)/f;
    const side=(.5*width/w-cx)*worldScale, step=width/w*worldScale*density;
    let tx=(lens.x+ahead*cos-side*sin+pad)*density;
    let ty=(lens.y+ahead*sin+side*cos+pad)*density;
    const sx=-sin*step,sy=cos*step;
    for(let x=0;x<w;x++,tx+=sx,ty+=sy) {
      if(tx<0 || ty<0 || tx>=stride-1 || ty>=atlas.height-1){out[index++]=sky;continue;}
      const ix=tx|0,iy=ty|0,i=iy*stride+ix;
      const u=(tx-ix)*256|0,v=(ty-iy)*256|0;
      const b=pixels[i+1],c=pixels[i+stride];
      out[index++]=u+v<=256 ? filtered(pixels[i],b,c,u,v) : filtered(pixels[i+stride+1],b,c,256-v,256-u);
    }
  }
  buffer.c.putImageData(buffer.image,0,0);
  context.drawImage(buffer.layer,0,0,width,height);
}
