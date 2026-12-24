import * as THREE from '../../vendor/three/core/three.module.js';
import { damp } from '../config.js?v=12';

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
