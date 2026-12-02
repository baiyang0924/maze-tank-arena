import {supplies} from './supplies.js';
import {icon} from './icons.js';
import {stormModes,stormTiming} from './zone-view.js';
export const esc = (value) =>
  String(value ?? '').replace(
    /[&<>"']/g,
    (c) => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'})[c]
  );
export const types = {local: '本地真人', remote: '远程真人', bot: '内置人机', algorithm: '自定义算法'};
export const seatTitle = (id, index = 0) => '席位 ' + (/^p(\d+)$/.exec(id)?.[1] ?? index + 1);
export const levels = {easy: '入门', normal: '标准', hard: '困难', laika: '类 Laika', boss: '首领'};
const skins = {classic: '经典', heavy: '重装', scout: '侦察'};
const colors = ['#ffc247', '#83c8bd', '#df896b', '#b39bdc', '#8baede', '#b6c972', '#eaa4bc', '#c0bdb6'];
const names = ['玩家一号', '玩家二号', '玩家三号', '玩家四号'];
export const actNames = {forward: '前进', back: '后退', left: '左转', right: '右转', fire: '开火'};
const defaultRows = [
  ['KeyW', 'KeyS', 'KeyA', 'KeyD', 'Space'],
  ['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Enter'],
  ['KeyI', 'KeyK', 'KeyJ', 'KeyL', 'KeyO'],
  ['Numpad8', 'Numpad5', 'Numpad4', 'Numpad6', 'Numpad0'],
  ['KeyT', 'KeyG', 'KeyF', 'KeyH', 'KeyY'],
  ['Digit2', 'KeyX', 'KeyZ', 'KeyC', 'Digit1'],
  ['KeyU', 'KeyM', 'KeyN', 'Comma', 'Period'],
  ['Digit8', 'Digit5', 'Digit4', 'Digit6', 'Digit7'],
  ['KeyE', 'KeyR', 'KeyQ', 'KeyV', 'KeyB'],
  ['Digit3', 'Digit9', 'Digit0', 'Minus', 'Equal'],
  ['BracketLeft', 'Semicolon', 'KeyP', 'Quote', 'BracketRight'],
  ['Numpad7', 'Numpad1', 'Numpad3', 'Numpad9', 'Numpad2'],
  ['Home', 'End', 'PageUp', 'PageDown', 'Insert'],
  ['NumpadMultiply', 'NumpadDivide', 'NumpadSubtract', 'NumpadAdd', 'NumpadDecimal'],
  ['F2', 'F3', 'F4', 'F6', 'F7'],
  ['Backquote', 'Backslash', 'Slash', 'Delete', 'NumpadEnter'],
];
export const defaultKeys = () =>
  defaultRows.map((row) => Object.fromEntries(Object.keys(actNames).map((name, i) => [name, row[i]])));
export function loadKeys() {
  try {
    const data = JSON.parse(localStorage.getItem('ricochet.keys.v1'));
    if (
      Array.isArray(data) &&
      data.length >= 2 &&
      data.every((row) => Object.keys(actNames).every((k) => typeof row[k] === 'string'))
    )
      return [...data, ...defaultKeys().slice(data.length)];
  } catch {}
  return defaultKeys();
}
export function printKey(code) {
  return (
    {
      Space: '空格',
      Enter: '回车',
      ArrowUp: '↑',
      ArrowDown: '↓',
      ArrowLeft: '←',
      ArrowRight: '→',
      Backspace: '退格',
      ShiftLeft: '左 Shift',
      ShiftRight: '右 Shift',
      ControlLeft: '左 Ctrl',
      ControlRight: '右 Ctrl',
      AltLeft: '左 Alt',
      AltRight: '右 Alt',
      Comma: ',',
      Period: '.',
    }[code] || code.replace(/^Key|^Digit/, '').replace('Numpad', '数字区 ')
  );
}
export const defaults = {
  maxSeats: 8,
  cols: 10,
  rows: 7,
  seed: 1,
  targetScore: 3,
  roundSeconds: 75,
  stormMode: 'standard',
  maxRounds: 18,
  teams: false,
  friendlyFire: false,
  selfDamage: true,
  powerups: false,
  powerupBatch: 1,
  powerupLimit: 4,
  powerupSeconds: 5,
  powerupPool: Object.keys(supplies),
  tankSpeed: 64,
  turnSpeed: 3,
  bulletSpeed: 90,
  maxBounces: 7,
  bulletLife: 6,
  maxBullets: 5,
  difficulty: 'boss',
};
export function newSeat(index, type = 'bot') {
  const id = 'p' + (index + 1),
    color = colors[index % colors.length];
  return {
    id,
    name:
      type === 'local' || type === 'remote'
        ? names[index] || '玩家 ' + (index + 1)
        : type === 'algorithm'
          ? '自定义算法 ' + (index + 1)
          : '首领 ' + (index + 1),
    type,
    team: index + 1,
    color,
    barrel: index === 0 ? '#ffe5a3' : color,
    skin: ['classic', 'heavy', 'scout'][index % 3],
    difficulty: 'boss',
    enabled: true,
  };
}
export function preset(mode, defaultConfig = defaults) {
  const pair = {
    local: ['local', 'local'],
    online: ['local', 'remote'],
    algo: ['algorithm', 'bot'],
    quick: ['local', 'bot'],
  }[mode] || ['local', 'bot'];
  const seats = pair.map((t, i) => newSeat(i, t));
  if (pair[1] === 'bot') seats[1].name = '竞技场首领';
  return {
    config: {
      ...defaultConfig,
      ...(mode === 'quick' ? {powerups: true} : {}),
      seed: Math.floor(Math.random() * 1000000),
    },
    seats,
  };
}
const select = (choices, value) =>
  Object.entries(choices)
    .map(
      ([key, name]) =>
        '<option value="' +
        esc(key) +
        '" ' +
        (String(value) === key ? 'selected' : '') +
        '>' +
        esc(name) +
        '</option>'
    )
    .join('');
export function field(label, name, value, options = {}) {
  let el;
  if (options.choices) el = '<select name="' + name + '">' + select(options.choices, value) + '</select>';
  else
    el =
      '<input name="' +
      name +
      '" type="' +
      (options.type || 'text') +
      '" value="' +
      esc(value) +
      '" ' +
      (options.type === 'number'
        ? 'min="' + options.min + '" max="' + options.max + '" step="' + (options.step || 1) + '"'
        : '') +
      ' ' +
      (options.type === 'text' ? 'maxlength="24"' : '') +
      ' required>';
  return '<label class="field">' + label + el + '</label>';
}
const check = (name, label, on) =>
  '<label><input type="checkbox" name="' + name + '" ' + (on ? 'checked' : '') + '>' + label + '</label>';
const n = (label, name, value, min, max, step = 1) =>
  field(label, name, value, {type: 'number', min, max, step});

const supplyPresets = {
  sparse: {name:'稀少', powerupBatch:1, powerupLimit:2, powerupSeconds:12},
  standard: {name:'标准', powerupBatch:1, powerupLimit:4, powerupSeconds:5},
  rich: {name:'丰富', powerupBatch:2, powerupLimit:8, powerupSeconds:3},
  dense: {name:'密集', powerupBatch:4, powerupLimit:12, powerupSeconds:2},
};
const rates = ['powerupBatch','powerupLimit','powerupSeconds'];
function supplyFields(c, availablePool) {
  const supportsBatch = Object.hasOwn(c,'powerupBatch');
  const matched = Object.keys(supplyPresets).find(id=>rates.every(k=>supplyPresets[id][k]===c[k])) || 'custom';
  const choices = Object.fromEntries(Object.entries(supplyPresets).map(([id,preset])=>[id,preset.name]));
  choices.custom = '自定义';
  return '<fieldset class="supply-settings"'+(c.powerups?'':' hidden disabled')+'><legend>补给刷新</legend>'+
    '<div class="fields supply-rates">'+
    (supportsBatch ? field('刷新密度','supplyPreset',matched,{choices}) +
      n('每批数量（件）','powerupBatch',c.powerupBatch,1,8) +
      n('地面上限（件）','powerupLimit',c.powerupLimit,1,32) : '') +
    n('刷新间隔（秒）','powerupSeconds',c.powerupSeconds,1,60) +
    '</div><fieldset class="supply-pool"><legend>可刷新的道具</legend><div class="checks">'+
    availablePool.filter(k=>supplies[k]).map(k=>check('pool-'+k,supplies[k].name,c.powerupPool.includes(k))).join('')+
    '</div></fieldset></fieldset>';
}
export function updateSupplySettings(input) {
  const form=input.form;
  if(input.name==='powerups') {
    const panel=form.querySelector('.supply-settings');
    if(!input.checked) {
      for(const el of panel.querySelectorAll('input[type="number"]'))
        if(!el.validity.valid)el.value=el.defaultValue;
    }
    panel.hidden=panel.disabled=!input.checked;
    return;
  }
  const picker=form.elements.supplyPreset;
  if(!picker)return;
  if(input===picker && Object.hasOwn(supplyPresets,picker.value)) {
    for(const k of rates)form.elements[k].value=supplyPresets[picker.value][k];
  } else if(rates.includes(input.name)) picker.value='custom';
}
export function supplyRuleRows(c) {
  if(!c.powerups)return [['补给道具','关闭']];
  return [
    ['补给刷新','每 '+c.powerupSeconds+' 秒 · 每批 '+(c.powerupBatch??1)+' 件'],
    ['地面上限',(c.powerupLimit??4)+' 件'],
    ['道具种类',c.powerupPool.map(k=>supplies[k]?.name??k).join('、')],
  ];
}
export function configForm(draft, edit = false, availablePool = defaults.powerupPool) {
  const c = draft.config;
  return (
    '<form id="config-form"><div class="config-top"><h3>参赛席位</h3><button type="button" class="text-button" data-act="add-seat">' +
    icon('plus') +
    ' 添加席位</button></div>' +
    draft.seats
      .map(
        (s, i) =>
          '<details class="seat-editor" data-seat="' +
          i +
          '"><summary><span class="seat-swatch" style="--seat:' +
          esc(s.color) +
          '"></span><span class="tiny-id">' +
          esc(seatTitle(s.id, i)) +
          '</span><span class="summary-name">' +
          esc(s.name) +
          '</span><span class="seat-info">' +
          esc(types[s.type]) +
          (s.enabled === false ? ' · 停用' : '') +
          '</span></summary><div class="fields">' +
          field('名称', 'name', s.name, {type: 'text'}) +
          field('席位类型', 'type', s.type, {choices: types}) +
          field('内置难度', 'difficulty', s.difficulty, {choices: levels}) +
          n('队伍编号', 'team', s.team, 1, Math.max(16, c.maxSeats)) +
          field('车身颜色', 'color', s.color, {type: 'color'}) +
          field('炮管颜色', 'barrel', s.barrel, {type: 'color'}) +
          field('外观', 'skin', s.skin, {choices: skins}) +
          '<div class="checks">' +
          check('enabled', '参加对局', s.enabled !== false) +
          '</div></div></details>'
      )
      .join('') +
    '<h3 class="section-rule">比赛规则</h3><div class="fields">' +
    n('目标分数', 'targetScore', c.targetScore, 1, 20) +
    n('每回合时限（秒）', 'roundSeconds', c.roundSeconds, 5, 300) +
    (Object.hasOwn(c, 'stormMode') ? field('残局毒圈', 'stormMode', c.stormMode, {choices:stormModes}) : '') +
    n('地图种子', 'seed', c.seed, 0, 4294967295) +
    '</div>' +
    (Object.hasOwn(c, 'stormMode') ? '<p class="hint storm-timing">'+stormTiming(c.stormMode,c.roundSeconds)+'</p>' : '') +
    '<div class="checks">' +
    check('teams', '组队对抗', c.teams) +
    check('powerups', '启用道具', c.powerups) +
    check('selfDamage', '反弹可自伤', c.selfDamage) +
    check('friendlyFire', '友军伤害', c.friendlyFire) +
    '</div>' +
    supplyFields(c,availablePool) +
    '<details class="advanced"><summary>' +
    icon('tune') +
    ' 高级选项</summary><div class="advanced-contents"><div class="fields">' +
    n('迷宫列数', 'cols', c.cols, 4, 20) +
    n('迷宫行数', 'rows', c.rows, 4, 16) +
    n('最大回合数', 'maxRounds', c.maxRounds, 1, 100) +
    n('席位上限', 'maxSeats', c.maxSeats, 2, 16) +
    n('坦克速度', 'tankSpeed', c.tankSpeed, 30, 180) +
    n('转向速度（弧度/秒）', 'turnSpeed', c.turnSpeed, 1, 8, 0.1) +
    n('炮弹速度', 'bulletSpeed', c.bulletSpeed, 60, 900) +
    n('反弹次数上限', 'maxBounces', c.maxBounces, 0, 30) +
    n('炮弹寿命（秒）', 'bulletLife', c.bulletLife, 1, 20) +
    n('每车在场炮弹数', 'maxBullets', c.maxBullets, 1, 20) +
    field('默认人机难度', 'difficulty', c.difficulty, {choices: levels}) +
    '</div></div></details>' +
    '<div class="error" id="config-error" role="alert"></div><div class="form-end"><button type="button" class="btn subtle" data-act="defaults">' +
    icon('rewind') +
    ' 恢复默认</button><button class="btn primary" type="submit" data-test="create-room">' +
    icon(edit ? 'tune' : 'plus') +
    (edit ? ' 保存房间设置' : ' 创建对局') +
    '</button></div></form>'
  );
}
// 编辑器按席位分别读取同名字段，避免把两辆坦克的名称或颜色串在一起。
export function readForm(form, previous) {
  const config = {...previous.config};
  for (const k of Object.keys(config)) {
    const input = form.querySelector('[name="' + k + '"]:not(.seat-editor *)');
    if (!input) continue;
    config[k] =
      input.type === 'checkbox' ? input.checked : input.type === 'number' ? Number(input.value) : input.value;
  }
  config.powerupPool = Object.keys(supplies).filter((k) => form.elements['pool-' + k]?.checked);
  const seats = [...form.querySelectorAll('[data-seat]')].map((row, i) => {
    const s = {...previous.seats[i]};
    for (const el of row.querySelectorAll('[name]'))
      s[el.name] =
        el.type === 'checkbox' ? el.checked : el.type === 'number' ? Number(el.value) : el.value.trim();
    return s;
  });
  return {config, seats};
}
export function wireSeats(draft) {
  return draft.seats.filter((s) => s.enabled !== false).map(({enabled, ...seat}) => seat);
}
export function keyPanel(keys, count = 2) {
  const rows = keys.slice(0, count);
  return (
    '<p class="hint">点击键位后按下新按键。多人同屏时，每名玩家使用一行按键。修改会保存在此浏览器中。</p><div class="keys-wrap section-rule"><div class="key-row header"><span>本机玩家</span>' +
    Object.values(actNames)
      .map((v) => '<span>' + v + '</span>')
      .join('') +
    '</div>' +
    rows
      .map(
        (row, i) =>
          '<div class="key-row"><strong>' +
          String(i + 1).padStart(2, '0') +
          '</strong>' +
          Object.keys(actNames)
            .map(
              (k) =>
                '<button class="btn" data-keyrow="' +
                i +
                '" data-keyact="' +
                k +
                '">' +
                esc(printKey(row[k])) +
                '</button>'
            )
            .join('') +
          '</div>'
      )
      .join('') +
    '</div><div id="key-feedback" class="hint" role="status"></div><div class="form-end">' +
    (count < keys.length ? '<button class="btn" data-act="more-keys">显示更多玩家</button>' : '') +
    '<button class="btn" data-act="reset-keys">' +
    icon('rewind') +
    ' 恢复默认键位</button></div>'
  );
}
