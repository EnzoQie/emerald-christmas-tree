/**
 * 翡翠星愿圣诞树全局配置、缓存生效参数与帧率无关阻尼函数
 */
import { resolveFriendProfile } from './friends.js?v=12';

const STORAGE_KEY = 'emerald-gift-tree:custom:v1';

export const EMERALD_DEFAULTS = {
    bgCenter: '#11443a', bgEdge: '#04120f', fog: '#071f1a', fogDensity: 0.0085,
    accentHex: '#f0cf85', treeCore: '#0b402c', treeMid: '#1d8858', treeTip: '#8de8b8',
    treeSparkle: '#ffe49e', ribbonPrimary: '#f4c96b', ribbonSecondary: '#c93535',
    ribbonSecondaryVisible: true, ornamentsVisible: true, giftsVisible: true, alwaysShowPhotos: true,
    floorColor: '#185c49', floorRingColor: '#f2cd74', snowTint: '#fff8e6',
    bloomThreshold: 0.82, bloomStrength: 0.44, bloomRadius: 0.48,
    snowSpeedScale: 1.0, snowOpacity: 1.0, spinSpeedScale: 1.0, particleSizeScale: 1.0,
};

export const CONFIG = {
    quality: {
        high:   { treeParticles: 24000, ornamentCount: 240, snowCount: 1400, starCount: 900, pixelRatio: 2 },
        medium: { treeParticles: 20000, ornamentCount: 240, snowCount: 1200, starCount: 800, pixelRatio: 2 },
        low:    { treeParticles: 12000, ornamentCount: 160, snowCount: 800,  starCount: 500, pixelRatio: 1.5 },
    },
    tree: { height: 23, radius: 8.2, tiers: 11, ribbonTurns: 4.3 },
    camera: { fov: 42, z: 46, y: 1.6, minDistance: 16, maxDistance: 95 },
    photos: { maxCount: 80, loops: 2.8 },
    gestures: {
        fistExtensionRatio: 1.42, openExtensionRatio: 1.72,
        pinchRatio: 0.42, pinchReleaseRatio: 0.50, pinchReleaseDelta: 0.14,
        pinchCooldownMs: 250, minHandSize: 0.025, debounceFrames: 4,
    },
    particles: {},
    render: {},
    activeQuality: 'high',
};

export const STATE = {
    friend: resolveFriendProfile(),
    mode: 'TREE',
    expansion: 0, targetExpansion: 0, introRunning: false,
    activePhotoIndex: 0, hasFocusedPhoto: false, photoZoom: 1.0,
    audioEnabled: false, cameraEnabled: false,
    hand: { detected: false, x: 0, y: 0, gesture: 'none', handedness: 'Right' },
    rotation: { x: 0, y: 0 }, userControllingCamera: false,
    director: {
        stage: 'IDLE', buildProgress: 1, ribbonProgress: 1, topperScale: 1,
        treeOpacity: 1, rippleProgress: 0, flareIntensity: 0,
        orbVisible: false, orbPos: { x: 0, y: 0, z: 0 },
    },
    customEffects: {},
};

export function damp(k, dt) {
    if (!Number.isFinite(k) || !Number.isFinite(dt) || k <= 0 || dt <= 0) return 0;
    return 1 - Math.exp(-k * dt);
}

const finiteRange = (v, fb, lo, hi) => (typeof v === 'number' && Number.isFinite(v) ? Math.min(hi, Math.max(lo, v)) : fb);
const boolOr = (v, fb) => (typeof v === 'boolean' ? v : fb);
const strOr = (v, fb) => (typeof v === 'string' && v.trim() ? v : fb);

let cachedEffects = null;
let cachedCustomRef = null;
let cachedFriendRef = null;

export function invalidateEffectsCache() {
    cachedEffects = null;
}

export function patchCustomEffects(patch) {
    if (patch && typeof patch === 'object') Object.assign(STATE.customEffects, patch);
    cachedEffects = null;
}

