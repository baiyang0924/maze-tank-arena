// 只保存已经抵达的服务器姿态；断线、切换回合和页面回到前台时丢弃绘图历史。
const tickMs = 1000 / 30;
const epsilon = 1e-6;
const angleDelta = (from, to) => Math.atan2(Math.sin(to - from), Math.cos(to - from));
const indexById = list => new Map(list.map(value => [value.id, value]));

function tankMotion(prev, next, drawn) {
  if (!prev?.alive || !next.alive || !drawn) return null;
  const turn = angleDelta(drawn.angle, next.angle);
  if (Math.hypot(next.x-drawn.x, next.y-drawn.y)<epsilon && Math.abs(turn)<epsilon) return null;
  // 每次从屏幕当前姿态接到新的权威姿态，包括松键、倒车和转向反打。
  return {x:drawn.x, y:drawn.y, angle:drawn.angle, turn};
}

function bulletMotion(prev, next, drawn) {
  if (!prev || !drawn || prev.owner !== next.owner || prev.bounces !== next.bounces ||
      (next.kind !== 'missile' && (prev.vx !== next.vx || prev.vy !== next.vy))) return null;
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
    this.target = this.blend = null;
  }
  accept(next, now, active, changedSeats = new Set()) {
    const prev = this.target, drawn = this.sample(now);
    const dt = next.tick - (prev?.tick ?? next.tick);
    const elapsed = now - this.received;
    if (active && prev && dt===0 && next.phase===prev.phase && next.seed===prev.seed &&
        next.round===prev.round && next.countdownTicks===prev.countdownTicks) {
      this.target=next;
      return;
    }
    this.target = next;
    this.received = now;
    this.blend = null;
    if (!active || !prev || next.phase !== 'playing' || next.countdownTicks || prev.countdownTicks ||
        prev.phase !== next.phase || prev.round !== next.round || prev.seed !== next.seed ||
        dt < 1 || dt > 3 || elapsed > 150) {
      return;
    }
    const tanks = new Map(), bullets = new Map();
    const prevTanks = indexById(prev.tanks);
    const drawnTanks = indexById(drawn.tanks);
    for (const tank of next.tanks) {
      const start = tankMotion(prevTanks.get(tank.id), tank, drawnTanks.get(tank.id));
      if (start) tanks.set(tank.id,start);
    }
    const prevBullets = indexById(prev.bullets), drawnBullets = indexById(drawn.bullets);
    for (const bullet of next.bullets) {
      const start = bulletMotion(prevBullets.get(bullet.id), bullet, drawnBullets.get(bullet.id));
      if (start) bullets.set(bullet.id,start);
    }
    if (tanks.size || bullets.size) {
      this.blend = {tanks,bullets,start:now,duration:Math.min(dt*tickMs, Math.max(16,elapsed+3), changedSeats.size ? tickMs : 2*tickMs)};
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
