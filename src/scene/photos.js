/**
 * 拍立得记忆碎片系统（好友专属照片 sRGB 规整 / 8 张离线冬日插画 / 轻盈缓慢收回）
 */
import * as THREE from '../../vendor/three/core/three.module.js';
import { CONFIG, STATE, getEffectiveEffects, damp } from '../config.js';
import { mainGroup, camera, controls, renderer } from './scene.js';

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const _invMatrix = new THREE.Matrix4(), _camFwd = new THREE.Vector3(), _focusW = new THREE.Vector3();
const _tmpTarget = new THREE.Vector3(), _tmpScale = new THREE.Vector3();
const _pQuat = new THREE.Quaternion(), _tQuat = new THREE.Quaternion();

const photoGroup = new THREE.Group();
export const photoItems = [];
let onCountChangeCb = null;

export const PHOTO_DAMP = { focusPos: 10.0, focusQuat: 12.0, focusScale: 9.5, returnPos: 1.85, returnScale: 1.95, idlePos: 4.2, idleScale: 4.5, returnDuration: 1.6 };

/** 抗 NaN / 负数的安全欧几里得取模索引 */
export function safeModIndex(index, total) {
    if (!Number.isFinite(total) || total <= 0) return 0;
    const n = Math.floor(total);
    const safe = Number.isFinite(index) ? Math.trunc(index) : 0;
    return ((safe % n) + n) % n;
}

/** 保持原图纵横比、零留白裁切算法（支持竖图人物头部对齐 focusY ∈ [0, 1]） */
export function computeCoverCrop(srcW, srcH, padX, padTop, boxW, boxH, focusY = 0.5) {
    const imgA = srcW / srcH, boxA = boxW / boxH;
    const fy = Number.isFinite(focusY) ? Math.min(1, Math.max(0, focusY)) : 0.5;
    const dw = imgA > boxA ? boxH * imgA : boxW;
    const dh = imgA > boxA ? boxH : boxW / imgA;
    return { dx: padX - (dw - boxW) * 0.5, dy: padTop - (dh - boxH) * fy, dw, dh };
}

export function setPhotoCountCallback(cb) { onCountChangeCb = cb; }
export function getPhotoCount() { return photoItems.length; }

export function getActivePhotoMeta() {
    if (!photoItems.length) return { index: 0, total: 0, title: '' };
    const idx = safeModIndex(STATE.activePhotoIndex, photoItems.length);
    STATE.activePhotoIndex = idx;
    return { index: idx, total: photoItems.length, title: photoItems[idx].title };
}

export function stepActivePhoto(delta) {
    if (!photoItems.length) return getActivePhotoMeta();
    STATE.activePhotoIndex = safeModIndex(safeModIndex(STATE.activePhotoIndex, photoItems.length) + (Number.isFinite(delta) ? Math.trunc(delta) : 0), photoItems.length);
    return getActivePhotoMeta();
}

let photosDonePromise = Promise.resolve();
export function waitForPhotos(maxWaitMs = 2500) {
    return Promise.race([photosDonePromise, new Promise((r) => setTimeout(r, maxWaitMs))]);
}

export function initPhotos() {
    if (!photoGroup.parent) mainGroup.add(photoGroup);
    const list = STATE.friend?.photos || [];
    if (!list.length) {
        BUILTIN_SCENES.forEach((s, i) => addPolaroidMesh(drawIllustration(s), s.title, `builtin-${i}`, false, 0.5, i));
        layoutPhotos();
        onCountChangeCb?.(photoItems.length);
        photosDonePromise = Promise.resolve();
        return photosDonePromise;
    }

    // 渐进式逐张上树：加载完 1 张立刻挂 1 张（自动按原序排列 + 失败自动重试 1 次），绝不因单张慢导致整棵树无图
    let loaded = 0;
    const tasks = list.map((p, i) => {
        if (!p?.src) return Promise.resolve();
        return loadSrgbCanvasWithRetry(p.src, 1)
            .then((c) => {
                if (addPolaroidMesh(c, p.title || `回忆 #${i + 1}`, `friend-${i}`, false, p.focusY, i)) {
                    loaded++;
                    photoItems.sort((a, b) => a.orderIdx - b.orderIdx);
                    layoutPhotos();
                    onCountChangeCb?.(photoItems.length);
                }
            })
            .catch(() => {});
    });

    photosDonePromise = Promise.all(tasks).then(() => {
        if (loaded === 0) {
            BUILTIN_SCENES.forEach((s, i) => addPolaroidMesh(drawIllustration(s), s.title, `builtin-${i}`, false, 0.5, i));
            layoutPhotos();
            onCountChangeCb?.(photoItems.length);
        }
    });
    return photosDonePromise;
}

