/**
 * 极简稳健音频引擎：
 *   - 单一 <audio> 主通道（fast-start AAC 1.9MB），绝不启动并发重复下载或后台定时器误暂停
 *   - 仅在 <audio> 触发致命 error 事件时才回落 Web Audio decodeAudioData
 *   - 持续保留手势/微信/断流恢复监听 + 完整保留 Web Audio 交互风铃音效（兼容无头 Node 测试）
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
let bgmEl = null, fallbackBuffer = null, fallbackSource = null, fallbackLoading = false;

function bindMediaEvents(el) {
    const resumeIfWanted = () => {
        if (STATE.audioEnabled && !fallbackSource && el.paused) {
            el.play().catch(() => {});
        }
    };
    el.addEventListener('canplay', resumeIfWanted);
    el.addEventListener('stalled', () => {
        // 弱网短暂断流时不暂停、不重建，等数据续上自动恢复
        if (STATE.audioEnabled && !fallbackSource && el.paused && el.readyState >= 2) {
            el.play().catch(() => {});
        }
    });
    el.addEventListener('ended', () => {
        if (STATE.audioEnabled && !fallbackSource) {
            el.currentTime = 0;
            el.play().catch(() => {});
        }
    });
    el.addEventListener('error', () => {
        if (STATE.audioEnabled && el.error) startWebAudioFallback();
    });
}

function getBgmElement() {
    if (bgmEl) return bgmEl;
    if (typeof document !== 'undefined') {
        const el = document.getElementById('bgm-audio');
        if (el) {
            el.loop = true; el.volume = 0.72;
            bindMediaEvents(el);
            bgmEl = el;
            return bgmEl;
        }
    }
    if (typeof Audio !== 'undefined') {
        const a = Object.assign(new Audio(FIXED_BGM_SRC), { loop: true, volume: 0.72, preload: 'metadata' });
        bindMediaEvents(a);
        bgmEl = a;
        return bgmEl;
    }
    bgmEl = { loop: true, volume: 0.72, paused: true, ended: false, currentTime: 0, readyState: 0, error: null, src: FIXED_BGM_SRC, play: async () => {}, pause: () => {} };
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

function stopFallback() {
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
            fallbackBuffer = await audio.decodeAudioData(await resp.arrayBuffer());
        }
        if (!STATE.audioEnabled) return;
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

function playBgmNow() {
    if (!STATE.audioEnabled || fallbackSource) return;
    const el = getBgmElement();
    if (!el.src) el.src = FIXED_BGM_SRC;
    if (el.error) { startWebAudioFallback(); return; }
    if (!el.paused && !el.ended) return;
    const p = el.play();
    if (p && typeof p.catch === 'function') {
        p.catch((err) => {
            if (err?.name === 'NotSupportedError' && STATE.audioEnabled) startWebAudioFallback();
        });
    }
}

export function setAudioStateCallback(cb) { onAudioStateCb = cb; }

export function unlockAudioOnFirstGesture() {
    if (typeof document === 'undefined') return;
    const el = getBgmElement();
    if (el && el.preload === 'none') el.preload = 'metadata';
    const resume = () => {
        if (ctx?.state === 'suspended') ctx.resume().catch(() => {});
        if (STATE.audioEnabled && !fallbackSource && el.paused) playBgmNow();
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
        playBgmNow();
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
