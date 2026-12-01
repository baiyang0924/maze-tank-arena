import {drawChase} from './board-chase.js';
import {chaseLens, project, shotHeight} from './chase-camera.js';
import {projectiles} from './board-fx.js';
import {artworkReady, textureReady} from './board-art.js';

// 大厅取景于一个固定的检修工位。车身、地面和低墙直接调用实战渲染器。
const maze={cols:5,rows:5,cell:64,width:320,height:320,
  walls:[[0,0,320,0],[320,0,320,320],[0,320,320,320],[0,0,0,320],
    [192,96,192,160],[192,96,256,96],[64,192,128,192],[64,128,64,192],[192,224,320,224]]
    .map(([x1,y1,x2,y2])=>({x1,y1,x2,y2}))};
const tanks=[
  {id:'lead',x:146,y:166,angle:-.47,skin:'heavy',color:'#c69851',barrel:'#aaa485'},
  {id:'scout',x:189,y:200,angle:-2.57,skin:'scout',color:'#729fa6',barrel:'#a4b1a8'},
  {id:'wing',x:155,y:103,angle:1.74,skin:'classic',color:'#a46d58',barrel:'#b49a7e'}
].map(t=>({...t,alive:true}));
const scene={maze,tanks,tick:0,seed:'workshop',round:1};
const roles=new Map();
const routeReady=import('../engine/shot-path.mjs').then(({traceShell})=>{
  const points=traceShell(maze,tanks[0],{bulletSpeed:78,bulletLife:1.85,maxBounces:2});
  return points.slice(1).map((end,i)=>{
    const start=points[i],dx=end.x-start.x,dy=end.y-start.y;
    return {start,dx,dy,length:Math.hypot(dx,dy)};
  });
}).catch(()=>[]);

export function mountPreview(canvas) {
  const context=canvas.getContext('2d');
  const still=document.createElement('canvas'),paint=still.getContext('2d');
  let lens,route=[],time=.2,last=0,frameId=0,alive=true,hadTexture=false;
  let paused=matchMedia('(prefers-reduced-motion: reduce)').matches;

  function draw() {
    if(!alive)return;
    const {width,height}=canvas.getBoundingClientRect();
    if(width<=0 || height<=0)return;
    const dpr=Math.min(devicePixelRatio||1,2);
    const w=Math.max(1,Math.round(width*dpr)),h=Math.max(1,Math.round(height*dpr));
    if(!lens || w!==still.width || h!==still.height || hadTexture!==textureReady()) {
      canvas.width=still.width=w;canvas.height=still.height=h;
      lens=chaseLens({x:158,y:158,angle:-.96},width,height,maze);
      lens.f=Math.min(height*2.55,width*1.50);lens.cy=height*.51;
      drawChase(still,paint,scene,roles,false,{lens},width,height);
      hadTexture=textureReady();
    }
    context.setTransform(1,0,0,1,0,0);context.drawImage(still,0,0);
    let distance=(time%2.65)*78;
    for(const leg of route) {
      if(distance>leg.length){distance-=leg.length;continue;}
      if(leg.length<=0)continue;
      const u=distance/leg.length,x=leg.start.x+leg.dx*u,y=leg.start.y+leg.dy*u;
      const p=project(lens,x,y,shotHeight),q=project(lens,x+leg.dx/leg.length,y+leg.dy/leg.length,shotHeight);
      if(!p || !q)break;
      context.save();context.scale(w/width,h/height);context.translate(p.x,p.y);context.scale(p.scale,p.scale);
      projectiles(context,{tick:time*30,bullets:[{id:1,kind:'shell',x:0,y:0,vx:q.x-p.x,vy:q.y-p.y}]},p.scale,true);
      context.restore();break;
    }
  }
  function animate(now) {
    if(!alive || paused)return;
    if(now-last>=32) {
      time+=Math.min((now-last)/1000,.1);last=now;draw();
    }
    frameId=requestAnimationFrame(animate);
  }
  const resize=new ResizeObserver(draw);
  resize.observe(canvas);draw();artworkReady.then(draw);routeReady.then(value=>{route=value;draw();});
  if(!paused)frameId=requestAnimationFrame(animate);
  return {
    get paused(){return paused;},
    toggle(){
      paused=!paused;
      if(paused)cancelAnimationFrame(frameId);
      else {last=performance.now();frameId=requestAnimationFrame(animate);}
      return paused;
    },
    destroy(){alive=false;cancelAnimationFrame(frameId);resize.disconnect();}
  };
}
