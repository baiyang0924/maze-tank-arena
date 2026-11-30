// 只在用户点击时请求浏览器全屏。嵌入页面可能拒绝请求，此时保留可退出的铺满窗口布局。
export function arenaFullscreen(onResize, notify) {
  const root = document.documentElement;
  const fallbackMessage = '浏览器未允许系统全屏，已铺满当前窗口。按 Esc 或点击「退出铺满」可返回。';
  let mode = '',
    pending = false,
    previousScroll = null;
  const nativeElement = () => document.fullscreenElement || document.webkitFullscreenElement;
  const wide = matchMedia('(min-width:761px), (orientation:landscape) and (min-width:560px)');
  const originals = new Map();
  function placeTools() {
    const dock = document.querySelector('.fullscreen-tools');
    const focus = document.activeElement;
    if (mode && wide.matches && dock && !originals.size) {
      // 保留真实按钮和监听器；宽屏时把操作放在比分上方，让地图获得整列高度。
      for (const selector of ['.game-header', '.game-actions']) {
        const control = document.querySelector(selector);
        if (!control) continue;
        const placeholder = document.createComment('原操作区位置');
        control.before(placeholder);
        originals.set(control, placeholder);
        dock.append(control);
      }
    } else if (!mode || !wide.matches || !dock) {
      for (const [control, placeholder] of originals) placeholder.replaceWith(control);
      originals.clear();
    }
    if (focus?.isConnected && document.activeElement !== focus) focus.focus({preventScroll: true});
  }
  wide.addEventListener('change', () => {
    placeTools();
    requestAnimationFrame(onResize);
  });
  function refresh(next) {
    if (mode === 'window' && next !== 'window') {
      const status = document.querySelector('#toast');
      if (status?.textContent === fallbackMessage) status.hidden = true;
    }
    mode = next;
    root.classList.toggle('arena-expanded', Boolean(mode));
    placeTools();
    const button = document.querySelector('[data-act="fullscreen"]');
    if (button) {
      button.setAttribute('aria-pressed', String(Boolean(mode)));
      button.querySelector('span:last-child').textContent =
        mode === 'window' ? '退出铺满' : mode ? '退出全屏' : '全屏';
    }
    requestAnimationFrame(() => {
      onResize();
      if (!mode && previousScroll) {
        window.scrollTo(previousScroll.x, previousScroll.y);
        previousScroll = null;
      }
    });
  }
  function changed() {
    if (nativeElement() === root) refresh('native');
    else if (mode === 'native') refresh('');
  }
  document.addEventListener('fullscreenchange', changed);
  document.addEventListener('webkitfullscreenchange', changed);
  async function exit() {
    if (!mode && !nativeElement()) return;
    if (nativeElement() === root) {
      const stop = document.exitFullscreen || document.webkitExitFullscreen;
      if (stop) await Promise.resolve(stop.call(document)).catch(() => {});
    }
    refresh('');
  }
  async function toggle() {
    if (pending) return;
    if (mode) return exit();
    previousScroll = {x: window.scrollX, y: window.scrollY};
    pending = true;
    try {
      const request = root.requestFullscreen || root.webkitRequestFullscreen;
      if (!request || document.fullscreenEnabled === false) throw Error();
      await request.call(root);
      refresh('native');
    } catch {
      refresh('window');
      notify(fallbackMessage);
    } finally {
      pending = false;
    }
  }
  document.addEventListener(
    'keydown',
    (event) => {
      if (event.code === 'Escape' && mode && !document.querySelector('dialog[open]')) {
        event.preventDefault();
        void exit();
      }
    },
    true
  );
  return {toggle, exit};
}
