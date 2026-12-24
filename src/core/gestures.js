/**
 * MediaPipe 4 大核心手势引擎（全离线 vendor 模型 · 零堆分配分类器 · 捏住放大/松开收回状态机）
 */
import { CONFIG, STATE } from '../config.js';
import { stepActivePhoto, getPhotoCount, getActivePhotoMeta, waitForPhotos } from '../scene/photos.js';
import { playChime } from './audio.js';

const WASM_PATH = './vendor/mediapipe/wasm';
const MODEL_PATH = './vendor/hand_landmarker.task';
const IS_MOBILE = typeof window !== 'undefined' && (
    window.matchMedia?.('(max-width: 760px)').matches ||
    window.matchMedia?.('(hover: none) and (pointer: coarse)').matches ||
    /Android|iPhone|iPad|iPod|HarmonyOS|Mobile/i.test(navigator.userAgent)
);

const CAM_LABELS = {
    idle: '手势未开启',
    requesting: '摄像头连接中…',
    'loading-model': '摄像头已就绪 · 正在载入手势模型…',
    live: '摄像头已连接 · 伸手控树',
    denied: '权限被拒：请在地址栏允许摄像头',
    busy: '摄像头被其他页面占用（4秒后自动重试）',
    'no-device': '未检测到可用摄像头',
    ended: '摄像头已断开，请点击重试',
    error: '模型加载失败，请点击重试',
};

const ERR_MAP = {
    NotAllowedError: 'denied', SecurityError: 'denied', PermissionDeniedError: 'denied',
    NotReadableError: 'busy', TrackStartError: 'busy', AbortError: 'busy',
    NotFoundError: 'no-device', DevicesNotFoundError: 'no-device', OverconstrainedError: 'no-device',
};

let handLandmarker = null, video = null, camStream = null, camState = 'idle';
let camStarting = false, lastVideoTime = -1, lastDetectMs = 0, consecutiveErrors = 0, running = false, busyRetryTimer = null;
let callbacks = { onStatus: () => {}, onDebug: () => {}, onGestureChange: () => {}, onCameraState: () => {} };

export function setGestureCallbacks(cbs) { callbacks = { ...callbacks, ...cbs }; }

function updateCamState(nextState, extra = '') {
    camState = nextState;
    const base = CAM_LABELS[nextState] || nextState;
    callbacks.onStatus(extra ? `${base} (${extra})` : base);
    callbacks.onCameraState({
        on: nextState === 'live' || nextState === 'loading-model',
        visible: nextState !== 'idle',
        state: nextState,
        canRetry: nextState === 'denied' || nextState === 'busy' || nextState === 'ended' || nextState === 'error',
    });
}

async function ensureModelLoaded() {
    if (handLandmarker) return true;
    const loadTask = (async () => {
        const mpUrl = new URL('./vendor/mediapipe/vision_bundle.js', typeof document !== 'undefined' ? document.baseURI : import.meta.url).href;
        const MP = await import(mpUrl);
        const vision = await MP.FilesetResolver.forVisionTasks(WASM_PATH);
        const make = (delegate) => ({ baseOptions: { modelAssetPath: MODEL_PATH, delegate }, runningMode: 'VIDEO', numHands: 1 });
        try { handLandmarker = await MP.HandLandmarker.createFromOptions(vision, make('GPU')); }
        catch { handLandmarker = await MP.HandLandmarker.createFromOptions(vision, make('CPU')); }
        return true;
    })();
    const timeout = new Promise((_, rej) => setTimeout(() => rej(new Error('模型下载超时，请点重试')), 90000));
    return Promise.race([loadTask, timeout]);
}

function d2(a, b) {
    const dx = a.x - b.x, dy = a.y - b.y;
    return Math.sqrt(dx * dx + dy * dy);
}

