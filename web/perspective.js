import {supplies} from './supplies.js';
import {esc, printKey} from './settings.js';
import {icon} from './icons.js';

const styles = {
  self: {kind: 'self', symbol: '▼', color: '#ffe17c'},
  ally: {kind: 'ally', symbol: '◇', color: '#98e8ff'},
  enemy: {kind: 'enemy', symbol: '△', color: '#ffa99a'},
  neutral: {kind: 'neutral', symbol: '○', color: '#d6d9c8'},
};

const teamColors = ['#65dcff','#ff8c79','#f6d669','#c7a0ff','#86e7a0','#ff9ddd','#ffa85b','#92b7ff',
  '#55d1b1','#e9bda6','#c7df68','#94dedb','#f29aae','#d4bf79','#a4ade1','#e6eae1'];

export function tankRoles(tanks, owned = [], teams = false) {
  const drivers = owned.map((id) => tanks.find((t) => t.id === id)).filter(Boolean);
  const shared = new Set(drivers.map((t) => t.team)).size > 1;
  return new Map(
    tanks.map((t) => {
      const asRole = (style,label,driver) => [t.id,{...style,label,driver,
        ...(teams ? {team:t.team,color:teamColors[t.team-1]} : {})}];
      const i = drivers.findIndex((d) => d.id === t.id);
      const allies = teams ? drivers.flatMap((d, index) => (d.team === t.team ? [index + 1] : [])) : [];
      if (i >= 0)
        return asRole(styles.self, drivers.length === 1 ? '我' : '我·' + (i + 1),i);
      if (!drivers.length) return asRole(styles.neutral, teams ? '队伍 ' + t.team : '参赛者');
      if (allies.length)
        return asRole(styles.ally,shared ? '我·' + allies.join('/') + '的队友' : '队友');
      return asRole(styles.enemy,'敌方');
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
      const boost=t.alive && t.boost ? '<span class="fx-chip boost">'+icon('boost')+' 涡轮 '+Math.ceil(t.boost/30)+' 秒</span>' : '';
      const equipped = supplies[t.weapon];
      const loaded = equipped ? '<span class="loadout" style="--weapon:'+equipped.color+'">'+icon(t.weapon)+
        esc(equipped.name)+(t.weapon==='mine' && t.weaponAmmo!=null ?
          ' <span class="loadout-ammo">· 剩余 '+esc(t.weaponAmmo)+'/5 枚</span>' : '')+'</span>' : '';
      const mineSlots = t.mineLimit && (t.activeMines || t.weapon==='mine') ?
        '<span>在场雷 '+esc(t.activeMines)+'/'+esc(t.mineLimit)+'</span>'+
        (t.weapon==='mine' && t.activeMines>=t.mineLimit?'<span class="ammo-wait">等待空雷位</span>':'') : '';
      const rounds =
        t.ammoLimit != null && t.alive
          ? '<small class="score-ammo">' +
            (loaded || (rapid ? '速射炮' : '标准炮'))+'<span class="ammo-status">' +
            (t.weapon==='mine' ? '' : '<span>在途 '+esc(t.bulletsInFlight ?? 0)+'/'+esc(t.ammoLimit)+'</span>') +
            mineSlots +
            '</span>' +
            '</small>'
          : '';
      return (
        '<article class="score-row relation-card ' +
        role.kind +
        (t.alive ? '' : ' dead') +
        '" style="--relation:'+role.color+'" data-relationship="' +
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
        (s.powerups || effects || rapid || boost ? '<span class="fx-chips">' + effects + rapid + boost + '</span>' : '') +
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
      ? '本局每 ' +
        config.powerupSeconds + ' 秒最多投放 '+(config.powerupBatch??1)+' 件补给，场上最多 '+(config.powerupLimit??4)+' 件。'
      : '本局采用经典规则，道具已关闭。'
    : '房主可以在创建对局或房间设置中开启道具。';
  const entries = Object.entries(supplies).map(([key, value]) => {
    const off = config && (!config.powerups || !config.powerupPool.includes(key));
    const action = ['shield','rapid','boost'].includes(key) ? '自动生效' : key==='mine' ? '五枚装' : key==='burst' ? '一次三连发' : key==='pulse' ? '主动拦截' : '单发装填';
    return '<article style="--weapon:'+value.color+'"><div class="guide-top"><span class="guide-icon">'+
      icon(key)+'</span><div><h3>'+value.name+'</h3><small>'+action+(off?' · 本局关闭':'')+
      '</small></div></div><p>'+value.text+'</p></article>';
  });
  return (
    '<p class="hint">' +
    esc(status) +
    ' 驶过图标拾取，用平常的开火键使用已装填武器。一次可携带一种特殊武器，还能叠加护盾、速射和涡轮推进。</p>'+
    '<div class="guide-items">'+entries.join('')+'</div>'
  );
}

export function itemNotice(event, state) {
  const name = state.tanks.find((t) => t.id === event.id)?.name;
  if (!name) return '';
  if (event.type === 'pulse') return name+' 释放拦截脉冲，清除 '+event.removed+' 枚来弹';
  if (event.type === 'pickup' && event.item==='boost') return name+(event.refreshed?' 刷新推进时间':' 启动涡轮，移动提速 5 秒');
  if (event.type === 'pickup' && !['shield','rapid'].includes(event.item))
    return name+' 已装填'+(supplies[event.item]?.name || '武器')+(event.item==='mine'?' ×5，按开火键逐枚布设':'，按开火键使用');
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
    const kind = supplies[event.item]?.name || '道具';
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
