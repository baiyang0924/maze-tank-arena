import {DirectPlay} from './direct-play.js';
import {viewSwitch,focusButton,setCameraMode,cameraSettings,nextFocus,resetFocus,showFocus} from './view-mode.js';
import {BattleSound} from './sound.js';
import {icon, hydrateIcons} from './icons.js';
import {
  esc,
  seatTitle,
  types,
  levels,
  actNames,
  defaultKeys,
  loadKeys,
  printKey,
  defaults,
  preset,
  newSeat,
  configForm,
  updateSupplySettings,
  supplyRuleRows,
  readForm,
  wireSeats,
  keyPanel,
} from './settings.js';
import {mountPreview} from './preview.js';
import {drawBoard} from './board.js';
import {stormRule, stormTiming, zoneNotice, displayZoneNotice} from './zone-view.js';
import {LiveMotion} from './controls.js';
import {WanMotion} from './wan-motion.js';
import {GuestDrive} from './guest-drive.js';
import {StateReader} from './state-stream.js';
import {arenaFullscreen} from './fullscreen.js';
import {tankRoles, scoreCards, itemGuide, itemNotice} from './perspective.js';

const $ = (s) => document.querySelector(s),
  main = $('#main'),
  modal = $('#modal'),
  content = $('#modal-content');
const button = (action, label, symbol, style = '') =>
  '<button type="button" class="btn ' +
  style +
  '" data-act="' +
  action +
  '">' +
  (symbol ? icon(symbol) : '') +
  label +
  '</button>';
const sectionTitle = (label, en) => '<h2>' + label + '<small class="en-heading">' + en + '</small></h2>';
const storeKey = 'ricochet.room.v1';
let directPlay;
let ws,
  retryTimer,
  retry = 0,
  connected = false,
  resuming = false,
  info = {defaultConfig: defaults},
  room = null,
  player = null,
  state = null,
  view = '',
  modalKind = '',
  preview = null,
  toastTimer;
let autoStart = false,
  waiting = false,
  draft = null,
  draftMode = '',
  editing = false,
  keys = loadKeys(),
  keyCount = 2,
  capture = null;
let lastSaved = null,
  archiveRecords = [],
  leaderboard = [],
  requestId = 0,
  statsTick = -1,
  replay = null,
  historyPage = 1;
let roomError = '',
  seq = 0,
  pressed = new Set(),
  pointers = new Map(),
  lastActions = new Map(),
  displayedTick = -1;
const sound = new BattleSound();
const aimPreference = 'ricochet.aimAssist.v1';
let aimAssist = false;
try { aimAssist = localStorage.getItem(aimPreference) === 'on'; } catch {}
for(const gesture of ['pointerdown','keydown','click']) document.addEventListener(gesture,()=>sound.unlock(),{capture:true});
document.addEventListener('visibilitychange',()=>{if(document.hidden)sound.silence();});
const localMotion=new LiveMotion(), wanMotion=new WanMotion(), guestDrive=new GuestDrive();
let motion=localMotion,drivePhysics;
const changedSeats=new Set();
function loadDrivePhysics() {
  drivePhysics??=import('../engine/drive.mjs').then(module=>{guestDrive.physics=module;}).catch(()=>{});
}
let animation = 0, liveRoles, finalEffectsAt = 0;
let effectFeed = [],
  rapidShots = new Map(),
  announceUntil = -1;
