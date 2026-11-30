// 视角存于当前浏览器。相机关注的座位仅用于绘图，不影响输入归属或房间规则。
const storageKey='ricochet.camera.v1';
let mode='top', preferred=null;
try {if(localStorage.getItem(storageKey)==='chase')mode='chase';} catch {}

export function viewSwitch(shortcut) {
  return '<div class="camera-switch" role="group" aria-label="战场视角" aria-keyshortcuts="'+shortcut+
    '" title="按 '+shortcut+' 切换视角">'+
    [['top','2D 全图'],['chase','2.5D 跟车']].map(([key,text])=>
      '<button type="button" data-act="camera-'+key+'" aria-pressed="'+(mode===key)+'">'+text+'</button>').join('')+
    '<kbd aria-hidden="true">'+shortcut+'</kbd></div>';
}
export const focusButton='<button type="button" class="camera-focus" data-act="camera-focus" hidden></button>';
export function resetFocus(){preferred=null;}

export function setCameraMode(next) {
  if(next==='toggle')next=mode==='top'?'chase':'top';
  mode=next==='chase'?'chase':'top';
  try {localStorage.setItem(storageKey,mode);} catch {}
  for(const button of document.querySelectorAll('.camera-switch button'))
    button.setAttribute('aria-pressed',String(button.dataset.act==='camera-'+mode));
}

function candidates(state, owners) {
  const tanks=state?.tanks || [], active=tanks.filter(t=>t.alive), pool=active.length?active:tanks;
  const ending=state?.phase==='intermission' || state?.phase==='finished';
  const drivers=(ending ? tanks : pool).filter(t=>owners.includes(t.id));
  if(drivers.length)return drivers;
  if(state?.teams && owners.length){
    const teams=new Set(tanks.filter(t=>owners.includes(t.id)).map(t=>t.team));
    const allies=pool.filter(t=>teams.has(t.team));
    if(allies.length)return allies;
  }
  return pool;
}

export function cameraSettings(state,owners,instant=false) {
  if(mode==='top')return {mode,instant};
  const pool=candidates(state,owners);
  return {mode, focusId:(pool.find(t=>t.id===preferred) || pool[0])?.id, instant};
}
export function nextFocus(state,owners) {
  const pool=candidates(state,owners);
  if(pool.length<2)return;
  const index=Math.max(0,pool.findIndex(t=>t.id===preferred));
  preferred=pool[(index+1)%pool.length].id;
}
export function showFocus(state,owners) {
  const el=document.querySelector('[data-act="camera-focus"]');
  if(!el)return;
  const pool=candidates(state,owners);
  const tank=pool.find(t=>t.id===preferred) || pool[0];
  el.hidden=mode==='top' || !tank || (pool.length===1 && owners.includes(tank.id));
  if(el.hidden)return;
  el.disabled=pool.length<2;
  const label='跟随 '+(tank.name || tank.id)+(pool.length>1?' ↻':'');
  if(el.textContent!==label)el.textContent=label;
  el.title=pool.length>1?'切换跟随的坦克':'当前跟随的坦克';
}