const BUILTIN_SCENES = [
    { title: '雪夜木屋', p: ['#0b1e2d', '#1c3f57', '#f7b955'], kind: 'cabin' },
    { title: '圣诞集市', p: ['#1b1326', '#4a243b', '#ffcf70'], kind: 'cabin' },
    { title: '松林极光', p: ['#071821', '#14594c', '#7ef2c8'], kind: 'aurora' },
    { title: '炉火热可可', p: ['#24110c', '#632818', '#ffb35c'], kind: 'cabin' },
    { title: '午夜冰湖', p: ['#091a30', '#1f4e78', '#b8e8ff'], kind: 'tree' },
    { title: '雪山列车', p: ['#10182b', '#2b3d63', '#ffd88a'], kind: 'train' },
    { title: '平安夜烟火', p: ['#120c21', '#2c1d4a', '#ffe082'], kind: 'fireworks' },
    { title: '雪夜提灯', p: ['#0c201d', '#1f473e', '#ffcf7d'], kind: 'tree' },
];

let scratchIllust = null;

function drawIllustration(spec) {
    const W = 512, H = 384;
    if (!scratchIllust) { scratchIllust = document.createElement('canvas'); scratchIllust.width = W; scratchIllust.height = H; }
    const ctx = scratchIllust.getContext('2d', { colorSpace: 'srgb' });

    const sky = ctx.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, spec.p[0]); sky.addColorStop(0.68, spec.p[1]); sky.addColorStop(1, '#091018');
    ctx.fillStyle = sky; ctx.fillRect(0, 0, W, H);

    for (let i = 0; i < 65; i++) {
        ctx.fillStyle = `rgba(255,250,235,${0.35 + (i % 5) * 0.13})`;
        ctx.beginPath();
        ctx.arc((Math.sin(i * 127.1 + spec.title.length) * 0.5 + 0.5) * W, (Math.cos(i * 311.7) * 0.5 + 0.5) * H * 0.65, 0.7 + (i % 3) * 0.65, 0, Math.PI * 2);
        ctx.fill();
    }

    if (spec.kind === 'aurora') {
        const ag = ctx.createLinearGradient(0, 40, W, 190);
        ag.addColorStop(0, 'rgba(72,245,190,0)'); ag.addColorStop(0.35, 'rgba(72,245,190,0.48)');
        ag.addColorStop(0.7, 'rgba(130,210,255,0.42)'); ag.addColorStop(1, 'rgba(130,210,255,0)');
        ctx.fillStyle = ag; ctx.beginPath();
        ctx.moveTo(0, 170); ctx.bezierCurveTo(140, 40, 320, 190, W, 80);
        ctx.lineTo(W, 210); ctx.bezierCurveTo(320, 260, 160, 130, 0, 230); ctx.fill();
    } else if (spec.kind === 'fireworks') {
        for (const [cx, cy, r] of [[150, 120, 68], [335, 95, 82], [245, 165, 52]]) {
            for (let a = 0; a < 24; a++) {
                const ang = (a / 24) * Math.PI * 2;
                ctx.strokeStyle = a % 2 ? 'rgba(255,176,198,0.75)' : 'rgba(255,226,138,0.85)';
                ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(cx, cy); ctx.lineTo(cx + Math.cos(ang) * r, cy + Math.sin(ang) * r); ctx.stroke();
            }
        }
    } else {
        const glow = ctx.createRadialGradient(W * 0.5, H * 0.58, 10, W * 0.5, H * 0.58, 180);
        glow.addColorStop(0, spec.p[2] + 'aa'); glow.addColorStop(0.5, spec.p[2] + '26'); glow.addColorStop(1, 'rgba(0,0,0,0)');
        ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);
    }

    // 远山与雪坡
    ctx.fillStyle = '#0e1d26'; ctx.beginPath();
    ctx.moveTo(0, 285); ctx.quadraticCurveTo(130, 215, 255, 270); ctx.quadraticCurveTo(385, 200, W, 265); ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.fill();
    const sg = ctx.createLinearGradient(0, 275, 0, H); sg.addColorStop(0, '#c8dce8'); sg.addColorStop(1, '#8ea9bd');
    ctx.fillStyle = sg; ctx.beginPath(); ctx.moveTo(0, 295); ctx.quadraticCurveTo(256, 265, W, 300); ctx.lineTo(W, H); ctx.lineTo(0, H); ctx.fill();

    const drawPine = (x, by, h) => {
        ctx.fillStyle = '#0a1e1c';
        for (let k = 0; k < 3; k++) {
            const ty = by - h + k * h * 0.24, hw = (k + 1.1) * h * 0.16;
            ctx.beginPath(); ctx.moveTo(x, ty); ctx.lineTo(x - hw, ty + h * 0.44); ctx.lineTo(x + hw, ty + h * 0.44); ctx.fill();
        }
    };
    [45, 92, 130, 395, 442, 478].forEach((x, i) => drawPine(x, 312 + (i % 2) * 8, 72 + (i % 3) * 26));

    if (spec.kind === 'cabin') {
        ctx.fillStyle = '#2d1c16'; ctx.fillRect(184, 238, 144, 62);
        ctx.fillStyle = '#eef5fa'; ctx.beginPath(); ctx.moveTo(168, 240); ctx.lineTo(256, 184); ctx.lineTo(344, 240); ctx.fill();
        ctx.shadowColor = '#ffb74d'; ctx.shadowBlur = 24; ctx.fillStyle = '#ffe082';
        ctx.fillRect(210, 258, 28, 26); ctx.fillRect(274, 258, 28, 26); ctx.fillRect(246, 264, 20, 36);
    } else if (spec.kind === 'train') {
        ctx.fillStyle = '#1b2638'; ctx.fillRect(96, 254, 310, 42);
        ctx.shadowColor = '#ffd573'; ctx.shadowBlur = 18; ctx.fillStyle = '#ffe599';
        for (let wx = 112; wx < 385; wx += 36) ctx.fillRect(wx, 264, 22, 16);
    } else {
        drawPine(256, 318, 155);
        ctx.shadowColor = '#ffd670'; ctx.shadowBlur = 16; ctx.fillStyle = '#ffec9e';
        for (let k = 0; k < 22; k++) {
            const p = k / 22;
            ctx.beginPath(); ctx.arc(256 + Math.sin(p * 18) * 44 * (1 - p), 304 - p * 126, 3.2, 0, Math.PI * 2); ctx.fill();
        }
    }
    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    for (let i = 0; i < 42; i++) {
        ctx.beginPath();
        ctx.arc((Math.sin(i * 89.3 + 4) * 0.5 + 0.5) * W, (Math.cos(i * 41.7 + 2) * 0.5 + 0.5) * H, 1.3 + (i % 3) * 0.9, 0, Math.PI * 2);
        ctx.fill();
    }
    return scratchIllust;
}

