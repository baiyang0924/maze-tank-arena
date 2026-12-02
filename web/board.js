import {drawChase} from './board-chase.js';
import {forgetChase} from './chase-camera.js';
import {paintArena, tankSprite, textureReady, artworkReady} from './board-art.js';
import {guidance, battleFlashes, drops, projectiles} from './board-fx.js';
import {drawShellGuide} from './shell-assist.js';
import {drawZoneFloor} from './zone-view.js';
const TAU = Math.PI * 2;
import {tankRoles} from './perspective.js';
function shape(c, pts, fill, stroke) {
  c.beginPath();
  pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y)));
  c.closePath();
  c.fillStyle = fill;
  c.fill();
  if (stroke) {
    c.strokeStyle = stroke;
    c.lineWidth = 0.9;
    c.stroke();
  }
}
function tank(c, t, role) {
  c.save();
  c.translate(t.x,t.y);
  c.rotate(t.angle);
  if(!t.alive) {
    c.fillStyle='#111a1e82';c.beginPath();c.ellipse(1.2,1.8,12,8.4,.2,0,TAU);c.fill();
    shape(c,[[-8,-5],[1,-6],[5,-2],[2,5],[-6,4]],'#353c3c','#1c262a');
    c.fillStyle='#595750';c.fillRect(-6,-3,4,1.1);c.fillRect(-4.5,1,3.5,1);
    shape(c,[[4,-3],[7.3,-4],[9.5,-1],[6.7,1.3]],'#4d4c46','#242c2f');
    c.restore();return;
  }
  // 绘制接地阴影与缓存车体，再覆盖颜色不受光照影响的队色带。
  c.fillStyle='#0b171aa8';c.beginPath();c.ellipse(1.25,2.3,12.8,9.6,0,0,TAU);c.fill();
  if(t.boost) {
    const vent=t.skin==='heavy'?8.4:t.skin==='scout'?6.4:7.4;
    const pulse=1+.10*Math.sin(t.boost*1.7);
    for(const y of [-vent,vent]) {
      shape(c,[[-9.6,y-.9],[-16*pulse,y],[-9.6,y+.9]],'#70d3c966');
      shape(c,[[-9.65,y-.53],[-13.45*pulse,y],[-9.65,y+.53]],'#cfefbbd0');
    }
  }
  c.drawImage(tankSprite(t),-20,-20,40,40);
  c.lineJoin='round';
  if(t.shield) {
    const bubble=c.createRadialGradient(0,0,8.5,0,0,14.3);
    bubble.addColorStop(0,'#70c9e600');bubble.addColorStop(.85,'#78d3e014');bubble.addColorStop(1,'#8ae6ef44');
    c.fillStyle=bubble;c.beginPath();c.arc(0,0,14.3,0,TAU);c.fill();
    c.strokeStyle='#b3f1fa';c.lineWidth=.85;
    for(let i=0;i<5;i++){c.beginPath();c.arc(0,0,14.4,.45+i*1.19,1.35+i*1.19);c.stroke();}
  }
  const marker = role.kind;
  if (role.team) {
    // 同队共用宽尾带，在自己的视角、其他玩家视角及录像中保持一致。
    c.fillStyle = '#151b1d';
    c.fillRect(-11,-8,5.5,16);
    c.fillStyle = role.color;
    c.fillRect(-10.5,-7.4,4.5,14.8);
  }
  if (marker === 'self') {
    shape(
      c,
      [
        [-16, -3.8],
        [-10.7, 0],
        [-16, 3.8],
      ],
      role.color,
      role.team ? '#fff' : '#201e12'
    );
    if (role.label !== '我') {
      c.translate(-20, 0);
      c.rotate(-t.angle);
      c.font = 'bold 6.8px Consolas,monospace';
      c.textBaseline = 'middle';
      c.textAlign = 'center';
      c.strokeStyle = '#151912';
      c.lineWidth = 1.9;
      c.strokeText(String(role.driver + 1), 0, 0);
      c.fillStyle = role.color;
      c.fillText(String(role.driver + 1), 0, 0);
    }
  } else if (marker === 'ally') {
    shape(
      c,
      [
        [-16, 0],
        [-13, -2.7],
        [-10, 0],
        [-13, 2.7],
      ],
      role.color,
      '#213339'
    );
  } else if (marker === 'enemy') {
    c.strokeStyle = role.color;
    c.lineWidth = 1.3;
    c.beginPath();
    c.moveTo(-14, -2.7);
    c.lineTo(-11, 0);
    c.lineTo(-14, 2.7);
    c.stroke();
  }
  c.restore();
}

