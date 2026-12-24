import * as THREE from '../../vendor/three/core/three.module.js';
import { damp } from '../config.js';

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
 * 360° 丝滑阻尼相对横移手势旋转器：
 *   - 双级阻尼：先平滑 30fps MediaPipe 坐标消除抖动，再将相对位移柔和累加到 targetY，
 *     每帧 60/120Hz 丝滑追随 targetY（限速防猛甩、移开手原地柔停不回弹、可无限 360° 续转）
 */
export function createHandRotator() {
    let smoothX = null, smoothY = null, targetY = null, targetX = 0, velY = 0;
    return {
        reset() { smoothX = null; smoothY = null; velY = 0; },
        step({ rotation, hand, active, spinSpeed = 0, userControlling = false, dt = 1 / 60 }) {
            if (targetY === null) targetY = rotation.y;

            if (active && hand?.detected) {
                if (smoothX === null) {
                    // 伸手入镜首帧直接锚定，零跳变、绝不回弹
                    smoothX = hand.x;
                    smoothY = hand.y;
                    targetY = rotation.y;
                    velY = 0;
                } else {
                    const prevX = smoothX, prevY = smoothY;
                    const sK = damp(9.5, dt);
                    smoothX += (hand.x - smoothX) * sK;
                    smoothY += (hand.y - smoothY) * sK;

                    const dx = smoothX - prevX, dy = smoothY - prevY;
                    if (Number.isFinite(dx) && Math.abs(dx) > 0.002 && Math.abs(dx) < 0.25) {
                        const deltaY = Math.max(-0.10, Math.min(0.10, dx * Math.PI * 0.68));
                        targetY += deltaY;
                        if (dt > 0.001) {
                            const instVel = Math.max(-1.2, Math.min(1.2, deltaY / dt));
                            velY = velY * 0.78 + instVel * 0.22;
                        }
                    } else {
                        velY *= Math.exp(-6.0 * dt);
                    }
                    if (Number.isFinite(dy) && Math.abs(dy) < 0.25) {
                        targetX = Math.max(-0.28, Math.min(0.28, targetX + dy * 0.32));
                    }
                }
                // 边缘温柔续转：手停在画面最左/最右边缘时以柔和速度继续 360° 旋转
                const edge = Math.abs(smoothX) - 0.68;
                if (edge > 0) {
                    const edgeVel = Math.sign(smoothX) * (edge / 0.32) * 0.55;
                    targetY += edgeVel * dt;
                    velY = velY * 0.88 + edgeVel * 0.12;
                }
                const maxStep = 2.6 * Math.max(dt, 0.001);
                const stepY = (targetY - rotation.y) * damp(3.4, dt);
                rotation.y += Math.max(-maxStep, Math.min(maxStep, stepY));
                rotation.x += (targetX - rotation.x) * damp(3.6, dt);
            } else {
                smoothX = null; smoothY = null;
                if (Math.abs(velY) > 0.012) {
                    targetY += velY * dt;
                    velY *= Math.exp(-4.0 * dt);
                } else {
                    velY = 0;
                    if (!userControlling) targetY += spinSpeed * dt;
                }
                const maxStep = 2.6 * Math.max(dt, 0.001);
                const stepY = (targetY - rotation.y) * damp(3.4, dt);
                rotation.y += Math.max(-maxStep, Math.min(maxStep, stepY));
                targetX += (0 - targetX) * damp(1.8, dt);
                rotation.x += (targetX - rotation.x) * damp(2.2, dt);
            }
            return rotation;
        },
    };
}
