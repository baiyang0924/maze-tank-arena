// 大厅沙盘用同一组等距坐标绘制地砖、墙面、履带和炮塔，可随窗口大小重绘。
export function mountPreview(canvas) {
  const staticLayer = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  let alive = true,
    raf = 0,
    paused = matchMedia('(prefers-reduced-motion: reduce)').matches,
    time = 1.3,
    last = 0;
  const X = 42,
    Y = 20,
    origin = [372, 24];
  function project(x, y, z = 0) {
    return [origin[0] + (x - y) * X, origin[1] + (x + y) * Y - z];
  }
  function poly(points, fill, stroke) {
    ctx.beginPath();
    points.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
    ctx.closePath();
    if (fill) {
      ctx.fillStyle = fill;
      ctx.fill();
    }
    if (stroke) {
      ctx.strokeStyle = stroke;
      ctx.lineWidth = 0.75;
      ctx.stroke();
    }
  }
  function surface(corners, z, fill, stroke) {
    poly(
      corners.map((p) => project(...p, z)),
      fill,
      stroke
    );
  }
  function block(points, bottom, top, colors) {
    const sides = points
      .map((p, i) => [p, points[(i + 1) % points.length]])
      .sort((a, b) => a.flat().reduce((n, x) => n + x, 0) - b.flat().reduce((n, x) => n + x, 0));
    for (const [a, b] of sides)
      poly(
        [project(...a, bottom), project(...b, bottom), project(...b, top), project(...a, top)],
        b[0] - a[0] > 0.001 || b[1] - a[1] < -0.001 ? colors[1] : colors[2]
      );
    surface(points, top, colors[0], colors[3]);
  }
  function rect(x, y, dx, dy) {
    return [
      [x, y],
      [x + dx, y],
      [x + dx, y + dy],
      [x, y + dy],
    ];
  }
  function segment(a, b, stroke, width, dash = []) {
    ctx.save();
    ctx.strokeStyle = stroke;
    ctx.lineWidth = width;
    ctx.setLineDash(dash);
    ctx.beginPath();
    ctx.moveTo(...a);
    ctx.lineTo(...b);
    ctx.stroke();
    ctx.restore();
  }
  function ellipse(x, y, rx, ry, fill) {
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.ellipse(x, y, rx, ry, 0, 0, Math.PI * 2);
    ctx.fill();
  }
  function rot(points, x, y, a) {
    return points.map(([u, v]) => [
      x + u * Math.cos(a) - v * Math.sin(a),
      y + u * Math.sin(a) + v * Math.cos(a),
    ]);
  }
  function tank({x, y, a, body, light, dark}) {
    const transform = (points) => rot(points, x, y, a);
    const part = (u, v, w, h, b, t, p) => block(transform(rect(u, v, w, h)), b, t, p);
    const at = (u, v, z) => project(...rot([[u, v]], x, y, a)[0], z);
    const [sx, sy] = at(0, 0, 0);
    ellipse(sx + 1, sy + 7, 31, 10, '#0b0e0bb3');
    for (const v of [-0.34, 0.18]) {
      part(-0.47, v, 0.89, 0.17, 1, 11, ['#464842', '#161a18', '#232621', '#5a5c4c']);
      for (let n = 0; n < 8; n++) {
        const u = -0.43 + n * 0.112;
        part(u, v + 0.004, 0.054, 0.161, 10, 12, ['#8a8970', '#514f40', '#383a32']);
      }
    }
    const hull = transform([
      [-0.41, -0.22],
      [0.29, -0.22],
      [0.43, -0.13],
      [0.43, 0.13],
      [0.29, 0.22],
      [-0.41, 0.22],
    ]);
    block(hull, 8, 17, [body, dark, dark, light]);
    part(-0.34, -0.165, 0.18, 0.33, 17, 18, [dark, dark, dark]);
    for (let n = 0; n < 4; n++)
      segment(at(-0.31 + n * 0.04, -0.13, 19), at(-0.31 + n * 0.04, 0.13, 19), '#aaa17d', 1.2);
    const turret = transform([
      [-0.18, -0.14],
      [0.04, -0.19],
      [0.19, -0.1],
      [0.19, 0.1],
      [0.05, 0.18],
      [-0.16, 0.13],
      [-0.22, 0],
    ]);
    block(turret, 17, 25, [body, dark, dark, light]);
    part(0.12, -0.048, 0.49, 0.096, 19, 24, [light, body, dark]);
    part(0.54, -0.065, 0.105, 0.13, 19, 25, [body, dark, dark, light]);
    const [hx, hy] = at(-0.065, 0, 26);
    ellipse(hx, hy, 4.3, 2.4, dark);
    segment([hx - 2, hy], [hx + 2, hy], light, 1);
  }
  const wallSpecs = [
    [0, 0, 4.98, 0.12],
    [5.3, 0, 4.7, 0.12],
    [0, 0, 0.12, 2.3],
    [0, 3.55, 0.12, 3.45],
    [10, 0, 0.12, 3.5],
    [10, 4.45, 0.12, 2.55],
    [0, 7, 2.75, 0.12],
    [4, 7, 2.65, 0.12],
    [7.9, 7, 2.1, 0.12],
    [1.28, 1.24, 1.52, 0.13],
    [2.67, 1.24, 0.13, 1.42],
    [4.02, 0.1, 0.13, 1.6],
    [5.38, 1.46, 2.15, 0.13],
    [7.41, 1.46, 0.13, 1.25],
    [8.68, 0.1, 0.13, 1.03],
    [1.18, 2.64, 0.13, 1.53],
    [1.18, 4.02, 1.46, 0.13],
    [2.53, 4.02, 0.13, 1.13],
    [3.95, 2.9, 1.61, 0.13],
    [5.42, 2.9, 0.13, 1.25],
    [6.86, 3.83, 2.05, 0.13],
    [8.77, 2.67, 0.13, 1.3],
    [3.91, 4.54, 0.13, 1.19],
    [3.91, 5.59, 1.54, 0.13],
    [6.7, 5.26, 1.56, 0.13],
    [6.7, 5.26, 0.13, 1.79],
    [1.28, 5.55, 0.13, 1.5],
    [8.7, 5.45, 0.13, 1.57],
  ];
  const walls = [];
  for (const [x, y, w, h] of wallSpecs) {
    const len = Math.max(w, h),
      count = Math.ceil(len / 0.65);
    for (let i = 0; i < count; i++) {
      const wide = w > h;
      const dx = wide ? w / count - 0.014 : w,
        dy = wide ? h : h / count - 0.014;
      walls.push({
        kind: 'wall',
        x: x + (wide ? (i * w) / count : 0),
        y: y + (wide ? 0 : (i * h) / count),
        w: dx,
        h: dy,
      });
    }
  }
  function wall({x, y, w, h}) {
    const light = ((Math.round(100 * x + 188 * y) % 4) + 4) % 4;
    surface(rect(x + 0.14, y + 0.1, w + 0.04, h + 0.03), 0, '#111922bd');
    block(rect(x, y, w, h), 0, 12, [
      ['#8495a0', '#97a7af', '#778b98', '#abb8bf'][light],
      '#556773',
      '#2c404f',
      '#c5ced2',
    ]);
    segment(project(x + 0.025, y + 0.025, 12.4), project(x + w - 0.015, y + 0.025, 12.4), '#d1dae563', 1);
  }
  const tanks = [
    {
      kind: 'tank',
      x: 3.45,
      y: 3.42,
      a: -0.25,
      body: '#e5a331',
      light: '#ffe29b',
      dark: '#936526',
    },
    {kind: 'tank', x: 7.98, y: 4.7, a: 3.35, body: '#70abb6', light: '#b3e1ef', dark: '#396471'},
    {kind: 'tank', x: 5.95, y: 1.04, a: 2.32, body: '#b16a4e', light: '#ffc7a7', dark: '#733f30'},
  ];
  const route = [[4.02, 3.29], [5.35, 2.96], [7.86, 4.64]];
  const pathPoints = route.map(([x, y]) => project(x, y, 13));
  function drawScene() {
    // 深色底座、分层侧壁和栅格来自原创几何体。
    const floor = rect(-0.12, -0.12, 10.36, 7.36);
    block(floor, -13, -4, ['#4b606d', '#2c404d', '#1b2a35', '#788d9b']);
    block(rect(-0.07, -0.07, 10.24, 7.24), -4, 0, ['#465966', '#2f414f', '#2d434e', '#657783']);
    for (let u = 0; u < 10; u++)
      for (let v = 0; v < 7; v++) {
        const n = (u * 9 + v * 17) % 5;
        surface(
          rect(u + 0.018, v + 0.018, 0.962, 0.962),
          0.2,
          ['#526370', '#465866', '#485a68', '#556774', '#50616e'][n],
          '#79909d61'
        );
        if (n === 3)
          segment(project(u + 0.1, v + 0.84, 0.4), project(u + 0.31, v + 0.84, 0.4), '#b1c9d72b', 1.3);
        for (let j = 0; j < 4; j++) {
          const xx = u + ((u * 41 + v * 23 + j * 13) % 64) / 75 + 0.05,
            yy = v + ((u * 13 + v * 31 + j * 21) % 65) / 76 + 0.06;
          const p = project(xx, yy, 0.5);
          ctx.fillStyle = '#12253039';
          ctx.fillRect(p[0], p[1], 1.7, 0.85);
        }
      }
    for (let i = 0; i < 9; i++)
      segment(
        project(i + 0.1, 7.14, -4),
        project(i + 0.38, 7.14, -4),
        i % 3 === 0 ? '#bc9c58' : '#74735e',
        2
      );
    for (let i = 1; i < pathPoints.length; i++) segment(pathPoints[i - 1], pathPoints[i], '#83d9ffb3', 1.6, [5, 4]);
    for (const item of [...walls, ...tanks].sort((a, b) => a.x + a.y - (b.x + b.y))) {
      if (item.kind === 'wall') wall(item);
      else tank(item);
    }
  }
  function draw() {
    if (!alive) return;
    const box = canvas.getBoundingClientRect();
    if (!box.width || !box.height) return;
    const dpr = Math.min(devicePixelRatio || 1, 2);
    const width = Math.round(box.width * dpr),
      height = Math.round(box.height * dpr);
    if (canvas.width !== width || canvas.height !== height) {
      canvas.width = width;
      canvas.height = height;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, width, height);
    const scale = Math.min(width / 805, height / 402);
    const mapTransform = [scale, 0, 0, scale, (width-805*scale)/2, (height-402*scale)/2+4*scale];
    if (staticLayer.width!==width || staticLayer.height!==height || !staticLayer.dataset.ready) {
      // 墙体和坦克模型固定，沙盘动画只更新光点，避免反复绘制数百个面。
      staticLayer.width=width;
      staticLayer.height=height;
      ctx.setTransform(...mapTransform);
      drawScene();
      staticLayer.getContext('2d').drawImage(canvas,0,0);
      staticLayer.dataset.ready='1';
    } else ctx.drawImage(staticLayer,0,0);
    ctx.setTransform(...mapTransform);
    const t = (time * 0.43) % 1;
    const leg = t < 0.36 ? 0 : 1,
      f = leg === 0 ? t / 0.36 : (t - 0.36) / 0.64,
      [a, b] = [pathPoints[leg], pathPoints[leg + 1]];
    const px = a[0] + (b[0] - a[0]) * f,
      py = a[1] + (b[1] - a[1]) * f;
    ctx.save();
    ctx.shadowColor = '#82dcff';
    ctx.shadowBlur = 12;
    ellipse(px, py, 4, 2.3, '#d5f7ff');
    ctx.restore();
  }
  function frame(now) {
    if (!alive) return;
    if (!paused && now - last > 40) {
      time += Math.min((now - last) / 1000, 0.05);
      last = now;
      draw();
    }
    if (!paused) raf = requestAnimationFrame(frame);
  }
  const resize = new ResizeObserver(draw);
  resize.observe(canvas);
  draw();
  if (!paused) raf = requestAnimationFrame(frame);
  return {
    get paused() {
      return paused;
    },
    toggle() {
      paused = !paused;
      if (paused) cancelAnimationFrame(raf);
      else {
        last = performance.now();
        raf = requestAnimationFrame(frame);
      }
      return paused;
    },
    destroy() {
      alive = false;
      cancelAnimationFrame(raf);
      resize.disconnect();
    },
  };
}
