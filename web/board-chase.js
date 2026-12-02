import {chaseLens, chasePose, clipLine, eyePoint, project, shotHeight} from './chase-camera.js';
import {chaseDeck} from './chase-deck.js';
import {buildWallModels, tankModel, wallModel} from './chase-models.js';
import {drops, projectiles, guidance, battleFlashes} from './board-fx.js';
import {drawShellGuide} from './shell-assist.js';
import {drawZoneFloor} from './zone-view.js';

const scenery=new WeakMap();
const beam=kind=>kind==='rail'||kind==='phase';

function world(canvas,maze) {
  let saved=scenery.get(canvas);
  if(saved?.maze===maze)return saved;
  // 房间每次推送都会反序列化出一个新迷宫，几何相同就继续复用同一组面和材质。
  const key=JSON.stringify([maze.width,maze.height,maze.cols,maze.rows,maze.cell,maze.walls]);
  if(saved?.key!==key) {
    saved={key,walls:buildWallModels(maze)};
    scenery.set(canvas,saved);
  }
  saved.maze=maze;
  return saved;
}
function onScreen(k,p,r) {
  return p && p.x+r>=0 && p.y+r>=0 && p.x-r<=k.width && p.y-r<=k.height;
}
function projectedAngle(k,x,y,z,angle) {
  const p=project(k,x,y,z),end=project(k,x+Math.cos(angle),y+Math.sin(angle),z);
  return p&&end?Math.atan2(end.y-p.y,end.x-p.x):0;
}
function billboard(c,k,entity,z,r,draw) {
  const p=project(k,entity.x,entity.y,z);
  if(!onScreen(k,p,r*(p?.scale||1)))return;
  c.save();c.translate(p.x,p.y);c.scale(p.scale,p.scale);
  draw(p);c.restore();
}
function drop(c,k,item,tick) {
  billboard(c,k,item,3,12,()=>drops(c,{tick,items:[{...item,x:0,y:0}]}));
}
function projectile(c,k,b,tick) {
  const z=b.kind==='mine'?1.9:shotHeight;
  const a=projectedAngle(k,b.x,b.y,z,Math.atan2(b.vy,b.vx));
  billboard(c,k,b,z,18,p=>projectiles(c,{tick,bullets:[{...b,x:0,y:0,vx:Math.cos(a),vy:Math.sin(a)}]},p.scale,true));
}
function flash(c,k,f,tick) {
  if(f.kind==='pulse'){
    const life=Math.max(0,Math.min(1,(tick-f.born)/(f.until-f.born)));
    const radius=6+(f.radius-6)*life;
    const ring=Array.from({length:41},(_,i)=>({x:f.x+radius*Math.cos(i*Math.PI/20),y:f.y+radius*Math.sin(i*Math.PI/20)}));
    c.save();c.strokeStyle='#8adad3';c.globalAlpha=.64*(1-life);c.lineWidth=1.5;
    for(const path of projectedPaths(k,ring,1,2)){
      c.beginPath();path.forEach((p,i)=>i?c.lineTo(p.x,p.y):c.moveTo(p.x,p.y));c.stroke();
    }
    c.restore();return;
  }
  const z=f.kind==='muzzle'||f.kind==='bounce'||f.kind==='missileBurst'?shotHeight:4;
  const a=projectedAngle(k,f.x,f.y,z,f.angle||0);
  billboard(c,k,f,z,40,()=>battleFlashes(c,{tick,flashes:[{...f,x:0,y:0,angle:a}]}));
}
function projectedPaths(k,points,scale,z=shotHeight) {
  if(!points?.length)return [];
  const spans=[];
  for(let i=1;i<points.length;i++) {
    const a=points[i-1],b=points[i];
    const clipped=clipLine(k,eyePoint(k,a.x,a.y,z),eyePoint(k,b.x,b.y,z));
    if(!clipped)continue;
    const [start,end]=clipped.map(p=>({x:p.x/scale,y:p.y/scale}));
    const prev=spans.at(-1),last=prev?.at(-1);
    if(last && Math.abs(last.x-start.x)+Math.abs(last.y-start.y)<.001)prev.push(end);
    else spans.push([start,end]);
  }
  return spans;
}
function beams(c,k,state,roles) {
  // 同一逻辑折点用于两种镜头，轨迹在炮口高度投影，整条线保留固定可读线宽。
  const scale=Math.max(.88,Math.min(2.2,k.f/k.distance*.76));
  const tanks=[],bullets=[],flashes=[];
  for(const t of state.tanks||[])if(t.alive && t.aimPath && beam(t.weapon))
    for(const aimPath of projectedPaths(k,t.aimPath,scale))tanks.push({...t,aimPath});
  for(const [list,out] of [[state.bullets,bullets],[state.flashes,flashes]])for(const b of list||[])if(beam(b.kind)){
    const route=b.path||[{x:b.x,y:b.y},{x:b.endX,y:b.endY}];
    for(const path of projectedPaths(k,route,scale))out.push({...b,path});
  }
  c.save();c.scale(scale,scale);
  guidance(c,{tick:state.tick,tanks,bullets},roles);
  battleFlashes(c,{tick:state.tick,flashes});
  c.restore();
}
function names(c,k,state,roles,showNames) {
  for(const t of state.tanks||[]) {
    if(!t.alive)continue;
    const role=roles.get(t.id);
    if(!role || (!showNames && (role.kind!=='self' || role.label==='我')))continue;
    const p=project(k,t.x-14*Math.cos(t.angle),t.y-14*Math.sin(t.angle),0);
    if(!onScreen(k,p,0))continue;
    const text=showNames?role.label+' · '+Array.from(t.name||'').slice(0,7).join(''):String(role.driver+1);
    const size=Math.max(10,Math.min(14,p.scale*5));
    c.font='600 '+size+'px "Microsoft YaHei UI",sans-serif';c.textBaseline='middle';c.textAlign='center';
    const w=c.measureText(text).width+10,h=size+5;
    const x=Math.max(w/2,Math.min(k.width-w/2,p.x)),y=Math.min(k.height-h/2,p.y+h*.7+3);
    c.fillStyle='#101b20df';c.fillRect(x-w/2,y-h/2,w,h);
    c.fillStyle=role.color;c.fillText(text,x,y);
  }
}
export function drawChase(canvas,c,state,roles,showNames,view,width,height,paths=[]) {
  const tanks=state.tanks||[],maze=state.maze;
  const focus=tanks.find(t=>t.id===view.focusId)||tanks.find(t=>t.alive&&roles.get(t.id)?.kind==='self')||
    tanks.find(t=>t.alive)||tanks[0]||{id:'maze',x:maze.width/2,y:maze.height/2,angle:0};
  const lens=view.lens??chaseLens(chasePose(canvas,state,focus,performance.now(),view.instant),width,height,maze);
  const scenery=world(canvas,maze);
  c.setTransform(canvas.width/width,0,0,canvas.height/height,0,0);
  chaseDeck(c,canvas,lens,maze,scenery.key);
  drawZoneFloor(c,state,lens,roles);
  const objects=[];
  const add=(kind,obj,r)=>{
    const p=project(lens,obj.x,obj.y,3);
    if(p && onScreen(lens,p,r*p.scale*1.5))objects.push({kind,obj,depth:p.depth});
  };
  for(const w of scenery.walls)add('wall',w,w.half+5);
  for(const t of tanks)add('tank',t,19);
  for(const item of state.items||[])add('item',item,12);
  for(const b of state.bullets||[])if(b.kind==='mine')add('mine',b,9);
  objects.sort((a,b)=>b.depth-a.depth);
  for(const {kind,obj} of objects) {
    if(kind==='wall')wallModel(c,lens,obj);
    else if(kind==='tank')tankModel(c,lens,obj,roles.get(obj.id));
    else if(kind==='item')drop(c,lens,obj,state.tick);
    else projectile(c,lens,obj,state.tick);
  }
  for (const path of paths) {
    for (const span of projectedPaths(lens,path.points,1)) drawShellGuide(c,span,1,path.fan);
  }
  names(c,lens,state,roles,showNames);
  beams(c,lens,state,roles);
  for(const f of state.flashes||[])if(!beam(f.kind))flash(c,lens,f,state.tick);
  // 近墙、穿墙和刚出膛的炮弹保留末层亮芯；炮口投影高于矮墙。
  for(const b of state.bullets||[])if(b.kind!=='mine' && !beam(b.kind))projectile(c,lens,b,state.tick);
}