let sharedPolaroidGeo = null;
let sharedPolaroidEdgeMat = null;

function createPolaroidCardTexture(src, title, focusY = 0.2) {
    const W = 540, H = 720, padX = 26, padTop = 26, boxW = W - 52, boxH = 586;
    const canvas = document.createElement('canvas'); canvas.width = W; canvas.height = H;
    const ctx = canvas.getContext('2d', { colorSpace: 'srgb' });
    const bg = ctx.createLinearGradient(0, 0, W, H); bg.addColorStop(0, '#ebe3d3'); bg.addColorStop(1, '#dbd1bc');
    ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
    ctx.strokeStyle = 'rgba(168,134,68,0.52)'; ctx.lineWidth = 4; ctx.strokeRect(8, 8, W - 16, H - 16);

    ctx.save(); ctx.beginPath(); ctx.rect(padX, padTop, boxW, boxH); ctx.clip();
    if (src?.width && src?.height) {
        const { dx, dy, dw, dh } = computeCoverCrop(src.width, src.height, padX, padTop, boxW, boxH, focusY);
        ctx.drawImage(src, dx, dy, dw, dh);
    }
    ctx.restore();

    ctx.fillStyle = '#2a2118'; ctx.font = '500 32px "Songti SC","PingFang SC",Georgia,serif';
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText((title || '圣诞回忆').slice(0, 18), W * 0.5, padTop + boxH + (H - padTop - boxH) * 0.52);

    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.generateMipmaps = true;
    tex.anisotropy = Math.min(8, renderer?.capabilities?.getMaxAnisotropy?.() || 4);
    tex.needsUpdate = true;
    return tex;
}

