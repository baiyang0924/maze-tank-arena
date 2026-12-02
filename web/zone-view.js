import {clipFace, eyePoint} from './chase-camera.js';

export const stormModes = {
  standard: '标准 · 后 40% 时间缩圈',
  early: '提前 · 后 65% 时间缩圈',
  off: '关闭',
};

export function stormRule(config) {
  return stormModes[config.stormMode] ?? stormModes.off;
}

export function stormTiming(mode, seconds) {
  if (mode === 'off') return '本局全图安全，不会缩圈。';
  const start = Math.round(seconds * (mode === 'early' ? .35 : .60));
  return '开战约 ' + start + ' 秒后开始缩圈。连续在圈外停留 2 秒会被淘汰，回圈可重置计时。';
}

export function zoneNotice(state, owners = []) {
  const storm = state.storm;
  if (!storm || state.phase !== 'playing' || state.countdownTicks) return null;
  if (storm.phase === 'warning') {
    return {phase:'warning', text:Math.ceil(storm.ticksUntilShrink / 30) + ' 秒后缩圈 · 向圈心移动'};
  }
  if (storm.phase !== 'shrinking') return null;
  let threatened, driver;
  for (const tank of state.tanks) {
    const index = owners.indexOf(tank.id);
    if (index >= 0 && tank.alive && tank.stormTicks > (threatened?.stormTicks ?? 0)) {
      threatened = tank;
      driver = index;
    }
  }
  if (threatened) {
    const left = Math.ceil(Math.max(0, storm.graceTicks - threatened.stormTicks) / 3) / 10;
    const who = owners.length > 1 ? '我·' + (driver + 1) + ' ' : '';
    return {phase:'outside', text:who + '在毒圈外 · ' + left.toFixed(1) + ' 秒内回圈'};
  }
  return {phase:'shrinking', text:'正在缩圈 · 紫色区域危险'};
}

export function displayZoneNotice(el, notice) {
  if (el.hidden !== !notice) el.hidden = !notice;
  if (!notice) return;
  if (el.dataset.phase !== notice.phase) el.dataset.phase = notice.phase;
  const label = el.querySelector('span');
  if (label.textContent !== notice.text) label.textContent = notice.text;
}

const turn = 2 * Math.PI;
const unitCircle = Array.from({length:96}, (_, i) => [Math.cos(turn*i/96), Math.sin(turn*i/96)]);
function polygon(c, points) {
  if (points.length < 3) return;
  c.moveTo(points[0].x, points[0].y);
  for (let i = 1; i < points.length; i++) c.lineTo(points[i].x, points[i].y);
  c.closePath();
}

// 地面先裁在竞技场内，再挖出安全区。跟车镜头先裁近面，镜头背后的圆弧也能正确投影。
export function drawZoneFloor(c, state, lens, roles) {
  const zone = state.storm;
  if (!zone || (zone.phase !== 'warning' && zone.phase !== 'shrinking') || state.countdownTicks) return;
  const {x, y, radius} = zone;
  const {width, height} = state.maze;
  function ground(points) {
    if (lens) return clipFace(lens, points.map(([wx, wy]) => eyePoint(lens, wx, wy, 0)));
    return points.map(([wx, wy]) => ({x:wx, y:wy}));
  }
  const circle = (cx, cy, r) => ground(unitCircle.map(([u, v]) => [cx+r*u, cy+r*v]));
  const field = ground([[0,0], [width,0], [width,height], [0,height]]);
  if (field.length < 3) return;
  c.save();
  c.beginPath();
  polygon(c, field);
  c.clip();
  if (zone.phase === 'shrinking') {
    const boundary = circle(x, y, radius);
    c.beginPath();
    polygon(c, field);
    polygon(c, boundary);
    c.fillStyle = 'rgba(131, 66, 154, .32)';
    c.fill('evenodd');
    c.beginPath();
    polygon(c, boundary);
    c.strokeStyle = 'rgba(71, 33, 86, .8)';
    c.lineWidth = lens ? 3.8 : 2.9;
    c.stroke();
    c.strokeStyle = '#d6a7e1';
    c.lineWidth = lens ? 1.5 : 1.1;
    c.stroke();
  }
  // 三角楔指向圈心。全部标记画在地面上，炮弹和车体仍在最上层。
  c.fillStyle = '#ead1e8';
  c.strokeStyle = '#5d4169';
  c.lineWidth = lens ? 1.15 : .7;
  c.beginPath();
  for (let i = 0; i < 4; i++) {
    const [u,v] = unitCircle[i*24];
    polygon(c, ground([[x+u*5,y+v*5],[x+u*10-v*2,y+v*10+u*2],[x+u*10+v*2,y+v*10-u*2]]));
  }
  c.fill();
  c.stroke();
  // 在跟车画面里圈心可能位于镜头外；在自己车旁留一枚朝圈心的地面箭头。
  for (const tank of state.tanks) {
    if (!tank.alive || !tank.stormTicks || roles?.get(tank.id)?.kind !== 'self') continue;
    const angle = Math.atan2(y-tank.y,x-tank.x), u = Math.cos(angle), v = Math.sin(angle);
    const arrow = [[25,0],[17,4],[19,0],[17,-4]].map(([along, across]) =>
      [tank.x + along*u - across*v, tank.y + along*v + across*u]);
    c.beginPath();
    polygon(c, ground(arrow));
    c.fillStyle = '#ffceb3';
    c.fill();
    c.stroke();
  }
  c.restore();
}
