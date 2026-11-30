import {supplies} from './supplies.js';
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
  const body = /^#[0-9a-f]{6}$/i.test(t.color) ? t.color : '#ffc247',
    barrel = /^#[0-9a-f]{6}$/i.test(t.barrel) ? t.barrel : body;
  c.save();
  c.translate(t.x, t.y);
  c.rotate(t.angle);
  if (!t.alive) {
    c.strokeStyle = '#948c7180';
    c.lineWidth = 1.7;
    c.beginPath();
    c.moveTo(-5, -5);
    c.lineTo(5, 5);
    c.moveTo(-5, 5);
    c.lineTo(5, -5);
    c.stroke();
    c.restore();
    return;
  }
  c.shadowColor = '#000a';
  c.shadowBlur = 2;
  c.shadowOffsetY = 1.7;
  for (const sign of [-1, 1]) {
    const y = sign === -1 ? -9 : 5.2;
    c.fillStyle = '#111611';
    c.fillRect(-10, y, 19.5, 4);
    for (let i = 0; i < 7; i++) {
      c.fillStyle = '#8a8e76';
      c.fillRect(-9 + i * 2.7, y + 0.5, 1.25, 2.8);
    }
  }
  c.shadowBlur = 0;
  c.shadowOffsetY = 0;
  const chassis =
    t.skin === 'scout'
      ? [
          [-9, -5],
          [4, -6.5],
          [11, -2],
          [11, 2],
          [4, 6.5],
          [-9, 5],
        ]
      : t.skin === 'heavy'
        ? [
            [-9, -7],
            [6, -7],
            [10, -4],
            [10, 4],
            [6, 7],
            [-9, 7],
          ]
        : [
            [-9, -6],
            [6, -6],
            [10, -3],
            [10, 3],
            [6, 6],
            [-9, 6],
          ];
  shape(c, chassis, body, '#ece6c46b');
  c.fillStyle = '#262d25';
  for (let j = 0; j < 3; j++) c.fillRect(-7 + j * 1.7, -3.7, 0.9, 7.4);
  shape(
    c,
    [
      [-3.2, -4.7],
      [3, -4.4],
      [6, -2],
      [6, 2],
      [3, 4.4],
      [-3.2, 4.7],
      [-5.1, 1],
      [-5.1, -1],
    ],
    body,
    '#282e25'
  );
  c.fillStyle = barrel;
  c.fillRect(3, -1.55, 11, 3.1);
  c.fillStyle = '#293024';
  c.fillRect(13.5, -1.2, 1.7, 2.4);
  c.fillStyle = '#2e3529';
  c.beginPath();
  c.arc(-0.9, 0, 2.2, 0, TAU);
  c.fill();
  c.restore();
  c.save();
  // 阵营标记贴在车尾，金色小箭头指向炮口方向。炮口前方始终留给弹道。
  c.translate(t.x, t.y);
  c.rotate(t.angle);
  c.lineJoin = 'round';
  if (t.shield) {
    c.strokeStyle = '#a6ded3';
    c.lineWidth = 1.1;
    c.beginPath();
    c.arc(0, 0, 14, 0.48, TAU - 0.48);
    c.stroke();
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
function mazeBackground(canvas,maze,width,height,scale) {
  const previous=backgrounds.get(canvas);
  if(previous?.maze===maze && previous.width===width && previous.height===height) return previous.layer;
  const geometry=JSON.stringify([maze.cols,maze.rows,maze.cell,maze.width,maze.height,maze.walls]);
  if(previous?.geometry===geometry && previous.width===width && previous.height===height) {
    previous.maze=maze; return previous.layer;
  }
  // 墙和地板只在换图或缩放时重绘，运动帧只需贴背景和画活动物体。
  const layer=document.createElement('canvas');layer.width=width;layer.height=height;
  const c=layer.getContext('2d');c.setTransform(scale,0,0,scale,0,0);c.translate(12,12);
  c.fillStyle = '#2b3329';
  c.fillRect(0, 0, maze.width, maze.height);
  for (let r = 0; r < maze.rows; r++)
    for (let col = 0; col < maze.cols; col++) {
      const x = col * maze.cell,
        y = r * maze.cell;
      c.fillStyle = ['#30382d', '#323a2f', '#2d362b', '#343b2f'][(r * 3 + col * 5) % 4];
      c.fillRect(x + 1, y + 1, maze.cell - 2, maze.cell - 2);
      c.fillStyle = '#8a93722e';
      for (let i = 0; i < 5; i++)
        c.fillRect(
          x + 4 + ((col * 7 + r * 11 + i * 19) % (maze.cell - 8)),
          y + 4 + ((r * 5 + col * 13 + i * 23) % (maze.cell - 8)),
          1,
          1
        );
    }
  c.lineCap = 'square';
  for (const [offset, thickness, color] of [
    [2.1, 5.4, '#131b15'],
    [0, 4.6, '#8a9077'],
    [-0.7, 1.1, '#c0c3a5'],
  ]) {
    c.strokeStyle = color;
    c.lineWidth = thickness;
    c.beginPath();
    for (const wall of maze.walls) {
      c.moveTo(wall.x1, wall.y1 + offset);
      c.lineTo(wall.x2, wall.y2 + offset);
    }
    c.stroke();
  }
  backgrounds.set(canvas,{maze,width,height,geometry,layer});
  return layer;
}

export function drawBoard(
  canvas,
  state,
  roles = tankRoles(state?.tanks || [], [], state?.teams),
  showNames = false
) {
  const maze = state?.maze;
  if (!canvas || !maze) return;
  const w = maze.width + 24,
    h = maze.height + 24,
    ratio = w / h,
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
  c.setTransform(1,0,0,1,0,0);
  c.clearRect(0,0,width,height);
  c.drawImage(mazeBackground(canvas,maze,width,height,s),0,0);
  c.setTransform(s,0,0,s,0,0);
  c.translate(12,12);
  for (const item of state.items || []) {
    c.save();
    c.translate(item.x, item.y);
    const shield = item.type === 'shield';
    const itemStyle = supplies[item.type] || supplies.rapid;
    if (shield)
      shape(
        c,
        [
          [-7, -6],
          [0, -8],
          [7, -6],
          [6, 2],
          [0, 8],
          [-6, 2],
        ],
        '#a1e1ec',
        '#192720'
      );
    else
      shape(
        c,
        [
          [0, -9],
          [9, 0],
          [0, 9],
          [-9, 0],
        ],
        itemStyle.color,
        '#302616'
      );
    c.strokeStyle = '#1c2924';
    c.lineWidth = 1.6;
    if (shield) {
      c.beginPath();
      c.moveTo(-3, -2);
      c.lineTo(-0.5, 1);
      c.lineTo(4, -3);
      c.stroke();
    } else if(item.type !== 'rapid') {
      c.fillStyle='#20261e';
      c.font='bold 12px system-ui';
      c.textBaseline='middle'; c.textAlign='center';
      c.fillText(itemStyle.symbol,0,0);
    } else
      for (const x of [-3.6, 0.3]) {
        c.beginPath();
        c.moveTo(x - 1, -3.4);
        c.lineTo(x + 2, 0);
        c.lineTo(x - 1, 3.4);
        c.stroke();
      }
    c.restore();
  }
  for (const beam of (state.bullets || []).filter(b=>b.kind==='rail')) {
    c.save(); c.strokeStyle='#b4c6ef'; c.lineWidth=1; c.setLineDash([3,5]);
    c.beginPath(); c.moveTo(beam.x,beam.y); c.lineTo(beam.endX,beam.endY); c.stroke(); c.restore();
  }
  for(const flash of state.flashes || []) {
    c.save();
    c.strokeStyle=flash.kind==='rail'?'#d7f4ff':'#ffbc73'; c.lineWidth=3;
    c.beginPath();
    if(flash.kind==='rail'){c.moveTo(flash.x,flash.y);c.lineTo(flash.endX,flash.endY);}
    else c.arc(flash.x,flash.y,29,0,TAU);
    c.stroke(); c.restore();
  }
  for (const t of state.tanks || []) tank(c, t, roles.get(t.id));
  if (showNames) nameplates(c, state.tanks || [], roles, maze, cssWidth / w, state.bullets || []);
  // 最后绘制炮弹，避免出生的第一发被车身、友军标记或暂停文字覆盖。
  for (const b of state.bullets || []) {
    if(b.kind==='rail') continue;
    if(b.kind==='missile') {
      c.save(); c.translate(b.x,b.y); c.rotate(Math.atan2(b.vy,b.vx));
      shape(c,[[-8,-2],[-4,-1.5],[-4,1.5],[-8,2],[-6,0]],'#ffbe6a');
      shape(c,[[-4,-3],[2,-3],[6,0],[2,3],[-4,3]],supplies.missile.color,'#542d25');
      c.restore(); continue;
    }
    if(b.kind==='mine') {
      c.fillStyle=b.arm?'#657053':'#b7e38b'; c.strokeStyle='#1b271b'; c.lineWidth=2;
      c.beginPath(); c.arc(b.x,b.y,6,0,TAU); c.fill(); c.stroke();
      c.fillStyle=b.arm?'#e5e8c4':'#fc7653'; c.fillRect(b.x-1.5,b.y-1.5,3,3); continue;
    }
    const size = Math.hypot(b.vx, b.vy) || 1;
    c.strokeStyle = b.rapid ? '#ff914f' : '#efd78f8a';
    c.lineWidth = 2.2;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(b.x - (b.vx / size) * 8, b.y - (b.vy / size) * 8);
    c.lineTo(b.x, b.y);
    c.stroke();
    c.fillStyle = supplies[b.kind]?.color || (b.rapid ? '#ffb76e' : '#ffe3a1');
    c.beginPath();
    c.arc(b.x, b.y, Math.min(5.5, Math.max(2.65, 2.1 / (cssWidth / w))), 0, TAU);
    c.fill();
  }
}
