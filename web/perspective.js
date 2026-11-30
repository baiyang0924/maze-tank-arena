import {esc, printKey} from './settings.js';
import {icon} from './icons.js';

const styles = {
  self: {kind: 'self', symbol: '▼', color: '#ffe17c'},
  ally: {kind: 'ally', symbol: '◇', color: '#98e8ff'},
  enemy: {kind: 'enemy', symbol: '△', color: '#ffa99a'},
  neutral: {kind: 'neutral', symbol: '○', color: '#d6d9c8'},
};

export function tankRoles(tanks, owned = [], teams = false) {
  const drivers = owned.map((id) => tanks.find((t) => t.id === id)).filter(Boolean);
  const shared = new Set(drivers.map((t) => t.team)).size > 1;
  return new Map(
    tanks.map((t) => {
      const i = drivers.findIndex((d) => d.id === t.id);
      const allies = teams ? drivers.flatMap((d, index) => (d.team === t.team ? [index + 1] : [])) : [];
      if (i >= 0)
        return [t.id, {...styles.self, label: drivers.length === 1 ? '我' : '我·' + (i + 1), driver: i}];
      if (!drivers.length) return [t.id, {...styles.neutral, label: teams ? '队伍 ' + t.team : '参赛者'}];
      if (allies.length)
        return [t.id, {...styles.ally, label: shared ? '我·' + allies.join('/') + '的队友' : '队友'}];
      return [t.id, {...styles.enemy, label: '敌方'}];
    })
  );
}

export function scoreCards(s, roles, keys = []) {
  return s.tanks
    .map((t) => {
      const role = roles.get(t.id),
        driver = keys[role.driver];
      const controls = driver
        ? '<small class="score-controls">' +
          esc([driver.forward, driver.back, driver.left, driver.right].map(printKey).join(' / ')) +
          ' · ' +
          esc(printKey(driver.fire)) +
          '开火</small>'
        : '';
      const effects =
        t.alive && t.shield ? '<span class="fx-chip shield">' + icon('shield') + ' 护盾 ×1 · 本回合有效</span>' : '';
      const rapid =
        t.alive && t.rapid
          ? '<span class="fx-chip rapid">' + icon('rapid') + ' 速射 ' + Math.ceil(t.rapid / 30) + ' 秒</span>'
          : '';
      const rounds =
        t.ammoLimit != null && t.alive
          ? '<small class="score-ammo">' +
            (rapid ? '速射炮' : '标准炮') +
            ' · 在途 ' +
            esc(t.bulletsInFlight ?? 0) +
            '/' +
            esc(t.ammoLimit) +
            (s.powerups && !t.shield ? ' · 无护盾' : '') +
            '</small>'
          : '';
      return (
        '<article class="score-row relation-card ' +
        role.kind +
        (t.alive ? '' : ' dead') +
        '" data-relationship="' +
        role.kind +
        '"><span class="score-info"><span class="score-who"><span class="relation-tag">' +
        role.symbol +
        ' ' +
        esc(role.label) +
        '</span><span class="seat-swatch" style="--seat:' +
        esc(t.color) +
        '"></span><strong>' +
        esc(t.name) +
        '</strong></span><small class="score-life">' +
        (t.alive ? '存活' : '已击毁') +
        (s.teams && role.kind !== 'neutral' ? ' · 队伍 ' + t.team : '') +
        '</small>' +
        controls +
        rounds +
        (s.powerups || effects || rapid ? '<span class="fx-chips">' + effects + rapid + '</span>' : '') +
        '</span><b>' +
        esc(t.score) +
        '</b></article>'
      );
    })
    .join('');
}

export function itemGuide(config) {
  const status = config
    ? config.powerups
      ? '本局已开启 · 补给间隔 ' +
        config.powerupSeconds +
        ' 秒 · 启用' +
        config.powerupPool.map((x) => (x === 'shield' ? '护盾' : '速射')).join('、')
      : '本局采用经典规则，道具已关闭。'
    : '房主可以在创建对局或房间设置中开启道具。';
  return (
    '<p class="hint">' +
    esc(status) +
    '</p><div class="guide-items"><article><span class="guide-icon shield">' +
    icon('shield') +
    '</span><div><h3>护盾</h3><p>驶过盾牌图标，即可获得一层护盾。下一次中弹会消耗护盾，反弹自伤也能抵挡。护盾持续到抵挡命中或回合结束。已有护盾时再次经过会将补给留在地面。</p></div></article>' +
    '<article><span class="guide-icon rapid">' +
    icon('rapid') +
    '</span><div><h3>速射</h3><p>驶过双箭头图标，立即获得 8 秒速射。按住原来的开火键即可连射，发射间隔由约 0.43 秒缩短到 0.17 秒，在场炮弹上限增加 3 发。再次拾取会把计时刷新至 8 秒。</p></div></article></div><p class="hint">补给会在新回合清空。已经发出的速射弹会继续飞行。</p>'
  );
}

export function itemNotice(event, state) {
  const name = state.tanks.find((t) => t.id === event.id)?.name;
  if (!name) return '';
  if (event.type === 'pickup')
    return (
      name +
      (event.item === 'shield'
        ? ' 拾取护盾，可抵挡一次命中'
        : event.refreshed
          ? ' 刷新速射时间'
          : ' 拾取速射，按住开火键连射')
    );
  if (event.type === 'shield') return name + ' 的护盾已挡下一发炮弹';
  if (event.type === 'powerupEnd') {
    const kind = event.item === 'shield' ? '护盾' : '速射';
    return (
      name +
      ' 的' +
      kind +
      ({expired: '时间结束', destroyed: '随坦克击毁而结束', roundEnd: '随回合结束'}[event.reason] || '已结束')
    );
  }
  if (event.type === 'shot' && event.rapid) return name + ' 发射速射弹';
  return '';
}
