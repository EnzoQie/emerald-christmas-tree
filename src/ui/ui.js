/**
 * 翡翠星愿 UI HUD 控制器（表驱动绑定 · 零重复样板 · 缓存 DOM 节点列表）
 */
import { STATE, getEffectiveEffects, patchCustomEffects, saveCustomEffectsToLocal, clearSavedCustomEffects } from '../config.js?v=14';
import { applySceneEffects } from '../scene/scene.js?v=14';
import { applyTreeEffects } from '../scene/tree.js?v=14';
import { applySnowEffects } from '../scene/snow.js?v=14';
import { finishDirectorImmediately } from '../scene/director.js?v=14';
import { getActivePhotoMeta, stepActivePhoto, getPhotoCount } from '../scene/photos.js?v=14';
import { initGestures, stopGestures, triggerPinchPhotoAction } from '../core/gestures.js?v=14';
import { toggleAudio, setAudioEnabled, playChime, setAudioStateCallback } from '../core/audio.js?v=14';
import { saveSnapshot } from '../core/capture.js?v=14';

const $ = (id) => document.getElementById(id);
const on = (id, ev, fn) => $(id)?.addEventListener(ev, fn);
const escapeHtml = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

const WS_COLORS = [['ws-tree-core', 'treeCore'], ['ws-tree-mid', 'treeMid'], ['ws-tree-tip', 'treeTip'], ['ws-ribbon-1', 'ribbonPrimary'], ['ws-ribbon-2', 'ribbonSecondary']];
const WS_TOGGLES = [['ws-show-ribbon2', 'ribbonSecondaryVisible'], ['ws-show-ornaments', 'ornamentsVisible'], ['ws-show-gifts', 'giftsVisible'], ['ws-always-photos', 'alwaysShowPhotos']];
const WS_SLIDERS = [['ws-bloom', 'ws-bloom-val', 'bloomStrength'], ['ws-psize', 'ws-psize-val', 'particleSizeScale'], ['ws-snow-speed', 'ws-snow-speed-val', 'snowSpeedScale'], ['ws-snow-opacity', 'ws-snow-opacity-val', 'snowOpacity'], ['ws-spin-speed', 'ws-spin-speed-val', 'spinSpeedScale']];

const els = {};
let gestureButtons = [];
let mobileDrawerOpen = false;
let workshopOpen = false;

export function initUI() {
    for (const id of ['memory-controls', 'mem-index', 'greetings-overlay', 'greet-headline', 'greet-subline', 'floating-badges', 'webcam-wrapper', 'btn-cam-retry', 'status-info', 'debug-info', 'btn-camera', 'btn-audio', 'btn-workshop', 'workshop-panel', 'ws-toast', 'btn-toggle-expand', 'mobile-drawer', 'mb-expand-label', 'mb-expand', 'mb-cam', 'mb-drawer', 'md-music-toggle']) {
        els[id] = $(id);
    }
    gestureButtons = Array.from(document.querySelectorAll('[data-sim-gesture]'));

    // 渲染当前好友专属祝福语
    const g = STATE.friend.greeting;
    if (els['greet-headline']) els['greet-headline'].textContent = g.headline;
    if (els['greet-subline']) els['greet-subline'].textContent = g.subline;
    if (els['floating-badges']) {
        els['floating-badges'].innerHTML = g.badges.slice(0, 6).map((t, i) => `<div class="greet-badge b${i + 1}">${escapeHtml(t)}</div>`).join('');
    }

    bindEvents();
    setAudioStateCallback(syncAudioUI);
    syncBrandUI();
    syncWorkshopInputs();
    syncModeUI();
}

