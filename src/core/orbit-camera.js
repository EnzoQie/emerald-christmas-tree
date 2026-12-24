import * as THREE from '../../vendor/three/core/three.module.js';
import { damp } from '../config.js?v=14';

/**
 * 零依赖帧率无关阻尼轨道相机控制器（支持鼠标拖拽/滚轮、触控单指旋转/双指缩放）
 */
export function createOrbitControls(camera, domElement, opts = {}) {
    const target = new THREE.Vector3(0, opts.targetY ?? 0.4, 0);
    const minDist = opts.minDistance ?? 16;
    const maxDist = opts.maxDistance ?? 95;
    const minPolar = opts.minPolarAngle ?? Math.PI * 0.16;
    const maxPolar = opts.maxPolarAngle ?? Math.PI * 0.54;
    const dampRate = opts.dampingRate ?? 3.4;

    const offset = camera.position.clone().sub(target);
    const spherical = new THREE.Spherical().setFromVector3(offset);
    spherical.radius = THREE.MathUtils.clamp(spherical.radius, minDist, maxDist);
    spherical.phi = THREE.MathUtils.clamp(spherical.phi, minPolar, maxPolar);
    const targetSpherical = spherical.clone();

    const listeners = { start: [], end: [] };
    const pointers = new Map();
    let prevPinchDist = null, isDragging = false, lastX = 0, lastY = 0;

    const emit = (t) => listeners[t]?.forEach((fn) => fn());
    const pinchDist = () => {
        const [a, b] = pointers.values();
        return Math.hypot(a.x - b.x, a.y - b.y);
    };

    domElement.addEventListener('pointerdown', (e) => {
        if (e.pointerType === 'mouse' && e.button !== 0) return;
        domElement.setPointerCapture?.(e.pointerId);
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pointers.size === 1) {
            isDragging = true; lastX = e.clientX; lastY = e.clientY; emit('start');
        } else if (pointers.size === 2) {
            prevPinchDist = pinchDist();
        }
    });

    domElement.addEventListener('pointermove', (e) => {
        if (!pointers.has(e.pointerId)) return;
        pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        if (pointers.size === 2) {
            const d = pinchDist();
            if (prevPinchDist > 0) {
                targetSpherical.radius = THREE.MathUtils.clamp(targetSpherical.radius * (prevPinchDist / Math.max(1, d)), minDist, maxDist);
            }
            prevPinchDist = d;
            return;
        }
        if (!isDragging) return;
        const speed = (2 * Math.PI) / Math.max(400, domElement.clientHeight || 600);
        targetSpherical.theta -= (e.clientX - lastX) * speed * 0.85;
        targetSpherical.phi = THREE.MathUtils.clamp(targetSpherical.phi - (e.clientY - lastY) * speed * 0.75, minPolar, maxPolar);
        lastX = e.clientX; lastY = e.clientY;
    });

    const onUp = (e) => {
        pointers.delete(e.pointerId);
        if (pointers.size < 2) prevPinchDist = null;
        if (pointers.size === 0 && isDragging) { isDragging = false; emit('end'); }
        else if (pointers.size === 1) { const r = pointers.values().next().value; lastX = r.x; lastY = r.y; }
    };
    domElement.addEventListener('pointerup', onUp);
    domElement.addEventListener('pointercancel', onUp);
    domElement.addEventListener('wheel', (e) => {
        e.preventDefault();
        targetSpherical.radius = THREE.MathUtils.clamp(targetSpherical.radius * (e.deltaY > 0 ? 1.07 : 0.93), minDist, maxDist);
    }, { passive: false });

    function update(dt = 1 / 60) {
        const k = damp(dampRate, dt);
        spherical.theta += (targetSpherical.theta - spherical.theta) * k;
        spherical.phi = THREE.MathUtils.clamp(spherical.phi + (targetSpherical.phi - spherical.phi) * k, minPolar, maxPolar);
        spherical.radius = THREE.MathUtils.clamp(spherical.radius + (targetSpherical.radius - spherical.radius) * k, minDist, maxDist);
        offset.setFromSpherical(spherical);
        camera.position.copy(target).add(offset);
        camera.lookAt(target);
    }

    update(0);
    return { target, update, addEventListener: (t, fn) => listeners[t]?.push(fn) };
}

/**
 * 360° 无限相对横移手势旋转器：
 *   - 按手掌相对位移 Δx 累加旋转，移开手后平滑惯性滑行并停留在当前朝向，绝不回弹到原点
 *   - 再次伸手从当前角度无缝续转，支持任意多圈 360° 旋转；手停在左右边缘也可缓慢续转
 */
export function createHandRotator() {
    let prevX = null, prevY = null, velY = 0, targetX = 0;
    return {
        reset() { prevX = null; prevY = null; velY = 0; },
        step({ rotation, hand, active, spinSpeed = 0, userControlling = false, dt = 1 / 60 }) {
            if (active && hand?.detected) {
                if (prevX !== null) {
                    const dx = hand.x - prevX, dy = hand.y - prevY;
                    if (Number.isFinite(dx) && Math.abs(dx) < 0.38) {
                        const deltaY = dx * Math.PI * 1.65;
                        rotation.y += deltaY;
                        if (dt > 0.001) velY = velY * 0.55 + (deltaY / dt) * 0.45;
                    }
                    if (Number.isFinite(dy) && Math.abs(dy) < 0.38) {
                        targetX = Math.max(-0.38, Math.min(0.38, targetX + dy * 0.55));
                    }
                }
                const edge = Math.abs(hand.x) - 0.62;
                if (edge > 0) {
                    const edgeVel = Math.sign(hand.x) * (edge / 0.38) * 1.65;
                    rotation.y += edgeVel * dt;
                    velY = velY * 0.8 + edgeVel * 0.2;
                }
                prevX = hand.x; prevY = hand.y;
                rotation.x += (targetX - rotation.x) * damp(5.0, dt);
            } else {
                prevX = null; prevY = null;
                if (Math.abs(velY) > 0.01) {
                    rotation.y += velY * dt;
                    velY *= Math.exp(-3.2 * dt);
                } else {
                    velY = 0;
                    if (!userControlling) rotation.y += spinSpeed * dt;
                }
                targetX += (0 - targetX) * damp(1.8, dt);
                rotation.x += (targetX - rotation.x) * damp(2.2, dt);
            }
            return rotation;
        },
    };
}