/** 零分配 4 大手势分类器（抗 NaN、尺度/平移/旋转/手背镜像无关） */
export function classifyGesture(lm) {
    if (!lm || lm.length < 21) return { gesture: 'none', handSize: 0, extRatio: 0, pinchRatio: 9, isTightFist: false };
    const w = lm[0], m9 = lm[9];
    const handSize = d2(w, m9);
    if (!Number.isFinite(handSize) || handSize < CONFIG.gestures.minHandSize) {
        return { gesture: 'none', handSize: 0, extRatio: 0, pinchRatio: 9, isTightFist: false };
    }

    const t8 = d2(lm[8], w),  t12 = d2(lm[12], w), t16 = d2(lm[16], w), t20 = d2(lm[20], w);
    const p6 = d2(lm[6], w),  p10 = d2(lm[10], w), p14 = d2(lm[14], w), p18 = d2(lm[18], w);
    const pDist = d2(lm[4], lm[8]), vDist = d2(lm[8], lm[12]);

    if (!Number.isFinite(t8 + t12 + t16 + t20 + p6 + p10 + p14 + p18 + pDist + vDist)) {
        return { gesture: 'none', handSize: 0, extRatio: 0, pinchRatio: 9, isTightFist: false };
    }

    const iUp = t8 > p6 * 1.12, mUp = t12 > p10 * 1.12, rUp = t16 > p14 * 1.12, kUp = t20 > p18 * 1.12;
    const invH = 1 / handSize;
    const extRatio = (t8 + t12 + t16 + t20) * 0.25 * invH;
    const pinchRatio = pDist * invH;
    const g = CONFIG.gestures;
    const isTightFist = extRatio < g.fistExtensionRatio && !iUp && !mUp && !rUp && !kUp;

    let gesture = 'none';
    if (iUp && mUp && !rUp && !kUp && vDist * invH > 0.36) gesture = 'vsign';
    else if (isTightFist) gesture = 'fist';
    else if (pinchRatio < g.pinchRatio) gesture = 'pinch';
    else if (extRatio > g.openExtensionRatio) gesture = 'open';

    return { gesture, handSize, extRatio, pinchRatio, isTightFist };
}

export function triggerPinchPhotoAction(state = STATE) {
    if (getPhotoCount() === 0) return 'none';
    state.mode = 'MEMORY';
    state.targetExpansion = 1;
    if (!state.hasFocusedPhoto) {
        state.activePhotoIndex = 0;
        state.hasFocusedPhoto = true;
        playChime('swipe');
        return 'entered';
    }
    stepActivePhoto(1);
    playChime('swipe');
    return 'next';
}

