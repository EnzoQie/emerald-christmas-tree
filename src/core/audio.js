/**
 * 双引擎高可靠音频系统：
 *   1. DOM <audio preload="auto"> 在拆礼物界面即预缓冲，点击瞬间零延迟起播
 *   2. 自动监听 canplay + 持续手势重试（未真正出声前绝不提前移除监听）
 *   3. 若 <audio> 因浏览器策略/MIME/Range 受限未能出声，自动无缝回落 Web Audio decodeAudioData 循环播放
 *   4. 保留全部交互风铃音效（兼容无头 Node 测试环境）
 */
import { STATE } from '../config.js';

const FIXED_BGM_SRC = './assets/music/christmas-bgm.m4a?v=1';
const CHIMES = {
    bloom:    { notes: [72, 76, 79, 84, 88], dur: 1.9, vol: 0.14, step: 0.065 },
    expand:   { notes: [67, 71, 74, 79],     dur: 1.2, vol: 0.12, step: 0.045 },
    compact:  { notes: [79, 74, 71, 67],     dur: 1.0, vol: 0.10, step: 0.04 },
    swipe:    { notes: [81, 86],             dur: 0.6, vol: 0.10, step: 0.05 },
    greeting: { notes: [69, 73, 76, 81, 85], dur: 2.1, vol: 0.13, step: 0.08 },
    sparkle:  { notes: [84],                 dur: 0.9, vol: 0.11, step: 0 },
};

let ctx = null, masterGain = null, bgmGain = null, onAudioStateCb = null;
let bgmEl = null, fallbackBuffer = null, fallbackSource = null, fallbackLoading = false, stallTimer = null;

function getBgmElement() {
    if (bgmEl) return bgmEl;
    if (typeof document !== 'undefined') {
        const el = document.getElementById('bgm-audio');
        if (el) {
            el.loop = true; el.volume = 0.72;
            el.addEventListener('canplay', () => { if (STATE.audioEnabled && !isBgmPlaying()) tryPlayHtmlAudio(); });
            el.addEventListener('error', () => { if (STATE.audioEnabled) startWebAudioFallback(); });
            bgmEl = el;
            return bgmEl;
        }
    }
    if (typeof Audio !== 'undefined') {
        const a = Object.assign(new Audio(FIXED_BGM_SRC), { loop: true, volume: 0.72, preload: 'metadata' });
        a.addEventListener('canplay', () => { if (STATE.audioEnabled && !isBgmPlaying()) tryPlayHtmlAudio(); });
        a.addEventListener('error', () => { if (STATE.audioEnabled) startWebAudioFallback(); });
        bgmEl = a;
        return bgmEl;
    }
    bgmEl = { loop: true, volume: 0.72, paused: true, currentTime: 0, src: FIXED_BGM_SRC, play: async () => {}, pause: () => {}, load: () => {} };
    return bgmEl;
}

const midiToFreq = (m) => 440 * Math.pow(2, (m - 69) / 12);