// 开局或暂停时，把单行名字放在车尾或两侧。拥挤位置可直接从比分板认车。
function nameplates(c, tanks, roles, maze, scale, bullets) {
  const font = Math.max(5, Math.min(16, 11 / scale)),
    height = font * 1.45;
  const occupied = [];
  for (const t of tanks.filter((t) => t.alive)) {
    occupied.push({x: t.x, y: t.y, r: 12});
    for (const distance of [16, 25, 37])
      occupied.push({x: t.x + Math.cos(t.angle) * distance, y: t.y + Math.sin(t.angle) * distance, r: 5});
  }
  for (const b of bullets) occupied.push({x: b.x, y: b.y, r: 5});
  const placed = [];
  c.save();
  c.font = '650 ' + font + 'px "Microsoft YaHei UI",sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  for (const t of [...tanks].sort(
    (a, b) => Number(roles.get(b.id).kind === 'self') - Number(roles.get(a.id).kind === 'self')
  )) {
    if (!t.alive) continue;
    const role = roles.get(t.id),
      chars = Array.from(t.name),
      name = chars.length > 7 ? chars.slice(0, 7).join('') + '…' : t.name;
    const label = role.symbol + ' ' + role.label + ' · ' + name,
      width = c.measureText(label).width + 8;
    for (const offset of [Math.PI, Math.PI / 2, -Math.PI / 2, Math.PI * 0.75, -Math.PI * 0.75]) {
      const vx = Math.cos(t.angle + offset),
        vy = Math.sin(t.angle + offset);
      const reach = 16 + (Math.abs(vx) * width) / 2 + (Math.abs(vy) * height) / 2;
      const x = Math.max(-8, Math.min(maze.width + 8 - width, t.x + vx * reach - width / 2));
      const y = Math.max(-8, Math.min(maze.height + 8 - height, t.y + vy * reach - height / 2));
      if (
        occupied.some(
          (p) => p.x + p.r > x && p.x - p.r < x + width && p.y + p.r > y && p.y - p.r < y + height
        )
      )
        continue;
      if (placed.some((b) => x < b.x + b.w && x + width > b.x && y < b.y + b.h && y + height > b.y)) continue;
      placed.push({x, y, w: width, h: height});
      c.fillStyle = '#131910da';
      c.fillRect(x, y, width, height);
      c.fillStyle = role.color;
      c.fillText(label, x + width / 2, y + height / 2);
      break;
    }
  }
  c.restore();
}
const backgrounds = new WeakMap();
let ballistics, loadingTrace;
const waitingForTrace = new Map();
function shellGuides(canvas, state, roles, showNames, view) {
  waitingForTrace.delete(canvas);
  if (!view.aimAssist || !view.rules || state.phase !== 'playing') return [];
  const drivers = state.tanks.filter(t => t.alive && (!t.weapon || t.weapon==='spread' || t.weapon==='burst') && roles.get(t.id)?.kind === 'self');
  if (!drivers.length) return [];
  if (ballistics) return drivers.flatMap(t => {
    const offsets=ballistics.shotOffsets(t.weapon,t.ammoLimit-t.bulletsInFlight);
    return offsets.map(offset=>({points:ballistics.traceShell(state.maze,t,view.rules,offset),fan:offsets.length>1}));
  });
  // 在仍运行的旧服务上，权威弹道模块可能不可用，其他画面和控制照常工作。
  if (loadingTrace !== 'unavailable') {
    waitingForTrace.set(canvas,[state,roles,showNames,view]);
    loadingTrace ??= import('../engine/shot-path.mjs').then(module => {
      ballistics=module;
      const waiting=[...waitingForTrace];
      waitingForTrace.clear();
      for (const [board,args] of waiting) if (board.isConnected) drawBoard(board,...args);
    }, () => {
      loadingTrace='unavailable';
      waitingForTrace.clear();
    });
  }
  return [];
}
let waitingForArt=new Map();
artworkReady.then(()=>{
  const waiting=waitingForArt;waitingForArt=null;
  for(const [canvas,args] of waiting)if(canvas.isConnected)drawBoard(canvas,...args);
});
function mazeBackground(canvas,maze,width,height,scale) {
  const previous=backgrounds.get(canvas), textured=textureReady();
  if(previous?.maze===maze && previous.width===width && previous.height===height && previous.textured===textured) return previous.layer;
  const geometry=JSON.stringify([maze.cols,maze.rows,maze.cell,maze.width,maze.height,maze.walls]);
  if(previous?.geometry===geometry && previous.width===width && previous.height===height && previous.textured===textured) {
    previous.maze=maze; return previous.layer;
  }
  // 墙和地板只在换图或缩放时重绘，运动帧只需贴背景和画活动物体。
  const layer=document.createElement('canvas');layer.width=width;layer.height=height;
  const c=layer.getContext('2d');c.setTransform(scale,0,0,scale,0,0);c.translate(12,12);
  paintArena(c,maze);
  backgrounds.set(canvas,{maze,width,height,geometry,layer,textured});
  return layer;
}

