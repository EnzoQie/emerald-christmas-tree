/**
 * 导出高清无 UI 留念图（翡翠星夜背景 + WebGL 画面 + Merry Christmas）
 */
import { getEffectiveEffects } from '../config.js?v=12';
import { composer as defaultComposer, renderer as defaultRenderer } from '../scene/scene.js?v=12';

export function renderSnapshotCanvas({
    gl = defaultRenderer?.domElement,
    composer = defaultComposer,
    fx = getEffectiveEffects(),
    canvas = document.createElement('canvas'),
} = {}) {
    composer?.render();
    canvas.width = gl.width;
    canvas.height = gl.height;
    const ctx = canvas.getContext('2d');
    const w = canvas.width, h = canvas.height;

    const grad = ctx.createRadialGradient(w * 0.5, h * 0.48, w * 0.04, w * 0.5, h * 0.5, w * 0.68);
    grad.addColorStop(0, fx.bgCenter);
    grad.addColorStop(1, fx.bgEdge);
    ctx.fillStyle = grad;
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(gl, 0, 0);

    const scale = w / 1600;
    ctx.textAlign = 'center';
    ctx.shadowColor = fx.ribbonPrimary;
    ctx.shadowBlur = 32 * scale;
    ctx.font = `italic 400 ${Math.round(58 * scale)}px "Cinzel", Georgia, serif`;
    ctx.fillStyle = '#fff9ee';
    ctx.fillText('Merry Christmas', w * 0.5, h - 62 * scale);
    return canvas;
}

export async function saveSnapshot(opts) {
    const canvas = renderSnapshotCanvas(opts);
    const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
    if (!blob) return false;
    const filename = `emerald-christmas-tree-${new Date().toISOString().slice(0, 19).replace(/[:T]/g, '-')}.png`;
    // 移动端优先调用系统分享面板（iOS/Android 可直接保存到相册）
    if (typeof File !== 'undefined' && navigator?.canShare) {
        const file = new File([blob], filename, { type: 'image/png' });
        if (navigator.canShare({ files: [file] })) {
            try { await navigator.share({ files: [file], title: '翡翠星愿 · 3D 圣诞树' }); return true; }
            catch (e) { if (e?.name === 'AbortError') return false; }
        }
    }
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url; a.download = filename; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 8000);
    return true;
}