function ensureContext() {
    if (typeof window === 'undefined') return null;
    if (!ctx) {
        const AudioCtx = window.AudioContext || window.webkitAudioContext;
        if (!AudioCtx) return null;
        ctx = new AudioCtx();
        masterGain = ctx.createGain();
        masterGain.gain.value = 0.22;
        masterGain.connect(ctx.destination);
        bgmGain = ctx.createGain();
        bgmGain.gain.value = 0.72;
        bgmGain.connect(ctx.destination);
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
}

function isBgmPlaying() {
    if (fallbackSource) return true;
    const el = getBgmElement();
    return Boolean(el && !el.paused && !el.ended);
}

function stopFallback() {
    clearTimeout(stallTimer); stallTimer = null;
    if (fallbackSource) {
        try { fallbackSource.stop(); } catch {}
        try { fallbackSource.disconnect(); } catch {}
        fallbackSource = null;
    }
}

async function startWebAudioFallback() {
    if (!STATE.audioEnabled || fallbackSource || fallbackLoading) return;
    const audio = ensureContext();
    if (!audio || typeof fetch !== 'function') return;
    fallbackLoading = true;
    try {
        if (!fallbackBuffer) {
            const resp = await fetch(FIXED_BGM_SRC);
            if (!resp.ok) return;
            const buf = await resp.arrayBuffer();
            fallbackBuffer = await audio.decodeAudioData(buf);
        }
        if (!STATE.audioEnabled) return;
        const el = getBgmElement();
        if (el && !el.paused && el.currentTime > 0.1) return; // HTML audio already playing
        el?.pause();
        if (audio.state === 'suspended') await audio.resume().catch(() => {});
        const src = audio.createBufferSource();
        src.buffer = fallbackBuffer;
        src.loop = true;
        src.connect(bgmGain);
        src.start(0);
        fallbackSource = src;
    } catch {
        // ignore in headless/offline edge cases
    } finally {
        fallbackLoading = false;
    }
}

function tryPlayHtmlAudio() {
    if (!STATE.audioEnabled || fallbackSource) return;
    const el = getBgmElement();
    if (!el.src) el.src = FIXED_BGM_SRC;
    const startT = el.currentTime || 0;
    const p = el.play();
    if (p && typeof p.catch === 'function') {
        p.catch(() => {
            if (STATE.audioEnabled) startWebAudioFallback();
        });
    }
    clearTimeout(stallTimer);
    stallTimer = setTimeout(() => {
        if (STATE.audioEnabled && !fallbackSource && (el.paused || el.currentTime <= startT + 0.02)) {
            startWebAudioFallback();
        }
    }, 1800);
}

export function setAudioStateCallback(cb) { onAudioStateCb = cb; }

export function unlockAudioOnFirstGesture() {
    if (typeof document === 'undefined') return;
    // 3D 引擎就绪后再轻量预载音频元数据，绝不抢占首屏 JS 带宽
    const el = getBgmElement();
    if (el && el.preload === 'none') { el.preload = 'metadata'; }
    const resume = () => {
        if (ctx?.state === 'suspended') ctx.resume().catch(() => {});
        if (STATE.audioEnabled && !isBgmPlaying()) tryPlayHtmlAudio();
    };
    document.addEventListener('pointerdown', resume, { passive: true });
    document.addEventListener('touchstart', resume, { passive: true });
    document.addEventListener('WeixinJSBridgeReady', resume);
}

function playBell(freq, duration, volume, delay) {
    const audio = ensureContext();
    if (!audio || !STATE.audioEnabled) return;
    const now = audio.currentTime + delay;
    const osc = audio.createOscillator();
    const overtone = audio.createOscillator();
    const gain = audio.createGain();
    const overGain = audio.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(freq, now);
    overtone.type = 'triangle';
    overtone.frequency.setValueAtTime(freq * 2, now);
    overGain.gain.setValueAtTime(0.18, now);

    overtone.connect(overGain).connect(gain);
    osc.connect(gain).connect(masterGain);

    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(volume, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);

    osc.start(now); overtone.start(now);
    osc.stop(now + duration + 0.05); overtone.stop(now + duration + 0.05);
}

export function setAudioEnabled(enabled) {
    STATE.audioEnabled = Boolean(enabled);
    if (STATE.audioEnabled) {
        ensureContext();
        tryPlayHtmlAudio();
        playChime('sparkle');
    } else {
        stopFallback();
        getBgmElement().pause();
    }
    if (onAudioStateCb) onAudioStateCb({ playing: STATE.audioEnabled });
    return STATE.audioEnabled;
}

export function toggleAudio() { return setAudioEnabled(!STATE.audioEnabled); }

export function playChime(kind = 'sparkle') {
    if (!STATE.audioEnabled) return;
    const spec = CHIMES[kind] || CHIMES.sparkle;
    spec.notes.forEach((m, i) => playBell(midiToFreq(m), spec.dur, spec.vol, i * spec.step));
}