export function getEffectiveEffects() {
    if (cachedEffects && cachedCustomRef === STATE.customEffects && cachedFriendRef === STATE.friend) {
        return cachedEffects;
    }
    const d = EMERALD_DEFAULTS;
    const f = STATE.friend;
    const c = STATE.customEffects || {};
    cachedCustomRef = STATE.customEffects;
    cachedFriendRef = STATE.friend;
    cachedEffects = {
        brandTitle: strOr(c.brandTitle, f.brandTitle),
        brandSub: strOr(c.brandSub, f.brandSub),
        bgCenter: strOr(c.bgCenter, d.bgCenter),
        bgEdge: strOr(c.bgEdge, d.bgEdge),
        fog: strOr(c.bgEdge, d.fog),
        fogDensity: d.fogDensity,
        treeCore: strOr(c.treeCore, d.treeCore),
        treeMid: strOr(c.treeMid, d.treeMid),
        treeTip: strOr(c.treeTip, d.treeTip),
        treeSparkle: strOr(c.treeSparkle, d.treeSparkle),
        ribbonPrimary: strOr(c.ribbonPrimary, d.ribbonPrimary),
        ribbonSecondary: strOr(c.ribbonSecondary, d.ribbonSecondary),
        ribbonSecondaryVisible: boolOr(c.ribbonSecondaryVisible, d.ribbonSecondaryVisible),
        ornamentsVisible: boolOr(c.ornamentsVisible, d.ornamentsVisible),
        giftsVisible: boolOr(c.giftsVisible, d.giftsVisible),
        alwaysShowPhotos: boolOr(c.alwaysShowPhotos, d.alwaysShowPhotos),
        floorColor: strOr(c.treeMid, d.floorColor),
        floorRingColor: strOr(c.ribbonPrimary, d.floorRingColor),
        snowTint: strOr(c.treeTip, d.snowTint),
        bloomStrength: finiteRange(c.bloomStrength, d.bloomStrength, 0, 2.5),
        bloomThreshold: finiteRange(c.bloomThreshold, d.bloomThreshold, 0, 2.0),
        bloomRadius: d.bloomRadius,
        snowSpeedScale: finiteRange(c.snowSpeedScale, d.snowSpeedScale, 0, 5),
        snowOpacity: finiteRange(c.snowOpacity, d.snowOpacity, 0, 2),
        spinSpeedScale: finiteRange(c.spinSpeedScale, d.spinSpeedScale, 0, 5),
        particleSizeScale: finiteRange(c.particleSizeScale, d.particleSizeScale, 0.2, 3),
    };
    return cachedEffects;
}

export function saveCustomEffectsToLocal() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ customEffects: STATE.customEffects })); } catch {}
}

export function loadCustomEffectsFromLocal() {
    try { const raw = localStorage.getItem(STORAGE_KEY); return raw ? JSON.parse(raw) : null; } catch { return null; }
}

export function clearSavedCustomEffects() {
    STATE.customEffects = {};
    cachedEffects = null;
    try { localStorage.removeItem(STORAGE_KEY); } catch {}
}

function detectTier() {
    const cores = typeof navigator !== 'undefined' ? navigator.hardwareConcurrency || 6 : 6;
    const mem = typeof navigator !== 'undefined' ? navigator.deviceMemory || 8 : 8;
    // GPU 着色器全量加速后，现代手机与电脑均可保持高画质 2x Retina 呈现
    if (cores <= 2 || mem <= 2) return 'low';
    if (cores <= 4 || mem <= 4) return 'medium';
    return 'high';
}

export function applyQuality(search = typeof location !== 'undefined' ? location.search : '') {
    const forced = new URLSearchParams(search || '').get('quality');
    const tier = forced !== null && Object.prototype.hasOwnProperty.call(CONFIG.quality, forced) ? forced : detectTier();
    const p = CONFIG.quality[tier];
    CONFIG.particles = { treeParticles: p.treeParticles, ornamentCount: p.ornamentCount, snowCount: p.snowCount, starCount: p.starCount };
    CONFIG.render = { pixelRatio: p.pixelRatio };
    CONFIG.activeQuality = tier;
    return tier;
}

export function parseInitialParams(search = typeof location !== 'undefined' ? location.search : '') {
    STATE.friend = resolveFriendProfile(search);
    const saved = loadCustomEffectsFromLocal();
    if (saved?.customEffects && typeof saved.customEffects === 'object' && !Array.isArray(saved.customEffects)) {
        STATE.customEffects = { ...saved.customEffects };
    }
    cachedEffects = null;
    const params = new URLSearchParams(search || '');
    return { autoIntro: params.get('intro') !== '0', demo: params.get('demo') === '1' };
}