function addPolaroidMesh(sourceCanvas, title, id, doLayout = true, focusY = 0.2, orderIdx = photoItems.length) {
    if (photoItems.length >= CONFIG.photos.maxCount) return false;
    if (!sharedPolaroidGeo) sharedPolaroidGeo = new THREE.BoxGeometry(1.80, 2.40, 0.055);
    if (!sharedPolaroidEdgeMat) sharedPolaroidEdgeMat = new THREE.MeshStandardMaterial({ color: 0xc9ae70, roughness: 0.4, metalness: 0.55 });

    const frontMat = new THREE.MeshBasicMaterial({ map: createPolaroidCardTexture(sourceCanvas, title, focusY), toneMapped: false });
    frontMat.color.setRGB(0.86, 0.86, 0.86);
    const group = new THREE.Group();
    group.add(new THREE.Mesh(sharedPolaroidGeo, [sharedPolaroidEdgeMat, sharedPolaroidEdgeMat, sharedPolaroidEdgeMat, sharedPolaroidEdgeMat, frontMat, frontMat]));
    group.scale.setScalar(0.85);
    photoGroup.add(group);

    photoItems.push({
        id, group, orderIdx, title: title || `回忆 #${photoItems.length + 1}`,
        posTree: new THREE.Vector3(), posGalaxy: new THREE.Vector3(),
        baseScale: 0.85, orbitAngle: 0, orbitRadius: 15, orbitY: 0, wasFocused: false, returnTimer: 0,
    });
    if (doLayout) { layoutPhotos(); onCountChangeCb?.(photoItems.length); }
    return true;
}

async function loadSrgbCanvasWithRetry(src, retries = 1) {
    try { return await loadSrgbCanvas(src); }
    catch (err) {
        if (retries <= 0) throw err;
        await new Promise((r) => setTimeout(r, 400));
        return loadSrgbCanvas(src + (src.includes('?') ? '&' : '?') + 'r=' + Date.now());
    }
}

async function loadSrgbCanvas(src) {
    const img = await new Promise((res, rej) => {
        const el = new Image(); el.decoding = 'async'; el.onload = () => res(el); el.onerror = rej; el.src = src;
    });
    const ow = img.naturalWidth || img.width || 512, oh = img.naturalHeight || img.height || 512;
    const sc = Math.min(1, 1024 / Math.max(ow, oh));
    const c = document.createElement('canvas'); c.width = Math.max(2, Math.round(ow * sc)); c.height = Math.max(2, Math.round(oh * sc));
    const ctx = c.getContext('2d', { colorSpace: 'srgb', alpha: false });
    ctx.fillStyle = '#0e0e0e'; ctx.fillRect(0, 0, c.width, c.height); ctx.drawImage(img, 0, 0, c.width, c.height);
    return c;
}

function layoutPhotos() {
    const total = photoItems.length;
    if (!total) return;
    const { height: H, radius: R } = CONFIG.tree, usableH = H * 0.78, stepY = usableH / total;
    photoItems.forEach((item, i) => {
        const y = -usableH * 0.5 + stepY * (i + 0.5), normH = (y + H * 0.5) / H;
        const r = Math.max(R * (1 - normH), 1.4) + 1.55, a = normH * Math.PI * 2 * CONFIG.photos.loops + i * GOLDEN_ANGLE;
        item.posTree.set(Math.cos(a) * r, y, Math.sin(a) * r);
        item.orbitAngle = (i / total) * Math.PI * 2;
        item.orbitRadius = 14.5 + (i % 3) * 2.6;
        item.orbitY = Math.sin(item.orbitAngle * 2 + i) * 4.8;
        item.posGalaxy.set(Math.cos(item.orbitAngle) * item.orbitRadius, item.orbitY, Math.sin(item.orbitAngle) * item.orbitRadius);
    });
}