export function setupGiftEntry({ skip = false, onEnter } = {}) {
    const overlay = $('gift-entry');
    if (!overlay || skip) {
        overlay?.classList.add('hidden');
        document.body.classList.remove('gift-entry-open');
        onEnter?.();
        return;
    }
    document.body.classList.add('gift-entry-open');
    const tag = $('gift-entry-tag');
    if (tag && STATE.friend?.id && STATE.friend.id !== 'default') tag.textContent = STATE.friend.brandTitle;

    let entered = false;
    const doEnter = (opts) => {
        if (entered) return;
        entered = true;
        window.__GIFT_ENTRY_READY = true;
        const wantMusic = opts ? opts.music : Boolean($('entry-opt-music')?.checked);
        const wantCamera = opts ? opts.camera : Boolean($('entry-opt-camera')?.checked);
        // 先立即收起礼盒遮罩并启动开场，再安全开启音乐与摄像头，确保任何移动端权限弹窗都不会卡住进入
        overlay.classList.add('leaving');
        document.body.classList.remove('gift-entry-open');
        setTimeout(() => overlay.classList.add('hidden'), 720);
        try { if (wantMusic) setAudioEnabled(true); } catch {}
        try { onEnter?.(); } catch {}
        if (wantCamera) { setTimeout(() => { try { initGestures(); } catch {} }, 60); }
    };

    window.__GIFT_ENTRY_READY = true;
    if (window.__GIFT_ENTER_REQUESTED) {
        const req = window.__GIFT_ENTER_REQUESTED;
        window.__GIFT_ENTER_REQUESTED = null;
        doEnter(req);
        return;
    }

    const btn = $('btn-gift-enter');
    if (btn) {
        btn.addEventListener('click', (e) => { e.preventDefault(); doEnter(); });
        btn.addEventListener('touchend', (e) => { e.preventDefault(); doEnter(); }, { passive: false });
    }
}

export function applyAllVisualEffects(persist = true) {
    applySceneEffects(); applyTreeEffects(); applySnowEffects();
    syncBrandUI(); syncWorkshopInputs();
    if (persist) saveCustomEffectsToLocal();
}

export function syncBrandUI() { document.title = `${getEffectiveEffects().brandTitle} · 3D 翡翠圣诞树`; }

export function syncModeUI() {
    const exp = STATE.targetExpansion > 0.5;
    if (els['btn-toggle-expand']) { els['btn-toggle-expand'].textContent = exp ? '✦ 收拢成树' : '✦ 展开星环'; els['btn-toggle-expand'].classList.toggle('active', exp); }
    if (els['mb-expand-label']) els['mb-expand-label'].textContent = exp ? '聚合成树' : '展开星环';
    els['mb-expand']?.classList.toggle('active', exp);

    const showMem = STATE.mode === 'MEMORY';
    els['memory-controls']?.classList.toggle('hidden', !showMem);
    if (showMem && els['mem-index']) { const m = getActivePhotoMeta(); els['mem-index'].textContent = `${m.index + 1} / ${m.total}`; }
    els['greetings-overlay']?.classList.toggle('hidden', STATE.mode !== 'GREETINGS');

    const active = (STATE.hand.detected && STATE.hand.gesture !== 'none') ? STATE.hand.gesture
        : STATE.mode === 'GREETINGS' ? 'vsign' : STATE.mode === 'MEMORY' ? 'pinch' : exp ? 'open' : 'fist';
    for (let i = 0; i < gestureButtons.length; i++) {
        gestureButtons[i].classList.toggle('active', gestureButtons[i].dataset.simGesture === active);
    }
}

function syncAudioUI({ playing }) {
    if (els['btn-audio']) { els['btn-audio'].classList.toggle('active', playing); els['btn-audio'].textContent = playing ? '♪ 音乐：开' : '♪ 音乐'; }
    if (els['md-music-toggle']) { els['md-music-toggle'].classList.toggle('active', playing); els['md-music-toggle'].textContent = playing ? '♪ 关闭音乐' : '♪ 开启音乐'; }
}

export function setGestureStatus(text) { if (els['status-info']) els['status-info'].textContent = text; }
export function setGestureDebug(text) { if (els['debug-info']) els['debug-info'].textContent = text; }

