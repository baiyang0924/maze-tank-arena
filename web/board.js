const TAU = Math.PI * 2;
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
function tank(c, t, selected) {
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
  if (selected) {
    c.strokeStyle = body;
    c.setLineDash([3, 4]);
    c.lineWidth = 0.8;
    c.beginPath();
    c.arc(t.x, t.y, 17.2, 0, TAU);
    c.stroke();
    c.setLineDash([]);
  }
  c.font = '700 8px Consolas, monospace';
  c.textAlign = 'center';
  const label = t.id.toUpperCase();
  const w = c.measureText(label).width + 6;
  const y = t.y > 27 ? t.y - 16 : t.y + 24;
  c.fillStyle = '#141812e3';
  c.fillRect(t.x - w / 2, y - 7, w, 9);
  c.fillStyle = body;
  c.fillText(label, t.x, y);
  c.restore();
}
export function drawBoard(canvas, state, owned = []) {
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
    c.rotate(Math.PI / 4);
    c.fillStyle = item.type === 'shield' ? '#94cfc5' : '#ebac69';
    c.fillRect(-5.5, -5.5, 11, 11);
    c.rotate(-Math.PI / 4);
    c.font = 'bold 8px monospace';
    c.textAlign = 'center';
    c.fillStyle = '#18211a';
    c.fillText(item.type === 'shield' ? 'S' : 'R', 0, 3);
    c.restore();
  }
  for (const b of state.bullets || []) {
    const size = Math.hypot(b.vx, b.vy) || 1;
    c.strokeStyle = '#efd78f8a';
    c.lineWidth = 2.2;
    c.lineCap = 'round';
    c.beginPath();
    c.moveTo(b.x - (b.vx / size) * 8, b.y - (b.vy / size) * 8);
    c.lineTo(b.x, b.y);
    c.stroke();
    c.fillStyle = '#ffe3a1';
    c.beginPath();
    c.arc(b.x, b.y, 2.65, 0, TAU);
    c.fill();
  }
  for (const t of state.tanks || []) tank(c, t, owned.includes(t.id));
}