function captureFeedback(next) {
  if (!state || next.tick < state.tick || next.round !== state.round) {
    effectFeed = [];
    rapidShots.clear();
    announceUntil = -1;
  }
  if (state?.countdownTicks > 0 && !next.countdownTicks && state.round === next.round)
    announceUntil = next.tick + 33;
  if (state?.tick === next.tick && state.round === next.round) return;
  for (const event of next.events || []) {
    const message = event.type === 'stormElimination'
      ? (next.tanks.find(t=>t.id===event.victim)?.name ?? '坦克') + ' 被毒圈淘汰'
      : itemNotice(event, next);
    if (!message) continue;
    if (event.type === 'shot') {
      if (next.tick - (rapidShots.get(event.id) ?? -10000) < 90) continue;
      rapidShots.set(event.id, next.tick);
    }
    effectFeed.unshift({tick: next.tick, message, icon:event.type==='stormElimination'?'zone':'layers'});
    effectFeed = effectFeed.slice(0, 4);
  }
}
const phaseName = {lobby: '等待开局', playing: '对局进行中', paused: '已暂停', finished: '比赛结束'};
const fullscreen=arenaFullscreen(()=>{if(view==='game')drawLive(true);},toast);
function saveSession(value) {
  try {
    if (value) sessionStorage.setItem(storeKey, JSON.stringify(value));
    else sessionStorage.removeItem(storeKey);
  } catch {}
}
function getSession() {
  try {
    return JSON.parse(sessionStorage.getItem(storeKey));
  } catch {
    return null;
  }
}
function setOnline(status) {
  connected = status;
  const el = $('#service');
  el.title='';
  el.className = 'service ' + (status ? 'online' : 'offline');
  el.querySelector('span').textContent = status ? '服务在线' : '重新连接中';
}
function toast(message) {
  const el = $('#toast');
  el.textContent = message;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.hidden = true;
  }, 3800);
}
function userError(message) {
  roomError = message;
  waiting = false;
  autoStart = false;
  const el = $('#config-error') || $('#join-error') || $('#room-error');
  if (el) {
    el.textContent = message;
    el.hidden = false;
  } else toast(message);
}
async function json(url) {
  const res = await fetch(url, {cache: 'no-store'});
  if (!res.ok) throw Error('读取失败（' + res.status + '）');
  return res.json();
}
function send(data) {
  if (ws?.readyState !== WebSocket.OPEN) {
    userError('服务暂时离线，正在重连。');
    return false;
  }
  if(['join','create','resume'].includes(data.type))data={...data,stateStream:1};
  directPlay?.up(data);
  ws.send(JSON.stringify(data));
  return true;
}
function joinFromInvite() {
  const code=info.sharedRoom||new URL(location.href).searchParams.get('room');
  if(connected && !getSession() && !room && view==='home' && !modal.open && /^\d{6}$/.test(code||''))openJoin(code);
}
function connect() {
  clearTimeout(retryTimer);
  try {
    ws = new WebSocket((location.protocol === 'https:' ? 'wss:' : 'ws:') + '//' + location.host + '/ws');
  } catch {
    setOnline(false);
    return;
  }
  ws.addEventListener('open', () => {
    retry = 0;
    setOnline(true);
    const session = getSession();
    resuming = !!session;
    if (session) send({type: 'resume', code: session.code, token: session.token});
    else joinFromInvite();
  });
  const feedback={
    ack:frame=>send({type:'stateAck',frame}),
    sync:()=>send({type:'stateSync'})
  };
  let streamReader=new StateReader(feedback);
  const routes=new DirectPlay(ws,receiveGame,(name,ms)=>{
    const el=$('#service');
    if(!connected || !room || !el)return;
    el.querySelector('span').textContent=name+' · '+ms+' ms';
    el.title='到房主的往返延迟';
  });
  directPlay=routes;
  ws.addEventListener('message',event=>{
    let m;try{m=JSON.parse(event.data);}catch{return;}
    if(!routes.consume(m))receiveGame(m);
  });
  function receiveGame(m) {
    if(m.type==='welcome')streamReader=new StateReader(feedback);
    m=streamReader.read(m);
    if(!m)return;
    if (m.type === 'internet') {
      window.dispatchEvent(new CustomEvent('arena:internet', {detail: m}));
      return;
    }
    if (m.type === 'welcome') {
      const same = player?.code === m.code;
      resuming = false;
      player = m;
      serviceInfoReady.then(()=>{
        if(player===m && directPlay===routes && info.features?.directPlay && info.sharedRoom===m.code)routes.guest();
      });
      seq = same ? seq : 0;
      saveSession({code: m.code, token: m.token});
      roomError = '';
      if (modal.open) modal.close();
      if (!same) {lastSaved=null;resetFocus();}
      return;
    }
    if (m.type === 'room') {
      const oldPhase = room?.phase,
        oldCode = room?.code;
      room = m.room;
      waiting = false;
      if (room.phase === 'lobby' && (oldPhase !== 'lobby' || oldCode !== room.code)) state = null;
      if (oldPhase === 'finished' && room.phase !== 'finished') lastSaved = null;
      if (oldPhase !== room.phase || oldCode !== room.code) {
        clearInput();
        resetLiveMotion(oldCode === room.code && room.phase === 'finished');
      }
      if (['home', 'room', 'game', ''].includes(view)) {
        if (room.phase === 'lobby') showRoom();
        else if (view !== 'game') showGame();
        else if (oldPhase !== room.phase) drawLive(true);
      }
      if (autoStart && room.phase === 'lobby') {
        autoStart = false;
        send({type: 'start'});
      }
      return;
    }
    if (m.type === 'state') {
      sound.update(state,m.state,view==='game' && room?.phase!=='paused' && !document.hidden,cameraSettings(m.state,localOwners()));
      captureFeedback(m.state);
      if (m.state.phase === 'finished' && state?.phase !== 'finished') finalEffectsAt = performance.now();
      state = m.state;
      if (view === 'game') {
        const now=performance.now(),active=connected && room?.phase==='playing' && !document.hidden;
        const wan=Number.isSafeInteger(m.inputSeq);
        motion=wan?wanMotion:localMotion;
        motion.accept(state,now,active,changedSeats);
        if(wan && player?.role==='player' && active) {
          loadDrivePhysics();
          if(guestDrive.accept(state,player.seatIds[0],room.config,m.inputSeq,m.inputTick,now))
            lastActions.clear();
        } else guestDrive.clear();
        changedSeats.clear();
        if (!lastActions.size && localOwners().length) sendInputs();
        drawLive();
        if (modalKind === 'stats' && modal.open && state.tick - statsTick >= 15) {
          statsTick = state.tick;
          renderStats();
        }
      }
      return;
    }
    if (m.type === 'saved') {
      lastSaved = m.id;
      if (view === 'game') drawLive(true);
      return;
    }
    if (m.type === 'left') {
      const message = roomError;
      clearRoom();
      hideModal();
      home();
      if (message) toast(message);
      return;
    }
    if (m.type === 'error') {
      if (resuming) {
        resuming = false;
        clearRoom();
        home();
      }
      userError(m.message || '操作失败');
      return;
    }
  }
  ws.addEventListener('error', () => setOnline(false));
  ws.addEventListener('close', () => {
    routes.reset();
    setOnline(false);
    waiting = false;
    autoStart = false;
    clearInput();
    resetLiveMotion();
    if (room) toast('连接中断，正在尝试返回原房间。');
    retryTimer = setTimeout(connect, Math.min(4000, 500 * 2 ** Math.min(3, retry++)));
  });
}
function clearRoom() {
  directPlay?.reset(true);if(connected)setOnline(true);
  effectFeed = [];
  rapidShots.clear();
  announceUntil = -1;
  room = null;
  state = null;
  player = null;
  lastSaved = null;
  roomError = '';
  seq = 0;
  saveSession(null);
  clearInput();
  resetLiveMotion();
}
function setView(next) {
  if(view==='game' && next!=='game')void fullscreen.exit();
  if(next!==view && (next==='game'||next==='replay'))resetFocus();
  if (view === 'game' && next !== 'game') {
    releaseInputs();
    resetLiveMotion();
  }
  if (preview) {
    preview.destroy();
    preview = null;
  }
  if (replay && next !== 'replay') {
    replay.playing = false;
    replay.generation++;
    replay = null;
  }
  view = next;
  document
    .querySelectorAll('.navbtn')
    .forEach((b) =>
      b.classList.toggle(
        'active',
        b.dataset.go ===
          (next === 'history' || next === 'replay' ? 'history' : next === 'keys' ? 'keys' : 'home')
      )
    );
}
function showModal(kind, title, kicker, html) {
  releaseInputs();
  modalKind = kind;
  capture = null;
  $('#modal-title').textContent = title;
  $('#modal-kicker').textContent = kicker;
  content.innerHTML = html;
  if (!modal.open) modal.showModal();
}
function hideModal() {
  if (modal.open) modal.close();
}
modal.addEventListener('close', () => {
  // 关闭通知可以落后于重新开窗或恢复驾驶，开窗时已释放旧按键。
  if (modal.open) return;
  modalKind = '';
  capture = null;
});
$('#modal-close').onclick = hideModal;
modal.addEventListener('click', (e) => {
  if (e.target === modal) {
    const r = modal.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) hideModal();
  }
});
function home() {
  if (room) {
    room.phase === 'lobby' ? showRoom() : showGame();
    return;
  }
  setView('home');
  const mode = (act, color, symbol, title, desc) =>
    '<button data-act="' +
    act +
    '" class="mode-card" style="--accent:' +
    color +
    '"><span class="mode-icon">' +
    icon(symbol) +
    '</span><span class="mode-text"><strong>' +
    title +
    '</strong><small>' +
    desc +
    '</small></span>' +
    icon('diag') +
    '</button>';
  const key = keys[0];
  main.innerHTML =
    '<section class="hero"><img class="hero-art" src="/art/arena-keyart.webp" alt="" fetchpriority="high"><div class="hero-copy"><div class="hero-kicker">迷宫坦克竞技场</div><h1><span class="hero-title-line">RICOCHET</span> <em>ARENA</em></h1><p>进入迷宫挑战首领，或与好友组队交锋。</p><div class="hero-buttons">' +
    button('quick', '快速开战', 'play', 'primary') +
    button('join', '加入房间', 'enter', 'subtle') +
    '</div></div></section>' +
    '<section class="home-section"><div class="section-heading">' +
    '<h2>对战模式</h2>' +
    '</div><div class="mode-grid">' +
    mode('mode-local', '#f6bd57', 'users', '本地对战', '同屏切磋，或挑战内置人机') +
    mode('mode-online', '#96c9ad', 'network', '联机房间', '使用房间码与好友同场竞技') +
    mode('mode-algo', '#b3b0d0', 'chip', '算法竞技', '接入自定义算法，挑战首领') +
    '</div></section>' +
    '<div class="home-bottom"><section class="panel preview-panel"><div class="panel-head"><div class="panel-title">'+
    icon('crosshair')+'<strong>战场预览</strong></div><button class="icon-btn" data-act="preview" aria-label="暂停战场预览">'+icon('pause')+
    '</button></div><div class="map-preview"><canvas id="preview" aria-label="铸造车间中的三款坦克与弹墙演示"></canvas></div></section>'+
    '<div class="home-reference"><section class="panel"><div class="panel-head"><div class="panel-title">' +
    icon('keys') +
    '<strong>操作速览</strong></div><button class="text-button" data-go="keys">修改键位 ' +
    icon('arrow') +
    '</button></div><div class="key-guide"><div class="key-group"><kbd>' +
    esc(printKey(key.forward)) +
    '</kbd><kbd>' +
    esc(printKey(key.back)) +
    '</kbd> 前进 / 后退</div><div class="key-group"><kbd>' +
    esc(printKey(key.left)) +
    '</kbd><kbd>' +
    esc(printKey(key.right)) +
    '</kbd> 左右旋转</div><div class="key-group"><kbd>' +
    esc(printKey(key.fire)) +
    '</kbd> 开火</div></div></section>' +
    '<section class="panel"><div class="panel-head"><div class="panel-title">' +
    icon('target') +
    '<strong>武器与规则</strong></div><button class="text-button" data-act="rules">查看规则 ' +
    icon('arrow') +
    '</button></div><p class="home-rule">每回合最后存活的一方得分。开进补给图标拾取道具，按开火键使用特殊武器。</p>'+
    '<button class="text-button" data-act="items">'+icon('layers')+' 道具图鉴</button></section></div></div>';
  preview = mountPreview($('#preview'));
  if (preview.paused) setPreviewButton(true);
}
function setPreviewButton(paused) {
  const el = $('[data-act="preview"]');
  el.innerHTML = icon(paused ? 'play' : 'pause');
  el.setAttribute('aria-label', (paused ? '播放' : '暂停') + '战场预览');
}
function openConfig(mode, edit = false) {
  if (edit && (!room || player?.role !== 'host')) return;
  editing = edit;
  draftMode = mode;
  draft = edit
    ? {
        config: structuredClone(room.config),
        seats: room.seats.map((s) => ({...newSeat(0), ...s, enabled: true})),
      }
    : preset(mode, info.defaultConfig);
  const title = edit
    ? '房间设置'
    : {local: '本地对战', online: '创建联机房间', algo: '算法竞技', quick: '快速开战'}[mode];
  showModal('config', title, 'MATCH SETUP', configForm(draft, edit,info.defaultConfig.powerupPool));
}
function openJoin(inviteCode = '') {
  showModal(
    'join',
    '加入房间',
    'JOIN ROOM',
    '<form id="join-form"><div class="fields">' +
      '<label class="field">房间码<input name="code" id="join-code" placeholder="输入房主分享的房间码" maxlength="12" autocomplete="off" autocapitalize="characters" required></label>' +
      '<label class="field">进入方式<select name="role"><option value="player">参赛玩家</option><option value="spectator">旁观对局</option></select></label><label class="field">指定席位（可选）<input name="seatId" placeholder="自动分配，可填席位数字" inputmode="numeric" maxlength="2" pattern="[1-9][0-9]?" autocomplete="off"></label></div><div id="join-error" class="error" role="alert"></div><div class="form-end"><button type="submit" class="btn primary">' +
      icon('enter') +
      ' 加入房间</button></div></form>'
  );
  $('#join-code').value = inviteCode;
  $('#join-code').focus();
}
function roomRules(c) {
  const list = [
    ['目标分数', c.targetScore + ' 分'],
    ['回合时限', c.roundSeconds + ' 秒'],
    ...(Object.hasOwn(c, 'stormMode') ? [['残局毒圈', stormRule(c)]] : []),
    ['迷宫尺寸', c.cols + ' × ' + c.rows],
    ['随机种子', c.seed],
    ['组队模式', c.teams ? '开启' : '关闭'],
    ['友军伤害', c.friendlyFire ? '开启' : '关闭'],
    ['反弹自伤', c.selfDamage ? '开启' : '关闭'],
    ...supplyRuleRows(c),
  ];
  return (
    '<dl class="rule-list">' +
    list.map(([k, v]) => '<div><dt>' + k + '</dt><dd>' + esc(v) + '</dd></div>').join('') +
    '</dl>'
  );
}
function localOwners() {
  if (!room || !player) return [];
  if (player.role === 'host') return room.seats.filter((s) => s.type === 'local').map((s) => s.id);
  if (player.role === 'player') return player.seatIds || [];
  return [];
}
function showRoom() {
  if (!room) return;
  setView('room');
  const host = player?.role === 'host',
    me = localOwners(),
    ready = me.length && room.seats.find((s) => s.id === me[0])?.ready;
  const status = (s) =>
    s.type === 'bot'
      ? '已就绪'
      : !s.connected
        ? '等待接入'
        : s.ready
          ? '已就绪'
          : s.type === 'local'
            ? '房主在线'
            : '等待准备';
  const list = room.seats
    .map(
      (s) =>
        '<div class="room-seat"><span class="seat-swatch" style="--seat:' +
        esc(s.color) +
        '"></span><span class="tiny-id">' +
        esc(seatTitle(s.id)) +
        '</span><div class="seat-name"><strong>' +
        esc(s.name) +
        '</strong><div class="hint">' +
        esc(types[s.type]) +
        (s.type === 'bot' ? ' · ' + esc(levels[s.difficulty] || s.difficulty) : '') +
        (room.config.teams ? ' · 队伍 ' + esc(s.team) : '') +
        '</div></div><span class="label-chip ' +
        (status(s) === '已就绪' ? '' : 'wait') +
        '">' +
        status(s) +
        '</span></div>'
    )
    .join('');
  const lan = Array.isArray(player?.lan) ? player.lan : Array.isArray(info.lan) ? info.lan : [];
  const localHost = ['localhost', '127.0.0.1', '[::1]'].includes(location.hostname);
  const address = localHost ? lan[0] || location.origin : location.origin;
  // 密钥仅传给房主。优先使用浏览器当前服务地址，保证本机运行的示例可直接接入。
  const access =
    host && room.algorithmKeys
      ? room.seats
          .filter((s) => s.type === 'algorithm' && room.algorithmKeys[s.id])
          .map(
            (s) =>
              '<div class="rule-line"><div class="hint">' +
              esc(s.name) +
              ' · ' +
              esc(seatTitle(s.id)) +
              '</div>' +
              (address !== location.origin
                ? '<label class="field">算法运行位置<select data-bot-address><option value="' +
                  esc(location.origin) +
                  '">这台电脑</option><option value="' +
                  esc(address) +
                  '">同一网络的其他电脑</option></select></label>'
                : '') +
              '<div class="copy-input"><input type="password" value="' +
              esc(
                JSON.stringify({
                  url: location.origin.replace(/^http/, 'ws') + '/ws',
                  code: room.code,
                  seat: s.id,
                  key: room.algorithmKeys[s.id],
                })
              ) +
              '" aria-label="算法接入信息" readonly>' +
              button('copy-prev', '复制接入信息', 'copy', 'tiny') +
              '</div><p class="hint">双击 bots/连接算法.bat，粘贴这段信息。请只发给该席位的算法作者。</p></div>'
          )
          .join('')
      : '';
  main.innerHTML =
    '<div class="page-heading"><div><div class="eyebrow">MATCH LOBBY</div><h1>房间大厅</h1></div>' +
    button('leave', '离开房间', 'exit') +
    '</div><div class="room-layout"><section class="panel"><div class="panel-head">' +
    sectionTitle('参赛席位', 'ROSTER') +
    '<span class="mini">' +
    room.seats.length +
    ' 辆坦克 · ' +
    (room.spectators || 0) +
    ' 人观战</span></div><div class="room-list">' +
    list +
    '</div><div id="room-error" class="error" role="alert">' +
    esc(roomError) +
    '</div><div class="toolbar section-rule">' +
    (host
      ? button('start', '开始对局', 'play', 'primary') +
        button('ready', room.hostReady ? '取消准备' : '准备', 'shield') +
        button('edit-config', '房间设置', 'tune') +
        button('regenerate', '重新生成地图', 'rewind')
      : player?.role === 'player'
        ? button('ready', ready ? '取消准备' : '准备', ready ? 'pause' : 'shield', 'primary')
        : '<span class="label-chip">' + icon('eye') + ' 观战席</span>') +
    '</div></section>' +
    '<aside class="room-side"><section class="panel"><div class="panel-head"><div class="panel-title">' +
    icon('network') +
    '<strong>房间码</strong></div>' +
    button('copy-code', '复制', 'copy', 'tiny') +
    '</div><div class="join-code" id="room-code">' +
    esc(room.code) +
    '</div><p class="hint rule-line">好友在同一网络打开以下地址后，输入房间码即可加入。</p><div class="copy-input"><input value="' +
    esc(address) +
    '" readonly aria-label="游戏地址">' +
    button('copy-prev', '复制', 'copy', 'tiny') +
    '</div>' +
    access +
    '</section>' +
    (host ? '<div id="internet-invite"></div>' : '') +
    '<section class="panel"><div class="panel-head"><div class="panel-title">' +
    icon('tune') +
    '<strong>比赛规则</strong></div></div>' +
    roomRules(room.config) +
    '</section></aside></div>';
  if (host)
    window.dispatchEvent(
      new CustomEvent('arena:invite', {
        detail: {
          element: $('#internet-invite'),
          code: room.code,
          send,
          info,
          internet: room.internet,
        },
      })
    );
}
function displayShortcut(letter, fallback) {
  const bindings = view === 'game' ? keys.slice(0, localOwners().length) : [];
  const inUse = code => bindings.some(row => Object.values(row).includes(code));
  if (!inUse('Key' + letter)) return letter;
  return inUse(fallback) ? 'Shift+' + fallback : fallback;
}
function updateAimButton() {
  const control = document.querySelector('[data-act="aim-toggle"]');
  if (!control) return;
  control.hidden = !info.features?.shellGuides;
  const shortcut = displayShortcut('G', 'F9');
  control.setAttribute('aria-keyshortcuts', shortcut);
  control.setAttribute('aria-pressed', String(aimAssist));
  control.title = '按 ' + shortcut + ' 开关本机坦克的反弹瞄准线';
  control.querySelector('span').textContent = '瞄准线' + (aimAssist ? '开' : '关');
  control.querySelector('kbd').textContent = shortcut;
}
function showGame() {
  if (!room) return;
  if(view==='game' && $('#game-board')){drawLive(true);return;}
  setView('game');
  const host = player?.role === 'host';
  main.innerHTML =
    '<div class="game-header"><div class="live-title"><div class="eyebrow">' +
    (player?.role === 'spectator' ? 'SPECTATOR' : 'LIVE MATCH') +
    ' / ' +
    esc(room.code) +
    '</div><h1>迷宫战场</h1></div><div class="row">' + viewSwitch(displayShortcut('V', 'F8')) +
    '<button type="button" class="btn fullscreen-button" data-act="fullscreen" aria-pressed="false"><span aria-hidden="true">⛶</span> <span>全屏</span></button>'+
    button('stats', '对局统计', 'stats') +
    button('items', '道具图鉴', 'layers') +
    button('leave', '离开房间', 'exit') +
    '</div></div><div class="game-layout live-layout"><section class="game-field"><div class="arena-status"><div class="game-meta" id="game-meta"></div><div class="field-strip"><div class="field-legend" id="field-legend"></div><div class="field-callout" id="field-status" role="status" hidden></div><div id="zone-status" class="zone-status" hidden>'+icon('zone')+'<span></span></div><div id="supply-feed" class="supply-feed" aria-live="polite" hidden></div></div></div><div class="board-wrap live-board"><canvas id="game-board" class="game-board" aria-label="实时迷宫坦克对局"></canvas><div id="game-overlay" class="overlay" hidden></div></div><div class="toolbar game-actions">' +
    (host
      ? button(
          'pause',
          room.phase === 'paused' ? '继续' : '暂停',
          room.phase === 'paused' ? 'play' : 'pause'
        ) +
        button('restart', room.phase === 'finished' ? '再来一局' : '相同配置重开', 'rewind') +
        button('lobby', '返回房间大厅', 'enter')
      : '') +
    '<button type="button" class="btn sound-toggle" data-act="sound" aria-pressed="'+!sound.muted+'">音效'+(sound.muted?'关':'开')+'</button>'+
    (localOwners().length ? '<button type="button" class="btn aim-toggle" data-act="aim-toggle" aria-label="反弹瞄准线"><span></span><kbd aria-hidden="true"></kbd></button>' : '') +
    button('game-keys', '操控设置', 'keys') +
    '</div><div class="touch-pad">' +
    (localOwners().length
      ? ['left', 'forward', 'back', 'right', 'fire']
          .map(
            (k, i) =>
              '<button data-touch="' + k + '" class="btn">' + ['↶', '↑', '↓', '↷', '开火'][i] + '</button>'
          )
          .join('')
      : '') +
    '</div><div class="error" id="room-error" role="alert">' +
    esc(roomError) +
    '</div></section><aside class="game-side"><div class="fullscreen-tools"></div><section class="panel"><div class="panel-head"><div class="panel-title">' +
    icon('trophy') +
    '<strong>实时比分</strong></div>'+focusButton+'</div><div id="scores"></div></section><section class="panel"><div class="panel-head"><div class="panel-title">' +
    icon('tune') +
    '<strong>对局规则</strong></div>' +
    button('rules', '详情', 'help', 'tiny') +
    '</div>' +
    roomRules(room.config) +
    '</section></aside></div>';
  displayedTick = -1;
  updateAimButton();
  drawLive(true);
}
const clock = (t) => {
  const seconds = Math.ceil(Math.max(0, t || 0) / 30);
  return Math.floor(seconds / 60) + ':' + String(seconds % 60).padStart(2, '0');
};
function winnerText(s, round = false) {
  const ids = round ? s.roundWinners : s.winners;
  return ids?.length
    ? ids.map((id) => s.tanks.find((t) => t.id === id)?.name || seatTitle(id)).join('、') + ' 获胜'
    : '平局';
}
function resetLiveMotion(keepSound = false) {
  if (!keepSound) sound.silence();
  cancelAnimationFrame(animation);
  animation = 0;
  localMotion.clear();wanMotion.clear();guestDrive.clear();
  changedSeats.clear();
}
function paintBoard(canvas, frame, roles, names, owners, instant = false) {
  const camera = cameraSettings(frame, owners, instant);
  if (aimAssist && info.features?.shellGuides && owners.length && view === 'game') {
    camera.aimAssist = true;
    camera.rules = room.config;
  }
  const tank = camera.focusId && frame.tanks.find(t => t.id === camera.focusId);
  const perspective = camera.mode === 'chase' ? '2.5D 跟车' + (tank ? ' · ' + tank.name : '') : '2D 全图';
  const description = (canvas.id === 'game-board' ? '实时对局' : '比赛回放') + ' · ' + perspective;
  if (canvas.getAttribute('aria-label') !== description) canvas.setAttribute('aria-label', description);
  drawBoard(canvas, frame, roles, names, camera);
}
function paintLiveBoard() {
  animation = 0;
  if (!state || view !== 'game' || document.hidden) return;
  const canvas = $('#game-board');
  if (!canvas) return;
  const now = performance.now();
  let frame = guestDrive.frame(motion.sample(now) ?? state,now);
  let finishing = false;
  if (state.phase === 'finished' && state.flashes?.length) {
    // 裁判在终局停止计时，画面还需播完最后一次命中的火光。
    const end = Math.max(...state.flashes.map(f => f.until));
    const tick = Math.min(end, state.tick + (now - finalEffectsAt) * 30 / 1000);
    frame = {...state, tick, flashes: state.flashes.filter(f => f.until > tick)};
    finishing = tick < end;
  }
  paintBoard(canvas, frame, liveRoles, room.phase==='paused' || state.countdownTicks>0, localOwners());
  if (finishing || motion.blend || guestDrive.animating(now)) animation = requestAnimationFrame(paintLiveBoard);
}
function drawLive(force = false) {
  const canvas = $('#game-board');
  if (!state || !canvas) return;
  const teams = state.teams ?? room.config.teams,
    roles = tankRoles(state.tanks, localOwners(), teams);
  liveRoles = roles;
  cancelAnimationFrame(animation);
  paintLiveBoard();
  const seconds = Math.ceil((state.countdownTicks || 0) / 30);
  const go = !seconds && state.tick <= announceUntil && room.phase === 'playing';
  const ended = state.phase === 'finished' || room.phase === 'finished',
    paused = room.phase === 'paused',
    between = state.phase === 'intermission';
  const notice = !paused && !go ? zoneNotice(state,localOwners()) : null;
  displayZoneNotice($('#zone-status'),notice);
  const signature = [
    state.round,
    clock(state.remainingTicks),
    state.phase,
    room.phase,
    lastSaved,
    seconds,
    go,
    notice?.phase,
    effectFeed[0]?.tick,
    ...state.tanks.flatMap((t) => [t.score, t.alive, t.shield, t.weapon, t.weaponAmmo, t.activeMines, Math.ceil(t.rapid / 30), Math.ceil((t.boost || 0)/30), t.bulletsInFlight]),
  ].join('/');
  if (!force && signature === displayedTick) return;
  displayedTick = signature;
  showFocus(state,localOwners());
  // 暂停、继续和结算仅更新原控件，保留画布、键盘焦点与浏览器卷动位置。
  const pause=$('.game-actions [data-act=pause]'),restart=$('.game-actions [data-act=restart]');
  if(pause) {
    const nextText=paused?'继续':'暂停';
    if(pause.textContent.trim()!==nextText)pause.innerHTML=icon(paused?'play':'pause')+' '+nextText;
    pause.disabled=ended;
  }
  if(restart){
    const nextText=ended?'再来一局':'相同配置重开';
    if(restart.textContent.trim()!==nextText)restart.innerHTML=icon('rewind')+' '+nextText;
  }
  $('#game-meta').innerHTML =
    '<span class="tag on">回合 ' +
    state.round +
    '</span><span class="tag">' +
    icon('clock') +
    ' ' +
    clock(state.remainingTicks) +
    '</span><span class="tag">' +
    esc(seconds&&!paused?'开局准备':phaseName[room.phase] || room.phase) +
    '</span>'+(teams?localOwners().map(id=>roles.get(id)).filter(Boolean).map(r=>
      '<span class="tag team-key" style="color:'+r.color+'">'+esc(r.label)+' · '+r.team+' 队</span>').join(''):'');
  $('#scores').innerHTML = scoreCards({...state, teams, powerups:room.config.powerups}, roles, keys);
  const callout = $('#field-status');
  callout.hidden = !seconds && !go && !paused;
  if (seconds || go || paused) {
    const instruction = seconds
      ? localOwners().length
        ? (teams?'找到「我」，记住车尾队色':'找到金色「我」标记，准备开战')
        : '观察参赛坦克，准备开战'
      : paused?'比赛已暂停':'战斗开始';
    const markup =
      '<b>' +
      (seconds || (paused?'Ⅱ':'开战')) +
      '</b><span><strong>' +
      instruction +
      '</strong><small>' +
      (paused
        ? (seconds?'倒数已暂停':'等待房主继续对局')
        : seconds
          ? '倒数结束后开始移动与开火'
          : localOwners().length
            ? '现在可以移动与开火'
            : '正在观战') +
      '</small></span>';
    if (callout.innerHTML !== markup) callout.innerHTML = markup;
  }
  const feed = $('#supply-feed'),
    visible = effectFeed.filter((e) => state.tick - e.tick <= 150);
  feed.hidden = !visible.length || !callout.hidden;
  const log = visible.map((e) => '<div>' + icon(e.icon) + esc(e.message) + '</div>').join('');
  if (feed.innerHTML !== log) feed.innerHTML = log;
  const legend=$('#field-legend');
  legend.hidden=!callout.hidden||!feed.hidden||!!notice;
  const guide=teams ? '同色车尾是同队　▶ 我　◇ 队友　‹ 敌方' : localOwners().length?'金色车尾标记是我　◇ 队友　‹ 敌方':'观战视角 · 参赛者名称和队伍见比分板';
  if(legend.textContent!==guide)legend.textContent=guide;
  const overlay = $('#game-overlay');
  if (ended || between) {
    overlay.hidden = false;
    overlay.innerHTML =
      '<div class="eyebrow">' +
      (ended ? 'MATCH RESULT' : paused ? 'PAUSED' : 'ROUND RESULT') +
      '</div><h2>' +
      (paused ? '比赛暂停' : esc(winnerText(state, between))) +
      '</h2><p class="hint">' +
      (state.roundDecider === 'stormDistance' ? '本回合按距圈心远近判定 · ' : '') +
      (ended ? '整场比赛结束' : between ? '下一回合即将开始' : '等待房主继续对局') +
      '</p><div class="row">' +
      (ended && lastSaved
        ? button('saved-replay', '查看回放', 'play', 'tiny') +
          button('saved-download', '导出记录', 'download', 'tiny')
        : '') +
      (paused && player?.role === 'host' ? button('pause', '继续对局', 'play', 'primary') : '') +
      '</div>';
  } else overlay.hidden = true;
}
const pct = (a, b) => (b ? ((100 * a) / b).toFixed(1) + '%' : '—');
function renderStats() {
  const s = view === 'replay' ? replay?.state : state;
  if (!s) return;
  const rows = s.tanks.map((t) => {
    const st = t.stats || {},
      algo =
        view === 'replay'
          ? replay.summary?.participants?.find((p) => p.id === t.id)?.algorithm
          : (t.algorithmStats ?? t.algorithm ?? s.algorithmStats?.[t.id]);
    const avgMs =
      algo?.avgDecisionMs ??
      (algo?.decisions > algo?.offlineDecisions
        ? algo.totalMs / (algo.decisions - algo.offlineDecisions)
        : null);
    const hist = leaderboard.find((p) => p.name === t.name);
    const kd = st.deaths
      ? (st.kills / st.deaths).toFixed(2)
      : String(st.kills || 0) + (st.kills ? ' / 0' : '');
    return [
      t.name,
      seatTitle(t.id, s.tanks.indexOf(t)),
      t.team,
      t.alive ? '存活' : '击毁',
      t.score,
      st.kills,
      st.deaths,
      st.suicides,
      st.friendlyKills,
      kd,
      st.shots,
      st.hits,
      pct(st.hits, st.shots),
      ((st.aliveTicks || 0) / 30).toFixed(1) + ' 秒',
      st.roundWins,
      hist ? pct(hist.wins, hist.played) : '—',
      hist?.streak ?? '—',
      algo?.timeouts ?? '—',
      algo?.exceptions ?? '—',
      algo?.disconnects ?? '—',
      Number.isFinite(avgMs) && algo?.decisions ? avgMs.toFixed(2) : '—',
    ];
  });
  const labels = [
    '名称',
    '席位',
    '队伍',
    '状态',
    '比分',
    '击杀',
    '死亡',
    '自杀',
    '友军击杀',
    'K/D',
    '射击',
    '命中',
    '命中率',
    '存活时间',
    '回合胜场',
    '整场胜率',
    '连胜',
    '算法超时',
    '算法异常',
    '算法掉线',
    '决策耗时 ms',
  ];
  const scrollOld = content.querySelector('.table-scroll')?.scrollLeft || 0;
  content.innerHTML =
    '<div class="table-scroll"><table><thead><tr>' +
    labels.map((x) => '<th>' + x + '</th>').join('') +
    '</tr></thead><tbody>' +
    rows.map((row) => '<tr>' + row.map((x) => '<td>' + esc(x ?? 0) + '</td>').join('') + '</tr>').join('') +
    '</tbody></table></div><p class="hint rule-line">左右滚动可查看完整统计。整场胜率与连胜取自已保存的比赛。' +
    (view === 'replay' ? '回放中的算法超时、异常、掉线与平均决策耗时为整场汇总。' : '') +
    '</p>';
  content.querySelector('.table-scroll').scrollLeft = scrollOld;
}
async function openStats() {
  if (!state && view !== 'replay') return;
  showModal('stats', '对局统计', 'MATCH STATS', '');
  statsTick = -1;
  renderStats();
  try {
    leaderboard = (await json('/api/leaderboard')).players || [];
    if (modal.open && modalKind === 'stats') renderStats();
  } catch {}
}
function showKeys(asModal = false) {
  keyCount = Math.max(keyCount, Math.min(keys.length, localOwners().length));
  if (asModal) {
    showModal('keys', '操控设置', 'CONTROLS', keyPanel(keys, keyCount));
    return;
  }
  setView('keys');
  main.innerHTML =
    '<div class="page-heading"><div><div class="eyebrow">CONTROLS</div><h1>操控设置</h1></div>' +
    button('home', '返回大厅', 'enter') +
    '</div><section id="key-body" class="panel">' +
    keyPanel(keys, keyCount) +
    '</section>';
}
function refreshKeys() {
  capture = null;
  if (modalKind === 'keys' && modal.open) {
    content.innerHTML = keyPanel(keys, keyCount);
  } else if (view === 'keys') $('#key-body').innerHTML = keyPanel(keys, keyCount);
}
function storeKeys() {
  const control = document.querySelector('.camera-switch');
  if (control) control.outerHTML = viewSwitch(displayShortcut('V', 'F8'));
  updateAimButton();
  try {
    localStorage.setItem('ricochet.keys.v1', JSON.stringify(keys));
  } catch {
    toast('此浏览器未能保存设置');
  }
}
async function history() {
  setView('history');
  const token = ++requestId;
  main.innerHTML =
    '<div class="page-heading"><div><div class="eyebrow">MATCH ARCHIVE</div><h1>战绩档案</h1></div>' +
    button('home', room ? '返回房间' : '返回大厅', 'enter') +
    '</div><div id="archive" class="hint">正在读取比赛记录…</div>';
  try {
    const [records, ranking] = await Promise.all([json('/api/records'), json('/api/leaderboard')]);
    if (view !== 'history' || token !== requestId) return;
    archiveRecords = records.records || [];
    leaderboard = ranking.players || [];
    drawHistory();
  } catch (e) {
    if (view === 'history' && token === requestId)
      $('#archive').innerHTML =
        '<div class="error">' + esc(e.message) + '</div>' + button('history', '重新读取', 'rewind');
  }
}
function drawHistory() {
  const date = (s) => {
    const d = new Date(s);
    return Number.isNaN(d.getTime())
      ? ''
      : d.toLocaleString('zh-CN', {
          month: '2-digit',
          day: '2-digit',
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        });
  };
  const records = archiveRecords
    .slice(0, historyPage * 15)
    .map((m) => {
      const participants = m.participants || [],
        winners = (m.winners || []).map((id) => participants.find((p) => p.id === id)?.name || seatTitle(id));
      return (
        '<article class="history-item"><div class="info"><strong>' +
        esc(winners.length ? winners.join('、') + ' 获胜' : '平局') +
        '</strong><small>' +
        esc(participants.map((p) => p.name + ' ' + p.score).join(' / ')) +
        '</small><div class="record-date">' +
        esc(date(m.created)) +
        ' · ' +
        esc(m.code) +
        ' · 种子 ' +
        esc(m.seed) +
        '</div></div><button class="btn tiny" data-replay="' +
        esc(m.id) +
        '">' +
        icon('play') +
        ' 回放</button><button class="icon-btn" data-download="' +
        esc(m.id) +
        '" aria-label="导出比赛记录">' +
        icon('download') +
        '</button></article>'
      );
    })
    .join('');
  const ranking = leaderboard
    .map(
      (p, i) =>
        '<div class="leader-row"><span class="rank">' +
        String(i + 1).padStart(2, '0') +
        '</span><div class="info"><strong>' +
        esc(p.name) +
        '</strong><small>' +
        esc(p.played) +
        ' 场 · 胜 ' +
        esc(p.wins) +
        ' · 连胜 ' +
        esc(p.streak) +
        ' · 最长 ' +
        esc(p.bestStreak) +
        '</small></div><b>' +
        pct(p.wins, p.played) +
        '</b></div>'
    )
    .join('');
  $('#archive').innerHTML =
    '<div class="history-layout"><section class="panel"><div class="panel-head">' +
    sectionTitle('比赛记录', 'MATCHES') +
    '<span class="mini">' +
    archiveRecords.length +
    ' 场</span></div>' +
    (records || '<p class="empty">完整打一场比赛后，这里会保存比分、动作记录和回放。</p>') +
    (historyPage * 15 < archiveRecords.length ? button('more-history', '显示更多比赛', 'plus') : '') +
    '</section><section class="panel"><div class="panel-head">' +
    sectionTitle('排行榜', 'RANKINGS') +
    '</div><p class="hint">同一昵称在不同房间的成绩会合并统计。</p>' +
    (ranking || '<p class="empty">第一场比赛结束后显示排名。</p>') +
    '</section></div>';
}
function downloadRecord(id) {
  if (!id) return;
  const a = document.createElement('a');
  a.href = '/api/records/' + encodeURIComponent(id);
  a.download = '竞技场比赛-' + id + '.json';
  a.click();
}
async function startReplay(id) {
  if (!id) return;
  resetFocus();
  setView('replay');
  if (replay) {
    replay.playing = false;
    replay.generation++;
  }
  const r = (replay = {
    id,
    tick: 0,
    total: 0,
    speed: 1,
    playing: false,
    state: null,
    generation: 0,
    frames: new Map(),
    summary: archiveRecords.find((entry) => entry.id === id),
  });
  main.innerHTML =
    '<div class="page-heading"><div><div class="eyebrow">MATCH REPLAY</div><h1>比赛回放</h1></div><div class="row">' +
    viewSwitch(displayShortcut('V', 'F8')) + button('history', '战绩档案', 'archive') +
    button('home', room ? '返回房间' : '返回大厅', 'enter') +
    '</div></div><div class="game-layout"><section><div class="board-wrap"><canvas id="replay-board" class="game-board" aria-label="比赛录像画面"></canvas></div><div class="replay-bar">' +
    button('replay-play', '播放', 'play', 'primary') +
    button('replay-step', '逐帧', 'step') +
    '<label class="screen-reader" for="replay-speed">播放速度</label><select id="replay-speed"><option value=".5">0.5×</option><option selected value="1">1×</option><option value="2">2×</option><option value="4">4×</option></select><label class="screen-reader" for="replay-range">回放进度</label><input id="replay-range" type="range" min="0" max="0" value="0"><span id="replay-frame" class="mini"></span></div><div id="replay-error" class="error"></div></section><aside class="panel"><div class="panel-head">' +
    sectionTitle('帧内比分', 'SCORE') + focusButton +
    '</div><div id="replay-zone-status" class="zone-status" hidden>'+icon('zone')+'<span></span></div><div id="scores"></div><div class="row section-rule">' +
    button('stats', '统计', 'stats', 'tiny') +
    button('replay-download', '导出记录', 'download', 'tiny') +
    '</div></aside></div>';
  await displayFrame(r, 0);
  if (r === replay && (!r.summary || r.state?.teams === undefined))
    json('/api/records/' + encodeURIComponent(id))
      .then((rec) => {
        if (r === replay) {
          r.summary = rec.result;
          r.teams = rec.config?.teams;
          if (r.state) paintReplay(r, r.state);
          if (modalKind === 'stats' && modal.open) renderStats();
        }
      })
      .catch(() => {});
}
function paintReplay(r, frame, instant=false) {
  const teams = frame.teams ?? r.teams ?? false,
    roles = tankRoles(frame.tanks, [], teams);
  paintBoard($('#replay-board'), frame, roles, !r.playing, [], instant);
  displayZoneNotice($('#replay-zone-status'),zoneNotice(frame));
  showFocus(frame,[]);
  $('#scores').innerHTML = scoreCards({...frame, teams}, roles);
}
async function displayFrame(r, target) {
  const gen = r.generation;
  if (r !== replay) return false;
  target = Math.max(0, Math.floor(target));
  try {
    let frame = r.frames.get(target);
    if (!frame) {
      const data = await json('/api/replays/' + encodeURIComponent(r.id) + '?tick=' + target + '&count=30');
      if (r !== replay || gen !== r.generation) return false;
      r.total = data.totalTicks;
      r.frames.clear();
      for (const st of data.states || []) r.frames.set(st.tick, st);
      frame = data.state || r.frames.get(target);
      if (!frame) throw Error('未读取到这一帧');
      r.frames.set(frame.tick, frame);
    }
    const jump=!r.state || Math.abs(frame.tick-r.tick)>1 || frame.tick<r.tick;
    r.tick = frame.tick;
    r.state = frame;
    paintReplay(r, frame,jump);
    $('#replay-range').max = r.total;
    $('#replay-range').value = r.tick;
    $('#replay-frame').textContent = '帧 ' + r.tick + ' / ' + r.total;
    return true;
  } catch (e) {
    if (r === replay && gen === r.generation) {
      $('#replay-error').textContent = '回放读取失败：' + e.message;
      setReplayPlaying(false);
    }
    return false;
  }
}
function setReplayPlaying(on) {
  const r = replay;
  if (!r) return;
  r.generation++;
  r.playing = on;
  const b = $('[data-act="replay-play"]');
  b.innerHTML = icon(on ? 'pause' : 'play') + (on ? ' 暂停' : ' 播放');
  if (!on) return;
  const gen = r.generation;
  let nextTime = performance.now();
  async function advance() {
    if (r !== replay || !r.playing || r.generation !== gen) return;
    if (r.tick >= r.total) {
      setReplayPlaying(false);
      return;
    }
    const start = performance.now();
    if ((await displayFrame(r, r.tick + 1)) && r === replay && r.playing && r.generation === gen) {
      nextTime = Math.max(start, nextTime) + 1000 / 30 / r.speed;
      setTimeout(advance, Math.max(0, nextTime - performance.now()));
    }
  }
  if (r.tick >= r.total)
    displayFrame(r, 0).then((ok) => {
      if (ok) advance();
    });
  else advance();
}
function clearInput() {
  pressed.clear();
  pointers.clear();
  lastActions.clear();
}
// 必须在切换视图之前发送松键。之后即使键盘事件转给表单或浏览器，服务器也不会延续旧动作。
function releaseInputs() {
  clearInput();
  sendInputs(true);
}
function sendControl(id,action,reset=false) {
  const serial=++seq;
  if(send({type:'action',seatId:id,seq:serial,action,...(reset?{reset:true}:{})}) && guestDrive.self) {
    guestDrive.command(id,serial,action,performance.now());
    if(!animation)animation=requestAnimationFrame(paintLiveBoard);
  }
}
function sendInputs(reset = false) {
  if (!room || room.phase !== 'playing' || !state || view !== 'game' || !connected) return;
  localOwners().forEach((id, i) => {
    const row = keys[i];
    if (!row) return;
    if (reset === true || reset === id) {
      sendControl(id,{},true);
      changedSeats.add(id);
      lastActions.set(id,0);
    }
    const touch = [...pointers.values()].filter(p => p.id === id).map(p => p.name);
    const action = Object.fromEntries(
      Object.entries(row).map(([name, code]) => [name, !modal.open && (pressed.has(code) || touch.includes(name))])
    );
    const mask = Object.keys(actNames).reduce((bits, k, i) => bits | (action[k] ? 1 << i : 0), 0);
    if (lastActions.get(id) !== mask) {
      sendControl(id,action);
      if (mask || lastActions.has(id)) changedSeats.add(id);
      lastActions.set(id, mask);
    }
  });
}
function keyDown(e) {
  if (capture) {
    e.preventDefault();
    if (e.code === 'Escape') {
      refreshKeys();
      return;
    }
    const {i, name} = capture,
      conflict = keys.findIndex((row, r) =>
        Object.entries(row).some(([k, code]) => code === e.code && (r !== i || k !== name))
      );
    if (conflict >= 0 && conflict < Math.max(keyCount, localOwners().length)) {
      $('#key-feedback').textContent = '此键已分配给玩家 ' + (conflict + 1) + '，请换一个按键。';
      return;
    }
    if (
      [
        'Tab',
        'MetaLeft',
        'MetaRight',
        'ContextMenu',
        'CapsLock',
        'NumLock',
        'ScrollLock',
        'F5',
        'F11',
        'F12',
      ].includes(e.code)
    ) {
      $('#key-feedback').textContent = '此键由浏览器或系统使用，请换一个按键。';
      return;
    }
    const previous = keys[i][name],
      displaced =
        conflict >= 0 ? Object.keys(keys[conflict]).find((k) => keys[conflict][k] === e.code) : null;
    if (displaced) keys[conflict][displaced] = previous;
    keys[i][name] = e.code;
    storeKeys();
    refreshKeys();
    $('#key-feedback').textContent = displaced
      ? '已保存，并与未显示的玩家 ' + (conflict + 1) + ' 交换键位'
      : '已保存';
    return;
  }
  if (modal.open || e.defaultPrevented || e.isComposing || e.target.isContentEditable ||
      e.target.closest?.('textarea, select, input:not([type="range"])')) return;
  if ((view === 'game' || view === 'replay') && !e.ctrlKey && !e.altKey && !e.metaKey) {
    const chord = (e.shiftKey ? 'Shift+' : '') + e.code.replace(/^Key/, '');
    let action;
    if ((e.code === 'KeyV' || e.code === 'F8') && chord === displayShortcut('V', 'F8')) action = 'camera-toggle';
    if ((e.code === 'KeyG' || e.code === 'F9') && view === 'game' && info.features?.shellGuides && localOwners().length &&
        chord === displayShortcut('G', 'F9')) action = 'aim-toggle';
    if (action) {
      e.preventDefault();
      if (!e.repeat) void handle(action);
      return;
    }
  }
  if (view !== 'game' || !room || room.phase !== 'playing') return;
  const matched = localOwners().some((_, i) => Object.values(keys[i] || {}).includes(e.code));
  if (!matched) return;
  e.preventDefault();
  if (!e.repeat && !pressed.has(e.code)) {
    pressed.add(e.code);
    sendInputs();
  }
}
document.addEventListener('keydown', keyDown);
document.addEventListener('keyup', (e) => {
  if (pressed.delete(e.code)) {
    e.preventDefault();
    sendInputs();
  }
});
window.addEventListener('blur', releaseInputs);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) {
    releaseInputs();
    resetLiveMotion();
  } else if (view === 'game') {
    resetLiveMotion();
    drawLive(true);
  }
});
window.addEventListener('resize', () => {
  if (view === 'game') drawLive(true);
  if (view === 'replay' && replay?.state) paintReplay(replay, replay.state);
});
document.addEventListener('pointerdown', (e) => {
  const el = e.target.closest('[data-touch]');
  if (!el || room?.phase !== 'playing' || modal.open || !localOwners().length) return;
  e.preventDefault();
  el.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId,{id:localOwners()[0],name:el.dataset.touch});
  sendInputs();
});
for (const ev of ['pointerup', 'pointercancel', 'lostpointercapture'])
  document.addEventListener(ev, (e) => {
    const pointer = pointers.get(e.pointerId);
    if (!pointer) return;
    pointers.delete(e.pointerId);
    sendInputs(ev === 'pointerup' ? false : pointer.id);
  });