export function setCameraVisualState({ on: isOn, visible, canRetry }) {
    els['webcam-wrapper']?.classList.toggle('cam-hidden', !visible);
    els['webcam-wrapper']?.classList.toggle('camera-off', !isOn);
    els['btn-cam-retry']?.classList.toggle('hidden', !canRetry);
    if (els['btn-camera']) { els['btn-camera'].classList.toggle('active', isOn); els['btn-camera'].textContent = isOn ? '✋ 手势已开' : '✋ 手势'; }
    els['mb-cam']?.classList.toggle('active', isOn);
}

function setWorkshopOpen(open) {
    workshopOpen = Boolean(open);
    els['workshop-panel']?.classList.toggle('open', workshopOpen);
    els['btn-workshop']?.classList.toggle('active', workshopOpen);
    if (workshopOpen) syncWorkshopInputs();
}

function setMobileDrawer(open) {
    mobileDrawerOpen = Boolean(open);
    els['mobile-drawer']?.classList.toggle('open', mobileDrawerOpen);
    els['mb-drawer']?.classList.toggle('active', mobileDrawerOpen);
}

function syncWorkshopInputs() {
    const fx = getEffectiveEffects();
    for (const [id, k] of WS_COLORS) { const el = $(id); if (el && document.activeElement !== el) el.value = fx[k]; }
    for (const [id, k] of WS_TOGGLES) { const el = $(id); if (el) el.checked = Boolean(fx[k]); }
    for (const [id, vid, k] of WS_SLIDERS) {
        const pct = Math.round(fx[k] * 100), el = $(id), vel = $(vid);
        if (el && document.activeElement !== el) el.value = String(pct);
        if (vel) vel.textContent = `${pct}%`;
    }
}

function enterMode(mode, exp, chime) {
    if (STATE.introRunning) finishDirectorImmediately();
    STATE.mode = mode;
    if (typeof exp === 'number') STATE.targetExpansion = exp;
    if (chime) playChime(chime);
    syncModeUI();
}

function toggleExpand() { const up = STATE.targetExpansion < 0.5; enterMode(up ? 'GALAXY' : 'TREE', up ? 1 : 0, up ? 'expand' : 'compact'); }
function toggleGreetings() { const onG = STATE.mode !== 'GREETINGS'; enterMode(onG ? 'GREETINGS' : 'TREE', undefined, onG ? 'greeting' : null); }
function toggleCamera() { STATE.cameraEnabled ? stopGestures() : initGestures(); }