/** 捏住放大 · 松开收回 · 再捏下一张状态机（严格保持 pinchArmed === !pinchHeld 且抗 NaN/开场锁死） */
export function createGestureTracker(state = STATE) {
    let cand = 'none', candFrames = 0, confirmed = 'none';
    let smoothPinch = null, pinchHeld = false, enterFrames = 0, relFrames = 0, fistFrames = 0;
    let minPinch = 1.0, lastPinchMs = -Infinity;

    function clearPinch() {
        pinchHeld = false; enterFrames = 0; relFrames = 0; fistFrames = 0; minPinch = 1.0;
    }

    function releaseToGalaxy() {
        clearPinch();
        if (confirmed === 'pinch') confirmed = 'none';
        if (state.mode === 'MEMORY') {
            state.mode = 'GALAXY';
            state.targetExpansion = 1;
            playChime('compact');
            return 'release';
        }
        return null;
    }

    function reset({ releaseMemory = true } = {}) {
        const released = releaseMemory && pinchHeld ? releaseToGalaxy() : null;
        clearPinch();
        cand = 'none'; candFrames = 0; confirmed = 'none'; smoothPinch = null;
        return released;
    }

    function applyAction(gesture) {
        if (gesture === 'fist')  { state.mode = 'TREE';      state.targetExpansion = 0; playChime('compact');  return 'fist'; }
        if (gesture === 'open')  { state.mode = 'GALAXY';    state.targetExpansion = 1; playChime('expand');   return 'open'; }
        if (gesture === 'pinch') { triggerPinchPhotoAction(state);                      return 'pinch'; }
        if (gesture === 'vsign') { state.mode = 'GREETINGS';                            playChime('greeting'); return 'vsign'; }
        return null;
    }

    const snap = (triggered = null) => ({
        confirmedGesture: confirmed, triggered, pinchArmed: !pinchHeld, pinchHeld, smoothPinch: smoothPinch ?? 1,
    });

    function step(info, nowMs = performance.now()) {
        if (!info || !Number.isFinite(info.pinchRatio) || state.introRunning) return snap(null);
        const g = CONFIG.gestures;
        smoothPinch = smoothPinch === null ? info.pinchRatio : smoothPinch * 0.35 + info.pinchRatio * 0.65;

        if (pinchHeld) {
            if (info.isTightFist) {
                if (++fistFrames >= g.debounceFrames) {
                    clearPinch();
                    confirmed = 'fist';
                    return snap(applyAction('fist'));
                }
            } else fistFrames = 0;

            if (smoothPinch < g.pinchRatio) {
                if (smoothPinch < minPinch) minPinch = smoothPinch;
                relFrames = 0;
                return snap(null);
            }
            if (smoothPinch > Math.max(g.pinchReleaseRatio, minPinch + g.pinchReleaseDelta)) {
                if (++relFrames >= 3) return snap(releaseToGalaxy());
            } else relFrames = 0;
            return snap(null);
        }

        if (!info.isTightFist && info.gesture !== 'vsign' && smoothPinch < g.pinchRatio) {
            if (++enterFrames >= 2 && nowMs - lastPinchMs >= g.pinchCooldownMs) {
                pinchHeld = true; enterFrames = 0; relFrames = 0; fistFrames = 0;
                minPinch = smoothPinch; lastPinchMs = nowMs;
                confirmed = 'pinch'; cand = 'pinch'; candFrames = 2;
                return snap(applyAction('pinch'));
            }
            return snap(null);
        }
        enterFrames = 0;

        const eff = info.gesture === 'pinch' ? 'none' : info.gesture;
        if (eff === cand) candFrames++;
        else { cand = eff; candFrames = eff === 'none' ? 0 : 1; }

        let triggered = null;
        if (cand !== 'none' && candFrames >= g.debounceFrames && confirmed !== cand) {
            confirmed = cand;
            triggered = applyAction(confirmed);
        }
        return snap(triggered);
    }

    return { step, reset };
}

const tracker = createGestureTracker(STATE);

function stopStreamOnly() {
    camStream?.getTracks().forEach((t) => { try { t.stop(); } catch {} });
    camStream = null;
    if (video) video.srcObject = null;
}

export async function initGestures() {
    if (camStarting) return false;
    video = document.getElementById('webcam');
    if (!video || !navigator.mediaDevices?.getUserMedia) { updateCamState('no-device'); return false; }

    camStarting = true;
    clearTimeout(busyRetryTimer); busyRetryTimer = null;
    try {
        stopStreamOnly();
        updateCamState('requesting');
        const stream = await navigator.mediaDevices.getUserMedia({
            video: { facingMode: 'user', width: { ideal: 640 }, height: { ideal: 480 }, frameRate: { ideal: IS_MOBILE ? 24 : 30 } },
            audio: false,
        });
        camStream = stream;
        video.srcObject = stream;
        await video.play().catch(() => {});
        stream.getVideoTracks()[0]?.addEventListener('ended', () => { running = false; STATE.cameraEnabled = false; updateCamState('ended'); });

        // 立刻点亮摄像头画面（不再黑屏等待），等轻量照片先加载完再拉取 16MB 手势模型，避免抢占照片与 BGM 带宽
        STATE.cameraEnabled = true;
        updateCamState('loading-model');
        await waitForPhotos(2200);
        if (!STATE.cameraEnabled) return false;
        await ensureModelLoaded();
        if (!STATE.cameraEnabled) return false;

        running = true;
        tracker.reset({ releaseMemory: false });
        updateCamState('live');
        predictLoop();
        return true;
    } catch (err) {
        STATE.cameraEnabled = false;
        stopStreamOnly();
        const next = ERR_MAP[err?.name] || 'error';
        updateCamState(next, next === 'error' ? err?.message || err?.name || '模型或设备异常' : '');
        if (next === 'busy') busyRetryTimer = setTimeout(() => { if (camState === 'busy') initGestures(); }, 4000);
        return false;
    } finally { camStarting = false; }
}