export function drawBoard(
  canvas,
  state,
  roles = tankRoles(state?.tanks || [], [], state?.teams),
  showNames = false,
  view = {}
) {
  const maze = state?.maze;
  if (!canvas || !maze) return;
  if(waitingForArt)waitingForArt.set(canvas,[state,roles,showNames,view]);
  const w = maze.width + 24,
    h = maze.height + 24,
    ratio = view.mode==='chase' ? Math.max(1.12,Math.min(1.85,w/h)) : w/h,
    parent = canvas.parentElement;
  const dpr = Math.min(devicePixelRatio || 1, 2);
  // 显示缩放只改变画布像素密度；全部坐标仍取自权威逻辑帧。
  const live = parent.classList.contains('live-board');
  if (live && parent.style.getPropertyValue('--maze-ratio') !== String(ratio))
    parent.style.setProperty('--maze-ratio', String(ratio));
  const availableHeight = live ? parent.clientHeight : window.innerHeight * 0.7;
  const cssWidth = Math.max(1, Math.min(parent.clientWidth, availableHeight * ratio));
  const width = Math.round(cssWidth * dpr),
    height = Math.round((cssWidth / ratio) * dpr);
  canvas.style.width = cssWidth + 'px';
  canvas.style.height = cssWidth / ratio + 'px';
  if (canvas.width !== width || canvas.height !== height) {
    canvas.width = width;
    canvas.height = height;
  }
  const c = canvas.getContext('2d'),
    s = width / w;
  const paths=shellGuides(canvas,state,roles,showNames,view);
  if(view.mode==='chase') {
    drawChase(canvas,c,state,roles,showNames,view,cssWidth,cssWidth/ratio,paths);
    return;
  }
  forgetChase(canvas);
  c.setTransform(1,0,0,1,0,0);
  c.clearRect(0,0,width,height);
  c.drawImage(mazeBackground(canvas,maze,width,height,s),0,0);
  c.setTransform(s,0,0,s,0,0);
  c.translate(12,12);
  drawZoneFloor(c,state,null,roles);
  drops(c,state);
  for (const path of paths) drawShellGuide(c,path.points,cssWidth/w,path.fan);
  guidance(c,state,roles);
  for (const t of state.tanks || []) if(!t.alive)tank(c,t,roles.get(t.id));
  battleFlashes(c,state);
  for (const t of state.tanks || []) if(t.alive)tank(c,t,roles.get(t.id));
  if (showNames) nameplates(c, state.tanks || [], roles, maze, cssWidth / w, state.bullets || []);
  // 最后绘制炮弹，避免出生的第一发被车身、友军标记或暂停文字覆盖。
  projectiles(c,state,cssWidth / w);
}