function bindEvents() {
    on('btn-camera', 'click', toggleCamera);
    on('btn-cam-retry', 'click', () => initGestures());
    on('btn-audio', 'click', toggleAudio);
    on('btn-save', 'click', () => saveSnapshot());
    on('btn-workshop', 'click', () => setWorkshopOpen(!workshopOpen));
    on('btn-workshop-close', 'click', () => setWorkshopOpen(false));
    on('btn-ws-reset', 'click', () => {
        clearSavedCustomEffects(); applyAllVisualEffects(false);
        if (els['ws-toast']) els['ws-toast'].textContent = '✓ 已恢复翡翠圣诞树默认视觉参数';
    });

    for (const [id, k] of WS_COLORS) on(id, 'input', (e) => { patchCustomEffects({ [k]: e.target.value }); applyAllVisualEffects(true); });
    for (const [id, k] of WS_TOGGLES) on(id, 'change', (e) => { patchCustomEffects({ [k]: e.target.checked }); applyAllVisualEffects(true); });
    for (const [id, vid, k] of WS_SLIDERS) {
        on(id, 'input', (e) => {
            const pct = Number(e.target.value), vel = $(vid);
            if (vel) vel.textContent = `${pct}%`;
            patchCustomEffects({ [k]: pct / 100 }); applyAllVisualEffects(true);
        });
    }

    on('btn-toggle-expand', 'click', toggleExpand);
    on('btn-view-memory', 'click', () => {
        if (STATE.introRunning) finishDirectorImmediately();
        if (!getPhotoCount()) return;
        if (STATE.mode === 'MEMORY') STATE.mode = STATE.targetExpansion > 0.2 ? 'GALAXY' : 'TREE';
        else { STATE.mode = 'MEMORY'; STATE.targetExpansion = 1; STATE.hasFocusedPhoto = true; playChime('swipe'); }
        syncModeUI();
    });
    on('btn-open-greetings', 'click', toggleGreetings);
    on('btn-greet-exit', 'click', () => enterMode(STATE.targetExpansion > 0.2 ? 'GALAXY' : 'TREE'));

    on('mem-prev', 'click', () => { stepActivePhoto(-1); playChime('swipe'); syncModeUI(); });
    on('mem-next', 'click', () => { stepActivePhoto(1); playChime('swipe'); syncModeUI(); });
    on('mem-zoom-in', 'click', () => { STATE.photoZoom = Math.min(1.6, +(STATE.photoZoom + 0.15).toFixed(2)); });
    on('mem-zoom-out', 'click', () => { STATE.photoZoom = Math.max(0.7, +(STATE.photoZoom - 0.15).toFixed(2)); });
    on('mem-close', 'click', () => { STATE.photoZoom = 1; enterMode(STATE.targetExpansion > 0.2 ? 'GALAXY' : 'TREE'); });

    gestureButtons.forEach((btn) => btn.addEventListener('click', () => {
        const g = btn.dataset.simGesture;
        if (g === 'open') enterMode('GALAXY', 1, 'expand');
        else if (g === 'fist') enterMode('TREE', 0, 'compact');
        else if (g === 'pinch') { if (STATE.introRunning) finishDirectorImmediately(); triggerPinchPhotoAction(STATE); syncModeUI(); }
        else if (g === 'vsign') toggleGreetings();
    }));

    // 移动端 4 键与精简抽屉
    on('mb-expand', 'click', toggleExpand);
    on('mb-memory', 'click', () => { if (STATE.introRunning) finishDirectorImmediately(); triggerPinchPhotoAction(STATE); syncModeUI(); });
    on('mb-cam', 'click', toggleCamera);
    on('mb-drawer', 'click', () => setMobileDrawer(!mobileDrawerOpen));
    on('md-workshop', 'click', () => { setMobileDrawer(false); setWorkshopOpen(true); });
    on('md-music-toggle', 'click', toggleAudio);
    on('md-greetings', 'click', () => { setMobileDrawer(false); toggleGreetings(); });
    on('md-save', 'click', () => { setMobileDrawer(false); saveSnapshot(); });

    window.addEventListener('keydown', (e) => {
        if (e.target && /^(INPUT|TEXTAREA)$/.test(e.target.tagName)) return;
        const k = e.key.toLowerCase();
        if (k === 'h') document.body.classList.toggle('ui-hidden');
        else if (k === 'd') document.body.classList.toggle('debug-visible');
        else if (k === 'e') setWorkshopOpen(!workshopOpen);
        else if (k === 'g') enterMode('GALAXY', 1, 'expand');
        else if (k === 't' || e.code === 'Space') { if (e.code === 'Space') e.preventDefault(); enterMode('TREE', 0, 'compact'); }
        else if (k === 'v') toggleGreetings();
        else if (k === 'm') toggleAudio();
        else if (e.key === 'ArrowLeft' && STATE.mode === 'MEMORY') { stepActivePhoto(-1); playChime('swipe'); syncModeUI(); }
        else if (e.key === 'ArrowRight' && STATE.mode === 'MEMORY') { stepActivePhoto(1); playChime('swipe'); syncModeUI(); }
        else if (e.key === 'Escape') {
            setWorkshopOpen(false); setMobileDrawer(false);
            if (STATE.mode === 'MEMORY' || STATE.mode === 'GREETINGS') enterMode(STATE.targetExpansion > 0.2 ? 'GALAXY' : 'TREE');
        }
    });
}
