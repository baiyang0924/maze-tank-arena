import {paintDeck, textureReady} from './board-art.js';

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
    c.fillStyle='#17242a';c.fillRect(0,-15,length,12);
    c.fillStyle='#465457';c.fillRect(0,-16,length,1.1);
    c.fillStyle='#826f50';c.fillRect(0,-19,length,1.1);
    for(let i=5;i<length;i+=8) {
      c.fillStyle='#3d4a4d';c.fillRect(i,-13,2.5,7);
      if((i-5)%64<23) {
        c.fillStyle='#a58a56';c.beginPath();c.moveTo(i,-24);c.lineTo(i+2,-24);
        c.lineTo(i+5,-29);c.lineTo(i+3,-29);c.closePath();c.fill();
      }
    }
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
  const path=new Path2D();
  for(const w of maze.walls){path.moveTo(w.x1,w.y1);path.lineTo(w.x2,w.y2);}
  c.translate(2,3);c.lineWidth=7.5;c.lineCap='square';c.strokeStyle='#111c226e';c.stroke(path);
  c.translate(-.8,-1.2);c.lineWidth=6;c.strokeStyle='#111b207f';c.stroke(path);
  const img=c.getImageData(0,0,canvas.width,canvas.height);
  return {width:canvas.width,height:canvas.height,texels:new Uint32Array(img.data.buffer)};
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
  const renderScale=Math.min(.95,880/width,550/height);
  const w=Math.max(1,Math.round(width*renderScale)),h=Math.max(1,Math.round(height*renderScale));
  let buffer=buffers.get(canvas);
  if(!buffer || buffer.width!==w || buffer.height!==h){
    const layer=document.createElement('canvas');layer.width=w;layer.height=h;
    const c=layer.getContext('2d');
    const image=c.createImageData(w,h);
    buffer={width:w,height:h,layer,c,image,output:new Uint32Array(image.data.buffer)};
    buffers.set(canvas,buffer);
  }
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
      out[index++]=tx>=0&&ty>=0&&tx<stride&&ty<atlas.height?pixels[(ty|0)*stride+(tx|0)]:sky;
    }
  }
  buffer.c.putImageData(buffer.image,0,0);
  context.drawImage(buffer.layer,0,0,width,height);
}
