const paths = {
  zone: '<circle cx="12" cy="12" r="7"/><path d="m2 2 4 4m-3 0h3V3m16-1-4 4m0-3v3h3M2 22l4-4m-3 0h3v3m16 1-4-4m0 3v-3h3"/>',
  boost: '<path d="m4 14 5-7 5 7m-10 5 5-7 5 7m1-5 4-6 3 6"/>',
  pulse: '<circle cx="12" cy="12" r="2"/><path d="M7 6a8 8 0 0 0 0 12m10-12a8 8 0 0 1 0 12M4 3a12 12 0 0 0 0 18m16-18a12 12 0 0 1 0 18"/>',
  burst: '<path d="m4 7 11-3-2 3-9 2zm0 5 13-2-2 3-11 1zm0 5 15-1-2 3H4z"/>',
  missile: '<path d="m4 20 4-7 6-6 6-3-3 6-6 6-7 4zm4-7 3 3m0-5-4-1-3 3m9 0 1 4-3 3"/>',
  rail: '<path d="m3 17 6-10 6 10 6-10M3 6v3m18 7v3"/><circle cx="9" cy="7" r="1.5"/><circle cx="15" cy="17" r="1.5"/>',
  spread: '<path d="M3 12h16M3 12l12-7M3 12l12 7m-2-14 3-1-.5 3m2 3 3 2-3 2m-4 5 3 1-.5-3"/>',
  mine: '<path d="M3 17h18l-2-4H5zm4-4 2-4h6l2 4m-5-4V5M6 9 4 7m14 2 2-2"/><circle cx="12" cy="15" r=".6"/>',
  phase: '<path d="M7 3v5m0 8v5m8-18v5m0 8v5M2 12h19m-4-3 4 3-4 3"/>',
  rapid: '<path d="m4 5 7 7-7 7m9-14 7 7-7 7"/>',
  crosshair:
    '<circle cx="12" cy="12" r="7"/><path d="M12 2v5m0 10v5M2 12h5m10 0h5"/><circle cx="12" cy="12" r="1"/>',
  archive: '<path d="M4 8h16v12H4zM3 4h18v4H3zm6 8h6"/>',
  keys: '<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M6 9h1m3 0h1m3 0h1m3 0h.5M6 12h1m3 0h1m3 0h1m3 0h.5M8 15h8"/>',
  arrow: '<path d="M4 12h15m-6-6 6 6-6 6"/>',
  diag: '<path d="M6 18 18 6M7 6h11v11"/>',
  play: '<path d="m8 4 12 8-12 8z" fill="currentColor" stroke="none"/>',
  pause: '<path d="M7 5h3v14H7zm7 0h3v14h-3z" fill="currentColor" stroke="none"/>',
  x: '<path d="m6 6 12 12M6 18 18 6"/>',
  plus: '<path d="M12 5v14M5 12h14"/>',
  users:
    '<circle cx="9" cy="8" r="3"/><path d="M3 20v-2a6 6 0 0 1 12 0v2m1-14a3 3 0 0 1 0 6m2 3a5 5 0 0 1 3 5"/>',
  network:
    '<circle cx="12" cy="6" r="3"/><circle cx="5" cy="18" r="3"/><circle cx="19" cy="18" r="3"/><path d="m10 9-3 6m7-6 3 6M8 18h8"/>',
  chip: '<rect x="5" y="5" width="14" height="14" rx="2"/><path d="M9 2v3m6-3v3M9 19v3m6-3v3M2 9h3m-3 6h3m14-6h3m-3 6h3M9 9h6v6H9z"/>',
  shield: '<path d="m12 2 8 4v6c0 5-5 9-8 10-3-1-8-5-8-10V6z"/><path d="m8 12 3 3 5-6"/>',
  tune: '<path d="M3 6h7m4 0h7M3 12h12m4 0h2M3 18h3m4 0h11"/><circle cx="12" cy="6" r="2"/><circle cx="17" cy="12" r="2"/><circle cx="8" cy="18" r="2"/>',
  layers: '<path d="m12 3 10 5-10 5L2 8zm-9 9 9 5 9-5M3 16l9 5 9-5"/>',
  trophy:
    '<path d="M8 3h8v5c0 4-1.5 6-4 6s-4-2-4-6zM8 5H4v3c0 3 2 4 5 4m7-7h4v3c0 3-2 4-5 4m-3 2v4m-4 3h8m-6-3h4"/>',
  rewind: '<path d="M4 11a8 8 0 1 1 2 7M3 4v7h7"/>',
  eye: '<path d="M2 12s3-7 10-7 10 7 10 7-3 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',
  enter: '<path d="M13 4h7v16h-7M3 12h12m-5-5 5 5-5 5"/>',
  exit: '<path d="M10 4H3v16h7m0-8h11m-5-5 5 5-5 5"/>',
  clock: '<circle cx="12" cy="12" r="9"/><path d="M12 7v6l4 2"/>',
  stats: '<path d="M3 20h18M6 16v-4m6 4V4m6 12V8"/>',
  help: '<circle cx="12" cy="12" r="9"/><path d="M9 9a3 3 0 0 1 6 0c0 2-3 2-3 5m0 2v1"/>',
  download: '<path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/>',
  code: '<path d="m8 7-5 5 5 5m8-10 5 5-5 5m-3-14-2 18"/>',
  step: '<path d="m5 5 10 7-10 7zM18 5v14"/>',
  list: '<path d="M8 6h13M8 12h13M8 18h13M3 6h1m-1 6h1m-1 6h1"/>',
  sound: '<path d="M3 9h4l5-4v14l-5-4H3zm13 0a4 4 0 0 1 0 6m2-10a9 9 0 0 1 0 14"/>',
  copy: '<rect x="8" y="8" width="12" height="13" rx="2"/><path d="M15 8V3H3v12h5"/>',
  target: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="5"/><circle cx="12" cy="12" r="1"/>',
};
export function icon(name) {
  return (
    '<svg class="ico" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.65" stroke-linejoin="round" stroke-linecap="round">' +
    (paths[name] || '') +
    '</svg>'
  );
}
export function hydrateIcons(root = document) {
  for (const el of root.querySelectorAll('[data-icon]')) el.outerHTML = icon(el.dataset.icon);
}
