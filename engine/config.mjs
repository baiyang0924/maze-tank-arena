export const TICK_RATE = 30;
export const ENGINE_VERSION = '1.9.0';
export const WEAPON_RULES = Object.freeze({
  cooldown: 13, rapidCooldown: 5, rapidDuration: 8 * TICK_RATE, rapidBonus: 3, boostDuration: 5 * TICK_RATE, boostFactor: 1.5,
  pulseRadius: 80, burstSpacing: 4
});
export const driveSpeed = (tank,config,elapsed=0) =>
  config.tankSpeed * (tank.boost > elapsed*TICK_RATE ? WEAPON_RULES.boostFactor : 1);
export const ITEM_TYPES = Object.freeze(['shield', 'rapid', 'missile', 'rail', 'spread', 'mine', 'phase', 'boost', 'pulse', 'burst']);
export const DEFAULT_CONFIG = Object.freeze({
  maxSeats: 8, cols: 10, rows: 7, seed: 1, targetScore: 3, roundSeconds: 75,
  maxRounds: 18, teams: false, friendlyFire: false, selfDamage: true, stormMode: 'standard',
  powerups: false, powerupSeconds: 5, powerupBatch: 1, powerupLimit: 4, powerupPool: ITEM_TYPES,
  tankSpeed: 64, turnSpeed: 3.0, bulletSpeed: 90, maxBounces: 7,
  bulletLife: 6, maxBullets: 5, difficulty: 'boss'
});

export const DIFFICULTIES = Object.freeze(['easy', 'normal', 'hard', 'laika', 'boss']);
export const LIMITS = Object.freeze({
  maxSeats: [2, 16], cols: [4, 20], rows: [4, 16], targetScore: [1, 20],
  roundSeconds: [5, 300], maxRounds: [1, 100], powerupSeconds: [1, 60], powerupBatch: [1, 8], powerupLimit: [1, 32],
  tankSpeed: [30, 180], turnSpeed: [1, 8], bulletSpeed: [60, 900],
  maxBounces: [0, 30], bulletLife: [1, 20], maxBullets: [1, 20]
});

export function validSeed(seed) {
  return (Number.isInteger(seed) && seed >= 0 && seed <= 0xffffffff) ||
    (typeof seed === 'string' && seed.trim().length > 0 && seed.length <= 64);
}

export function normalizeConfig(raw = {}) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error('规则必须是对象');
  for (const key of Object.keys(raw)) {
    if (!Object.hasOwn(DEFAULT_CONFIG, key)) throw Error('未知规则 ' + key);
  }
  const c = {...DEFAULT_CONFIG, ...raw};
  for (const [key, [lo, hi]] of Object.entries(LIMITS)) {
    const integral = !['tankSpeed', 'turnSpeed', 'bulletSpeed'].includes(key);
    if (!Number.isFinite(c[key]) || (integral && !Number.isInteger(c[key])) || c[key] < lo || c[key] > hi) {
      throw Error(key + ' 的范围为 ' + lo + ' 到 ' + hi + (integral ? '，请输入整数' : ''));
    }
  }
  for (const key of ['teams', 'friendlyFire', 'selfDamage', 'powerups']) {
    if (typeof c[key] !== 'boolean') throw Error(key + ' 需要开或关');
  }
  if (!validSeed(c.seed)) throw Error('种子需要无符号32位整数或1至64个字符');
  if (!DIFFICULTIES.includes(c.difficulty)) throw Error('人机难度无效');
  if (!['off','standard','early'].includes(c.stormMode)) throw Error('毒圈模式无效');
  if (!Array.isArray(c.powerupPool) || c.powerupPool.some(v => !ITEM_TYPES.includes(v)) ||
      new Set(c.powerupPool).size !== c.powerupPool.length || (c.powerups && !c.powerupPool.length)) {
    throw Error('道具池含有未知或重复道具，开启道具时至少勾选一项');
  }
  c.powerupPool = [...c.powerupPool];
  return c;
}