async function copyText(value) {
  try {
    if (window.isSecureContext && navigator.clipboard) {
      await navigator.clipboard.writeText(value);
    } else {
      const el = document.createElement('textarea');
      el.value = value;
      el.style.position = 'fixed';
      el.style.opacity = '0';
      (modal.open ? content : document.body).append(el);
      el.select();
      const ok = document.execCommand('copy');
      el.remove();
      if (!ok) throw Error();
    }
    toast('已复制');
  } catch {
    toast('可选中输入框中的内容后复制。');
  }
}
function go(target) {
  if (target === 'home') {
    hideModal();
    home();
  } else if (target === 'keys') {
    keyCount = Math.max(2, Math.min(keys.length, localOwners().length));
    if (room || view === 'replay') showKeys(true);
    else showKeys();
  } else if (target === 'history') {
    history();
  }
}
async function handle(action, e) {
  if (action === 'aim-toggle' && view === 'game' && info.features?.shellGuides && localOwners().length) {
    aimAssist = !aimAssist;
    try { localStorage.setItem(aimPreference, aimAssist ? 'on' : 'off'); } catch {}
    updateAimButton();
    drawLive(true);
    return;
  }
  if(action==='camera-top'||action==='camera-chase'||action==='camera-focus'||action==='camera-toggle') {
    const saved=view==='replay';
    const current=saved?replay?.state:state;
    if(action==='camera-focus')nextFocus(current,saved?[]:localOwners());
    else setCameraMode(action.slice('camera-'.length));
    if(saved && current)paintReplay(replay,current,true);
    else if(view==='game')drawLive(true);
    return;
  }
  if(action==='sound'){
    sound.toggle();
    const control=document.querySelector('[data-act="sound"]');
    control.setAttribute('aria-pressed',String(!sound.muted));
    control.textContent=sound.muted?'音效关':'音效开';
    return;
  }
  if(action==='fullscreen'){await fullscreen.toggle();return;}
  if (['quick', 'join', 'mode-local', 'mode-online', 'mode-algo'].includes(action) && room) {
    home();
    return;
  }
  if(action==='quick' || action.startsWith('mode-') || action==='edit-config') await serviceInfoReady;
  if (action === 'quick') {
    if (waiting) return;
    const d = preset('quick', info.defaultConfig);
    autoStart = true;
    waiting = true;
    send({type: 'create', config: d.config, seats: wireSeats(d)});
    return;
  }
  if (action === 'join') {
    openJoin();
    return;
  }
  if (action.startsWith('mode-')) {
    openConfig(action.slice(5));
    return;
  }
  if (action === 'edit-config') {
    const mode = room.seats.some((s) => s.type === 'algorithm')
      ? 'algo'
      : room.seats.some((s) => s.type === 'remote')
        ? 'online'
        : room.seats.every((s) => s.type === 'local')
          ? 'local'
          : 'quick';
    openConfig(mode, true);
    return;
  }
  if (action === 'defaults') {
    draft = preset(draftMode, info.defaultConfig);
    content.innerHTML = configForm(draft, editing,info.defaultConfig.powerupPool);
    return;
  }
  if (action === 'add-seat') {
    const form = $('#config-form');
    draft = readForm(form, draft);
    if (draft.seats.length >= draft.config.maxSeats) {
      $('#config-error').textContent = '已达到席位上限，可在高级选项中调整。';
      return;
    }
    let index = 0;
    while (draft.seats.some((s) => s.id === 'p' + (index + 1))) index++;
    draft.seats.push({...newSeat(index), difficulty: draft.config.difficulty});
    content.innerHTML = configForm(draft, editing,info.defaultConfig.powerupPool);
    const last = [...content.querySelectorAll('.seat-editor')].at(-1);
    last.open = true;
    last.scrollIntoView({block: 'nearest'});
    return;
  }
  if (action === 'preview') {
    setPreviewButton(preview.toggle());
    return;
  }
  if (action === 'items') {
    showModal('items', '道具图鉴', 'FIELD SUPPLIES', itemGuide(room?.config));
    return;
  }
  if (action === 'rules') {
    showModal(
      'rules',
      '经典规则',
      'FIELD MANUAL',
      '<h3>赢下回合</h3><p class="hint">每回合最后存活的坦克或队伍得 1 分。达到目标分数即赢下整场比赛。同时击毁可能产生平局。炮弹碰墙后会反弹，默认允许反弹自伤。</p>' +
      (Object.hasOwn(info.defaultConfig, 'stormMode') ? '<h3 class="section-rule">残局毒圈</h3><p class="hint">缩圈预警出现时，四个白色箭头标出圈心。紫色边线外是危险区，连续停留 2 秒会被淘汰，及时回圈即可重置计时。如果时间耗尽仍有多方存活，离圈心最近的一方得分，等距平局。房主可在比赛规则中调整毒圈开始的时间或关闭毒圈。</p>' : '') +
      '<h3 class="section-rule">道具图鉴</h3>' +
        itemGuide(room?.config)
    );
    return;
  }
  if (action === 'ready') {
    const ready =
      player?.role === 'host' ? room.hostReady : room?.seats.find((t) => localOwners().includes(t.id))?.ready;
    send({type: 'ready', value: !ready});
    return;
  }
  if (['start', 'restart', 'regenerate', 'lobby', 'leave'].includes(action)) {
    roomError = '';
    if (action === 'leave') {
      clearInput();
      sendInputs(true);
      if (!connected) {
        clearRoom();
        hideModal();
        home();
        return;
      }
    }
    if (['restart', 'lobby', 'start'].includes(action)) {
      clearInput();
      if (waiting) return;
      waiting = true;
      setTimeout(() => {
        waiting = false;
      }, 800);
    }
    send({type: action});
    return;
  }
  if (action === 'pause') {
    clearInput();
    send({type: room.phase === 'paused' ? 'resumeGame' : 'pause'});
    return;
  }
  if (action === 'copy-code') {
    await copyText(room.code);
    return;
  }
  if (action === 'copy-prev') {
    await copyText(e.closest('.copy-input').querySelector('input').value);
    return;
  }
  if (action === 'game-keys') {
    showKeys(true);
    return;
  }
  if (action === 'more-keys') {
    keyCount = Math.min(keys.length, keyCount + 2);
    refreshKeys();
    return;
  }
  if (action === 'reset-keys') {
    keys = defaultKeys();
    storeKeys();
    refreshKeys();
    $('#key-feedback').textContent = '已恢复默认键位';
    return;
  }
  if (action === 'stats') {
    await openStats();
    return;
  }
  if (action === 'home' || action === 'history') {
    go(action);
    return;
  }
  if (action === 'more-history') {
    historyPage++;
    drawHistory();
    return;
  }
  if (action === 'saved-replay') {
    await startReplay(lastSaved);
    return;
  }
  if (action === 'saved-download') {
    downloadRecord(lastSaved);
    return;
  }
  if (action === 'replay-download') {
    downloadRecord(replay.id);
    return;
  }
  if (action === 'replay-play') {
    setReplayPlaying(!replay.playing);
    return;
  }
  if (action === 'replay-step') {
    setReplayPlaying(false);
    await displayFrame(replay, Math.min(replay.tick + 1, replay.total));
    return;
  }
}
document.addEventListener('click', (e) => {
  const el = e.target.closest('button');
  if (!el || el.disabled) return;
  if (el.dataset.go) {
    go(el.dataset.go);
    return;
  }
  if (el.dataset.keyrow !== undefined) {
    capture = {i: Number(el.dataset.keyrow), name: el.dataset.keyact};
    document.querySelectorAll('.waiting').forEach((b) => b.classList.remove('waiting'));
    el.classList.add('waiting');
    $('#key-feedback').textContent = '按下新键位，Esc 取消。';
    el.textContent = '按键…';
    return;
  }
  if (el.dataset.replay) {
    startReplay(el.dataset.replay);
    return;
  }
  if (el.dataset.download) {
    downloadRecord(el.dataset.download);
    return;
  }
  if (el.dataset.act) handle(el.dataset.act, el).catch((err) => userError(err.message));
});
document.addEventListener('input', e=>{
  const form=e.target.form;
  if(form?.id!=='config-form')return;
  updateSupplySettings(e.target);
  if(form.elements.stormMode && ['stormMode','roundSeconds'].includes(e.target.name) && form.elements.roundSeconds.validity.valid) {
    form.querySelector('.storm-timing').textContent=stormTiming(form.elements.stormMode.value,form.elements.roundSeconds.valueAsNumber);
  }
});
document.addEventListener('change', (e) => {
  if (e.target.closest('#join-form') && e.target.name === 'role')
    $('#join-form [name="seatId"]').disabled = e.target.value === 'spectator';
  if (e.target.hasAttribute('data-bot-address')) {
    const el = e.target.closest('.rule-line').querySelector('.copy-input input'),
      payload = JSON.parse(el.value);
    payload.url = e.target.value.replace(/^http/, 'ws') + '/ws';
    el.value = JSON.stringify(payload);
  }
  if (e.target.id === 'replay-speed' && replay) {
    replay.speed = Number(e.target.value);
  }
  if (e.target.id === 'replay-range' && replay) {
    const tick = Number(e.target.value);
    setReplayPlaying(false);
    displayFrame(replay, tick);
  }
  if (e.target.name === 'difficulty' && e.target.closest('.advanced')) {
    for (const row of document.querySelectorAll('.seat-editor'))
      if (row.querySelector('[name="type"]').value === 'bot')
        row.querySelector('[name="difficulty"]').value = e.target.value;
  }
  const seat = e.target.closest('.seat-editor');
  if (seat) {
    const name = seat.querySelector('[name="name"]').value,
      kind = seat.querySelector('[name="type"]').value;
    seat.querySelector('.summary-name').textContent = name;
    seat.querySelector('.seat-info').textContent =
      types[kind] + (seat.querySelector('[name="enabled"]').checked ? '' : ' · 停用');
    seat
      .querySelector('.seat-swatch')
      .style.setProperty('--seat', seat.querySelector('[name="color"]').value);
  }
});
document.addEventListener(
  'invalid',
  (e) => {
    const details = e.target.closest('details');
    if (details) details.open = true;
  },
  true
);
document.addEventListener('submit', (e) => {
  e.preventDefault();
  if (e.target.id === 'join-form') {
    const f = new FormData(e.target),
      code = String(f.get('code')).trim().toUpperCase();
    if (!code) return;
    const seatId = String(f.get('seatId') || '')
      .trim()
      .toLowerCase();
    if (waiting) return;
    waiting = true;
    send({
      type: 'join',
      code,
      role: f.get('role'),
      ...(seatId && f.get('role') === 'player' ? {seatId: 'p' + seatId} : {}),
    });
    return;
  }
  if (e.target.id === 'config-form') {
    draft = readForm(e.target, draft);
    const seats = wireSeats(draft),
      cfg = draft.config;
    let error = '';
    if (seats.length < 2 || seats.length > cfg.maxSeats)
      error = '参赛席位数应在 2 到 ' + cfg.maxSeats + ' 之间。';
    else if (seats.some((s) => !s.name)) error = '请填写所有参赛者的名称。';
    else if (new Set(seats.map((s) => s.name)).size !== seats.length)
      error = '同一场比赛的参赛者需要使用不同的名称。';
    else if (cfg.teams && new Set(seats.map((s) => s.team)).size < 2)
      error = '组队对抗需要至少两个不同的队伍。';
    else if (cfg.powerups && !cfg.powerupPool.length) error = '开启道具后至少选择一种补给。';
    if (error) {
      $('#config-error').textContent = error;
      return;
    }
    if (waiting) return;
    waiting = true;
    const ok = send({type: editing ? 'update' : 'create', seats, config: cfg});
    if (ok && editing) hideModal();
  }
});
// 先显示可操作的大堂，连接恢复后用房间凭据回到已有席位。
hydrateIcons();
home();
connect();
const serviceInfoReady = json('/api/info')
  .then((data) => {
    info = {...info, ...data};
    joinFromInvite();
    updateAimButton();
    if (view === 'game' && aimAssist) drawLive(true);
  })
  .catch(() => {});
