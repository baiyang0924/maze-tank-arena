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
  if (t.shield) {
    c.strokeStyle = '#a6ded3';
    c.lineWidth = 1.3;
    c.beginPath();
    c.arc(t.x, t.y, 15.5, 0, TAU);
    c.stroke();
  }
  if (role.kind === 'self') {
    // 外圈的黑色背衬与金色四角独立于车身配色，黑车或浅色车也能被辨认。
    for (const [stroke, width] of [
      ['#14150e', 3.8],
      [role.color, 1.8],
    ]) {
      c.strokeStyle = stroke;
      c.lineWidth = width;
      for (let i = 0; i < 4; i++) {
        c.beginPath();
        c.arc(t.x, t.y, 18, (i * Math.PI) / 2 + 0.12, (i * Math.PI) / 2 + 1.04);
        c.stroke();
      }
    }
  }
  if (t.rapid) {
    c.strokeStyle = '#ffbb64';
    c.lineWidth = 1.6;
    for (const d of [-2, 2]) {
      c.beginPath();
      c.moveTo(t.x - 3, t.y + 12 + d);
      c.lineTo(t.x, t.y + 10 + d);
      c.lineTo(t.x + 3, t.y + 12 + d);
      c.stroke();
    }
  }
  c.restore();
}

function nameplates(c, tanks, roles, maze, scale) {
  const font = Math.min(18, Math.max(9, 11 / scale)),
    line = font * 1.35;
  const placed = [];
  c.save();
  c.font = '700 ' + font + 'px "Microsoft YaHei UI",sans-serif';
  c.textAlign = 'center';
  c.textBaseline = 'middle';
  const ordered = [...tanks].sort(
    (a, b) => Number(roles.get(b.id).kind === 'self') - Number(roles.get(a.id).kind === 'self')
  );
  for (const t of ordered) {
    if (!t.alive) continue;
    const role = roles.get(t.id),
      own = role.kind === 'self',
      letters = Array.from(t.name);
    const clipped = letters.length > 8 ? letters.slice(0, 7).join('') + '…' : t.name;
    const name = own ? clipped : role.symbol + ' ' + role.label + ' · ' + clipped;
    const badge = role.symbol + ' ' + role.label,
      lines = own ? 2 : 1;
    const width = Math.max(c.measureText(name).width, own ? c.measureText(badge).width : 0) + 8,
      height = line * lines + 2;
    const x = Math.max(width / 2 - 8, Math.min(maze.width + 8 - width / 2, t.x));
    let y;
    // 优先使用车体正上方；边界及两车靠近时，改用车体下方或相邻的一行。
    for (const top of [t.y - 17 - height, t.y + 17, t.y - 18 - 2 * height, t.y + 18 + height]) {
      if (top < -9 || top + height > maze.height + 9) continue;
      if (
        placed.some(
          (b) => x + width / 2 > b.x && x - width / 2 < b.x + b.w && top + height > b.y && top < b.y + b.h
        )
      )
        continue;
      y = top;
      break;
    }
    y ??= Math.max(-9, Math.min(maze.height + 9 - height, t.y - 17 - height));
    const left = x - width / 2;
    placed.push({x: left, y, w: width, h: height});
    c.fillStyle = '#101510ed';
    c.fillRect(left, y, width, height);
    if (own) {
      c.fillStyle = role.color;
      c.fillRect(left, y, width, line);
      c.fillStyle = '#242217';
      c.fillText(badge, x, y + line / 2);
      c.fillStyle = '#fff5ce';
      c.fillText(name, x, y + line * 1.5);
    } else {
      c.fillStyle = role.color;
      c.fillRect(left, y, 1.4, height);
      c.fillText(name, x, y + height / 2);
    }
  }
  c.restore();
}
export function drawBoard(canvas, state, roles = tankRoles(state?.tanks || [], [], state?.teams)) {
  const maze = state?.maze;
  if (!canvas || !maze) return;
  const w = maze.width + 24,
    h = maze.height + 24,
    ratio = w / h,
    parent = canvas.parentElement;
  const dpr = Math.min(devicePixelRatio || 1, 2);
  // 显示缩放只改变画布像素密度；全部坐标仍取自权威逻辑帧。
  const cssWidth = Math.max(1, Math.min(parent.clientWidth, window.innerHeight * 0.7 * ratio));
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
  c.setTransform(s, 0, 0, s, 0, 0);
  c.clearRect(0, 0, w, h);
  c.translate(12, 12);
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
  for (const item of state.items || []) {
    c.save();
    c.translate(item.x, item.y);
    const shield = item.type === 'shield';
    c.fillStyle = shield ? '#a1e1ec' : '#ffc577';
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
        '#ffc577',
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
  for (const b of state.bullets || []) {
    const size = Math.hypot(b.vx, b.vy) || 1;
    c.strokeStyle = b.rapid ? '#ff914f' : '#efd78f8a';
    c.lineWidth = 2.2;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(b.x - (b.vx / size) * 8, b.y - (b.vy / size) * 8);
    c.lineTo(b.x, b.y);
    c.stroke();
    c.fillStyle = b.rapid ? '#ffb76e' : '#ffe3a1';
    c.beginPath();
    c.arc(b.x, b.y, 2.65, 0, TAU);
    c.fill();
  }
  for (const t of state.tanks || []) tank(c, t, roles.get(t.id));
  nameplates(c, state.tanks || [], roles, maze, cssWidth / w);
}
