// 只保存已经抵达的服务器姿态；断线、切换回合和页面回到前台时丢弃绘图历史。
const tickMs = 1000 / 30;
const epsilon = 1e-6;
const angleDelta = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from));
const indexById = list => new Map(list.map(value => [value.id, value]));

function tankMotion(old, prev, next, drawn) {
  if (!old?.alive || !prev?.alive || !next.alive || !drawn) return null;
  const dx = next.x - prev.x, dy = next.y - prev.y;
  const lastX = prev.x - old.x, lastY = prev.y - old.y;
  // 起步、急停或倒向时，立即显示最新确认位置。转向与平移独立处理。
  const move = dx * lastX + dy * lastY > epsilon;
  const turn = angleDelta(old.angle, prev.angle) * angleDelta(prev.angle, next.angle) > epsilon;
  if (!move && !turn) return null;
  return {
    x: move ? drawn.x : next.x,
    y: move ? drawn.y : next.y,
    angle: turn ? drawn.angle : next.angle,
    turn: turn ? angleDelta(drawn.angle, next.angle) : 0,
  };
}

function bulletMotion(prev, next, drawn) {
  if (!prev || !drawn || prev.owner !== next.owner || prev.bounces !== next.bounces ||
      prev.vx !== next.vx || prev.vy !== next.vy) return null;
  return {x:drawn.x, y:drawn.y};
}

function interpolate(list, starts, t) {
  return list.map(entity => {
    const from = starts.get(entity.id);
    if (!from) return entity;
    const pose = {...entity, x:from.x + (entity.x-from.x)*t, y:from.y + (entity.y-from.y)*t};
    if (from.turn !== undefined) pose.angle = from.angle + from.turn*t;
    return pose;
  });
}

export class LiveMotion {
  clear() {
    this.target = this.previous = this.blend = null;
  }
  accept(next, now, active, changedSeats = new Set()) {
    const prev = this.target, prior = this.previous, drawn = this.sample(now);
    const dt = next.tick - (prev?.tick ?? next.tick);
    const elapsed = now - this.received;
    this.target = next;
    this.received = now;
    this.blend = null;
    if (!active || !prev || next.phase !== 'playing' || next.countdownTicks || prev.countdownTicks ||
        prev.phase !== next.phase || prev.round !== next.round || prev.seed !== next.seed ||
        dt < 1 || dt > 3 || elapsed > 150 || elapsed < dt*tickMs*.25) {
      this.previous = null;
      return;
    }
    this.previous = prev;
    const tanks = new Map(), bullets = new Map();
    const prevTanks = indexById(prev.tanks), oldTanks = indexById(prior?.tanks ?? []);
    const drawnTanks = indexById(drawn.tanks);
    for (const tank of next.tanks) {
      if (changedSeats.has(tank.id)) continue;
      const start = tankMotion(oldTanks.get(tank.id), prevTanks.get(tank.id), tank, drawnTanks.get(tank.id));
      if (start) tanks.set(tank.id,start);
    }
    const prevBullets = indexById(prev.bullets), drawnBullets = indexById(drawn.bullets);
    for (const bullet of next.bullets) {
      const start = bulletMotion(prevBullets.get(bullet.id), bullet, drawnBullets.get(bullet.id));
      if (start) bullets.set(bullet.id,start);
    }
    if (tanks.size || bullets.size) {
      this.blend = {tanks,bullets,start:now,duration:Math.min(dt*tickMs, 2*tickMs)};
    }
  }
  sample(now) {
    if (!this.blend) return this.target;
    const {start,duration,tanks,bullets} = this.blend;
    const t = Math.max(0, (now-start)/duration);
    if (t >= 1) {
      this.blend = null;
      return this.target;
    }
    return {...this.target, tanks:interpolate(this.target.tanks,tanks,t),
      bullets:interpolate(this.target.bullets,bullets,t)};
  }
}
