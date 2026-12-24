/**
 * 极简音频引擎：固定 BGM + Web Audio 交互风铃音效（兼容无头测试环境）
 */
import { STATE } from '../config.js?v=12';

const FIXED_BGM_SRC = './assets/music/christmas-bgm.mp3?v=2';
const CHIMES = {
    bloom:    { notes: [72, 76, 79, 84, 88], dur: 1.9, vol: 0.14, step: 0.065 },
    expand:   { notes: [67, 71, 74, 79],     dur: 1.2, vol: 0.12, step: 0.045 },
    compact:  { notes: [79, 74, 71, 67],     dur: 1.0, vol: 0.10, step: 0.04 },
    swipe:    { notes: [81, 86],             dur: 0.6, vol: 0.10, step: 0.05 },
    greeting: { notes: [69, 73, 76, 81, 85], dur: 2.1, vol: 0.13, step: 0.08 },
    sparkle:  { notes: [84],                 dur: 0.9, vol: 0.11, step: 0 },
};

let ctx = null;
let masterGain = null;
let onAudioStateCb = null;
let bgmReady = false;

const bgmAudio = typeof Audio !== 'undefined'
    ? Object.assign(new Audio(), { loop: true, volume: 0.65, preload: 'none' })
    : { loop: true, volume: 0.65, paused: true, src: '', play: async () => {}, pause: () => {} };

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
    }
    if (ctx.state === 'suspended') ctx.resume().catch(() => {});
    return ctx;
}

export function setAudioStateCallback(cb) { onAudioStateCb = cb; }

export function unlockAudioOnFirstGesture() {
    if (typeof document === 'undefined') return;
    const resume = () => {
        if (ctx?.state === 'suspended') ctx.resume().catch(() => {});
        if (STATE.audioEnabled && bgmAudio.paused && bgmReady) bgmAudio.play().catch(() => {});
    };
    const unlock = () => { resume(); document.removeEventListener('pointerdown', unlock); };
    document.addEventListener('pointerdown', unlock, { passive: true });
    document.addEventListener('WeixinJSBridgeReady', resume, { once: true });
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
        if (!bgmReady) { bgmAudio.src = FIXED_BGM_SRC; bgmReady = true; }
        bgmAudio.play().catch(() => {});
        playChime('sparkle');
    } else {
        bgmAudio.pause();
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