export function updatePhotos(dt, elapsed) {
    const fx = getEffectiveEffects(), isMemory = STATE.mode === 'MEMORY';
    const vis = THREE.MathUtils.clamp((STATE.director.buildProgress - 0.35) * 1.6, 0, 1)
        * (fx.alwaysShowPhotos || isMemory ? 1 : THREE.MathUtils.smoothstep(STATE.expansion, 0.08, 0.45));
    photoGroup.visible = vis > 0.01;
    if (!photoGroup.visible || !photoItems.length) return;

    const smoothExp = STATE.expansion * STATE.expansion * (3 - 2 * STATE.expansion);
    const activeIdx = safeModIndex(STATE.activePhotoIndex, photoItems.length);

    let focusScale = 2.32;
    if (isMemory) {
        camera.updateMatrixWorld();
        camera.getWorldDirection(_camFwd);
        const camDist = controls ? camera.position.distanceTo(controls.target) : camera.position.length();
        const isPortrait = camera.aspect < 0.78;
        const safeDist = Math.max(7.5, Math.min(isPortrait ? 15.5 : 13.0, camDist * 0.55));
        const visH = 2 * safeDist * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5));
        const visW = visH * camera.aspect;
        focusScale = Math.min((visH * (isPortrait ? 0.52 : 0.58)) / 2.40, (visW * (isPortrait ? 0.78 : 0.58)) / 1.80) * STATE.photoZoom;
        _focusW.copy(camera.position).addScaledVector(_camFwd, safeDist).addScaledVector(camera.up, isPortrait ? 0.55 : 0.35);
        _invMatrix.copy(mainGroup.matrixWorld).invert();
        mainGroup.getWorldQuaternion(_pQuat);
        _tQuat.copy(_pQuat).invert().multiply(camera.quaternion);
    }

    for (let i = 0; i < photoItems.length; i++) {
        const item = photoItems[i];
        if (isMemory && i === activeIdx) {
            item.wasFocused = true; item.returnTimer = 0;
            _tmpTarget.copy(_focusW).applyMatrix4(_invMatrix);
            item.group.position.lerp(_tmpTarget, damp(PHOTO_DAMP.focusPos, dt));
            item.group.quaternion.slerp(_tQuat, damp(PHOTO_DAMP.focusQuat, dt));
            item.group.scale.lerp(_tmpScale.setScalar(focusScale), damp(PHOTO_DAMP.focusScale, dt));
            item.group.renderOrder = 20;
        } else {
            if (item.wasFocused) { item.wasFocused = false; item.returnTimer = PHOTO_DAMP.returnDuration; }
            if (item.returnTimer > 0) item.returnTimer = Math.max(0, item.returnTimer - dt);
            const returning = item.returnTimer > 0;
            item.group.renderOrder = returning ? 10 : 0;

            const a = item.orbitAngle + elapsed * 0.08 * smoothExp;
            _tmpTarget.set(
                THREE.MathUtils.lerp(item.posTree.x, Math.cos(a) * item.orbitRadius, smoothExp),
                THREE.MathUtils.lerp(item.posTree.y, item.orbitY + Math.sin(elapsed * 1.1 + i) * 0.45 * smoothExp, smoothExp),
                THREE.MathUtils.lerp(item.posTree.z, Math.sin(a) * item.orbitRadius, smoothExp)
            );
            item.group.position.lerp(_tmpTarget, damp(returning ? PHOTO_DAMP.returnPos : PHOTO_DAMP.idlePos, dt));
            if (smoothExp < 0.25) { item.group.lookAt(0, item.group.position.y, 0); item.group.rotateY(Math.PI); }
            else item.group.lookAt(camera.position);
            const baseS = item.baseScale * vis * (1 + smoothExp * 0.72) * (isMemory ? 0.65 : 1);
            item.group.scale.lerp(_tmpScale.setScalar(Math.max(0.0001, baseS)), damp(returning ? PHOTO_DAMP.returnScale : PHOTO_DAMP.idleScale, dt));
        }
    }
}