export function stopGestures() {
    running = false; STATE.cameraEnabled = false; STATE.hand.detected = false; STATE.hand.gesture = 'none';
    tracker.reset({ releaseMemory: true });
    clearTimeout(busyRetryTimer); busyRetryTimer = null;
    stopStreamOnly();
    updateCamState('idle');
}

if (typeof window !== 'undefined') window.addEventListener('pagehide', stopStreamOnly);

function predictLoop() {
    if (!running) return;
    try {
        if (handLandmarker && video && video.readyState >= 2 && video.currentTime !== lastVideoTime) {
            const now = performance.now();
            if (now - lastDetectMs >= (IS_MOBILE ? 70 : 33)) {
                lastDetectMs = now; lastVideoTime = video.currentTime;
                processHandResult(handLandmarker.detectForVideo(video, now), now);
                consecutiveErrors = 0;
            }
        }
    } catch {
        if (++consecutiveErrors === 30) callbacks.onStatus('手势推理异常 · 键鼠触控照常可用');
    } finally {
        if (running) requestAnimationFrame(predictLoop);
    }
}

function processHandResult(result, nowMs) {
    if (!result.landmarks?.length) {
        STATE.hand.detected = false; STATE.hand.gesture = 'none';
        const released = tracker.reset({ releaseMemory: true });
        callbacks.onStatus('等待手势（建议距镜头 25–45cm）');
        callbacks.onDebug('—');
        callbacks.onGestureChange(released ? 'open' : 'none');
        return;
    }
    const lm = result.landmarks[0];
    const info = classifyGesture(lm);
    if (info.handSize < CONFIG.gestures.minHandSize) { STATE.hand.detected = false; return; }

    const handedness = result.handednesses?.[0]?.[0]?.categoryName || 'Right';
    STATE.hand.detected = true; STATE.hand.handedness = handedness;
    STATE.hand.x = -(lm[9].x - 0.5) * 2; STATE.hand.y = (lm[9].y - 0.5) * 2;
    const res = tracker.step(info, nowMs);
    callbacks.onDebug(`${handedness} · ext ${info.extRatio.toFixed(2)} · pinch ${res.smoothPinch.toFixed(2)} · hold ${res.pinchHeld ? 'Y' : 'N'}`);

    if (res.triggered === 'release') {
        STATE.hand.gesture = 'none';
        callbacks.onStatus('已松开 · 照片已收回，再捏看下一张');
        callbacks.onGestureChange('none');
    } else if (res.confirmedGesture !== 'none') {
        STATE.hand.gesture = res.confirmedGesture;
        callbacks.onStatus(`已识别：${gestureLabel(res.confirmedGesture)}`);
        callbacks.onGestureChange(res.confirmedGesture);
    } else if (res.triggered) {
        callbacks.onGestureChange(res.triggered);
    }
}

function gestureLabel(g) {
    if (g === 'pinch') {
        const meta = getActivePhotoMeta();
        return meta.total > 0 ? `捏住 · 第 ${meta.index + 1}/${meta.total} 张（松开收回）` : '捏住看图';
    }
    return { fist: '握拳 · 聚拢成树', open: '张手 · 星环展开', vsign: '比耶 · 专属祝福贺卡' }[g] || '识别中';
}
