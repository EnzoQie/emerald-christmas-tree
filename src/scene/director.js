/**
 * 7.2 秒「雪花召唤」开场导演状态机（严格单调连续 buildProgress / treeOpacity，无阶段跳变）
 */
import { CONFIG, STATE } from '../config.js?v=13';
import { resetIntroTrail } from './tree.js?v=13';
import { triggerSnowBurst } from './snow.js?v=13';
import { playChime } from '../core/audio.js?v=13';

let elapsed = 0;
const fired = new Set();
let onStageChangeCb = null;
let onIntroCompleteCb = null;

export function setDirectorCallbacks({ onStageChange, onIntroComplete } = {}) {
    onStageChangeCb = onStageChange || null;
    onIntroCompleteCb = onIntroComplete || null;
}

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const lerp = (a, b, t) => a + (b - a) * t;
const easeOutCubic = (t) => 1 - Math.pow(1 - clamp01(t), 3);
const easeInOutCubic = (t) => { const x = clamp01(t); return x < 0.5 ? 4 * x * x * x : 1 - Math.pow(-2 * x + 2, 3) / 2; };

function resetDirectorState(stage, introRunning) {
    elapsed = 0;
    fired.clear();
    resetIntroTrail();
    STATE.introRunning = introRunning;
    STATE.mode = 'TREE';
    STATE.targetExpansion = 0;
    STATE.expansion = 0;
    Object.assign(STATE.director, {
        stage, buildProgress: 0, ribbonProgress: 0, topperScale: 0,
        treeOpacity: 0, rippleProgress: 0, flareIntensity: 0,
        orbVisible: false, orbPos: { x: 0, y: 0, z: 0 },
    });
}

export function prepareDirectorStandby() { resetDirectorState('STANDBY', false); }

export function startDirectorIntro() {
    resetDirectorState('START', true);
    if (onStageChangeCb) onStageChangeCb('INTRO_START');
}

export function finishDirectorImmediately() {
    STATE.introRunning = false;
    Object.assign(STATE.director, {
        stage: 'DONE', buildProgress: 1, ribbonProgress: 1, topperScale: 1,
        treeOpacity: 1, rippleProgress: 0, flareIntensity: 0, orbVisible: false,
    });
    if (onIntroCompleteCb) onIntroCompleteCb();
}

/** 纯函数求值：在任意 t >= 0 上连续、有界且 buildProgress / treeOpacity 单调非减 */
export function evaluateDirectorAt(t, H = CONFIG.tree.height, R = CONFIG.tree.radius) {
    if (t < 2.3) {
        const p = clamp01(t / 2.3);
        const angle = lerp(-0.4, Math.PI * 1.45, easeInOutCubic(p));
        const rad = lerp(18.0, R * 0.98, p);
        const arcY = Math.sin(p * Math.PI) * 6.5 - H * 0.42 * p + 2.5 * (1 - p);
        return {
            stage: 'SNOW_SWOOP', orbVisible: true, treeOpacity: 0, buildProgress: 0,
            ribbonProgress: 0, topperScale: 0, flareIntensity: 0,
            rippleProgress: p > 0.35 ? clamp01((p - 0.35) / 0.65) : 0,
            orbPos: { x: Math.cos(angle) * rad, y: arcY, z: Math.sin(angle) * rad * 0.65 },
            event: p > 0.35 ? 'ripple' : null, done: false,
        };
    }
    if (t < 4.2) {
        const p = easeInOutCubic((t - 2.3) / 1.9);
        const angle = p * 3.2 * Math.PI * 2 + Math.PI * 1.45;
        const rad = lerp(R * 0.98, 0.25, p);
        const y = lerp(-H * 0.46, H * 0.5 + 1.35, p);
        return {
            stage: 'SNOW_SPIRAL', orbVisible: true,
            treeOpacity: p > 0.55 ? ((p - 0.55) / 0.45) * 0.4 : 0,
            buildProgress: p * 0.28, ribbonProgress: 0, topperScale: 0, flareIntensity: 0,
            rippleProgress: Math.max(0, 1 - p * 1.8),
            orbPos: { x: Math.cos(angle) * rad, y, z: Math.sin(angle) * rad },
            event: 'spiral', done: false,
        };
    }
    if (t < 6.0) {
        const p = clamp01((t - 4.2) / 1.8);
        return {
            stage: 'TREE_BLOOM', orbVisible: false,
            treeOpacity: 0.4 + 0.6 * easeOutCubic(clamp01(p * 3)),
            buildProgress: 0.28 + 0.72 * easeOutCubic(p),
            ribbonProgress: easeInOutCubic(clamp01((p - 0.12) / 0.88)),
            topperScale: easeOutCubic(clamp01(p * 1.6)),
            flareIntensity: Math.sin(clamp01(p * 1.35) * Math.PI),
            rippleProgress: easeOutCubic(p),
            orbPos: { x: 0, y: H * 0.5 + 1.35, z: 0 },
            event: 'bloom', done: false,
        };
    }
    if (t < 7.2) {
        const p = clamp01((t - 6.0) / 1.2);
        return {
            stage: 'SETTLE', orbVisible: false, treeOpacity: 1, buildProgress: 1,
            ribbonProgress: 1, topperScale: 1, flareIntensity: 0,
            rippleProgress: Math.max(0, 1 - p),
            orbPos: { x: 0, y: H * 0.5 + 1.35, z: 0 },
            event: null, done: false,
        };
    }
    return {
        stage: 'DONE', orbVisible: false, treeOpacity: 1, buildProgress: 1,
        ribbonProgress: 1, topperScale: 1, flareIntensity: 0, rippleProgress: 0,
        orbPos: { x: 0, y: H * 0.5 + 1.35, z: 0 },
        event: null, done: true,
    };
}

export function updateDirector(dt) {
    if (!STATE.introRunning) return;
    elapsed += dt;
    const frame = evaluateDirectorAt(elapsed);
    const d = STATE.director;
    d.stage = frame.stage;
    d.orbVisible = frame.orbVisible;
    d.treeOpacity = frame.treeOpacity;
    d.buildProgress = frame.buildProgress;
    d.ribbonProgress = frame.ribbonProgress;
    d.topperScale = frame.topperScale;
    d.flareIntensity = frame.flareIntensity;
    d.rippleProgress = frame.rippleProgress;
    d.orbPos = frame.orbPos;

    if (frame.event && !fired.has(frame.event)) {
        fired.add(frame.event);
        if (frame.event === 'ripple') playChime('sparkle');
        else if (frame.event === 'spiral') playChime('expand');
        else if (frame.event === 'bloom') { playChime('bloom'); triggerSnowBurst(); }
    }
    if (frame.done) {
        STATE.introRunning = false;
        if (onIntroCompleteCb) onIntroCompleteCb();
    }
}
