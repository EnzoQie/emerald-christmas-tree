/**
 * 飘雪与深空星海背景（100% GPU Vertex Shader 飘雪物理，每帧 CPU O(1) 零缓冲上传）
 */
import * as THREE from '../../vendor/three/core/three.module.js';
import { CONFIG, getEffectiveEffects } from '../config.js?v=12';
import { scene } from './scene.js?v=12';

export const SNOW_AREA = { x: 88, y: 58, z: 62 };

let snowMaterial = null;
let starMaterial = null;
let snowBurstBoost = 0;
let snowFallOffset = 0;

/** 精确镜像 GLSL mod 的垂直周期包裹函数（供属性测试与形式化验证复用） */
export function wrapSnowY(y0, speed, fallOffset, areaY = SNOW_AREA.y) {
    const halfY = areaY * 0.5;
    const raw = y0 - speed * fallOffset + halfY;
    return raw - areaY * Math.floor(raw / areaY) - halfY;
}

const SNOW_VERT = /* glsl */ `
attribute float aSize, aPhase, aSpeed, aSway;
uniform float uTime, uFallOffset, uAreaY, uPixelRatio;
varying float vAlpha;
void main() {
    vec3 p = position;
    float halfY = uAreaY * 0.5;
    p.y = mod(p.y - aSpeed * uFallOffset + halfY, uAreaY) - halfY;
    p.x += sin(uTime * 0.9 + aPhase * 3.1) * aSway * 1.4;
    p.z += cos(uTime * 0.7 + aPhase * 2.3) * aSway * 0.55;
    vec4 mv = modelViewMatrix * vec4(p, 1.0);
    gl_PointSize = clamp(aSize * uPixelRatio * (185.0 / max(1.0, -mv.z)), 1.2, 22.0);
    vAlpha = 0.45 + 0.45 * sin(uTime * 1.8 + aPhase);
    gl_Position = projectionMatrix * mv;
}`;

const SNOW_FRAG = /* glsl */ `
uniform vec3 uColor; uniform float uOpacity; varying float vAlpha;
void main() {
    float d = length(gl_PointCoord - 0.5);
    if (d > 0.5) discard;
    gl_FragColor = vec4(uColor, (exp(-d * d * 18.0) * 0.65 + smoothstep(0.5, 0.08, d) * 0.35) * vAlpha * uOpacity);
}`;

const STAR_VERT = /* glsl */ `
attribute float aSize, aPhase; uniform float uTime, uPixelRatio; varying float vTwinkle;
void main() {
    vec4 mv = modelViewMatrix * vec4(position, 1.0);
    gl_PointSize = clamp(aSize * uPixelRatio * (260.0 / max(1.0, -mv.z)), 1.0, 9.0);
    vTwinkle = 0.35 + 0.65 * (0.5 + 0.5 * sin(uTime * 1.4 + aPhase));
    gl_Position = projectionMatrix * mv;
}`;

const STAR_FRAG = /* glsl */ `
uniform vec3 uColor; varying float vTwinkle;
void main() {
    vec2 uv = gl_PointCoord - 0.5;
    float d = length(uv);
    if (d > 0.5) discard;
    float a = clamp(exp(-d * d * 24.0)
        + exp(-abs(uv.y) * 28.0) * exp(-abs(uv.x) * 7.0) * 0.55
        + exp(-abs(uv.x) * 28.0) * exp(-abs(uv.y) * 7.0) * 0.55, 0.0, 1.0) * vTwinkle;
    gl_FragColor = vec4(uColor, a * 0.85);
}`;

export function createSnowAndStars() {
    const pr = Math.min(window.devicePixelRatio, CONFIG.render.pixelRatio || 2);

    // 深空星海
    const starCount = CONFIG.particles.starCount || 900;
    const sPos = new Float32Array(starCount * 3), sSize = new Float32Array(starCount), sPhase = new Float32Array(starCount);
    for (let i = 0; i < starCount; i++) {
        const r = 55 + Math.random() * 85, th = Math.random() * Math.PI * 2, ph = Math.acos(2 * Math.random() - 1);
        sPos[i * 3] = r * Math.sin(ph) * Math.cos(th);
        sPos[i * 3 + 1] = r * Math.cos(ph) * 0.72 + 4;
        sPos[i * 3 + 2] = -Math.abs(r * Math.sin(ph) * Math.sin(th)) - 12;
        sSize[i] = 0.5 + Math.random() * 1.6;
        sPhase[i] = Math.random() * Math.PI * 2;
    }
    const starGeo = new THREE.BufferGeometry();
    starGeo.setAttribute('position', new THREE.BufferAttribute(sPos, 3));
    starGeo.setAttribute('aSize', new THREE.BufferAttribute(sSize, 1));
    starGeo.setAttribute('aPhase', new THREE.BufferAttribute(sPhase, 1));
    starMaterial = new THREE.ShaderMaterial({
        vertexShader: STAR_VERT, fragmentShader: STAR_FRAG,
        uniforms: { uTime: { value: 0 }, uPixelRatio: { value: pr }, uColor: { value: new THREE.Color(0xfff5dc) } },
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const stars = new THREE.Points(starGeo, starMaterial);
    stars.frustumCulled = false;
    scene.add(stars);

    // GPU 飘雪粒子（静态缓冲一次上传）
    const count = CONFIG.particles.snowCount || 1400;
    const pos = new Float32Array(count * 3), sizes = new Float32Array(count), phases = new Float32Array(count);
    const speeds = new Float32Array(count), sway = new Float32Array(count);
    for (let i = 0; i < count; i++) {
        pos[i * 3] = THREE.MathUtils.randFloatSpread(SNOW_AREA.x);
        pos[i * 3 + 1] = THREE.MathUtils.randFloatSpread(SNOW_AREA.y);
        pos[i * 3 + 2] = THREE.MathUtils.randFloatSpread(SNOW_AREA.z);
        sizes[i] = 0.45 + Math.random() * 1.55;
        phases[i] = Math.random() * Math.PI * 2;
        speeds[i] = 2.2 + Math.random() * 4.8;
        sway[i] = 0.35 + Math.random() * 1.1;
    }
    const snowGeo = new THREE.BufferGeometry();
    snowGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    snowGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    snowGeo.setAttribute('aPhase', new THREE.BufferAttribute(phases, 1));
    snowGeo.setAttribute('aSpeed', new THREE.BufferAttribute(speeds, 1));
    snowGeo.setAttribute('aSway', new THREE.BufferAttribute(sway, 1));
    snowMaterial = new THREE.ShaderMaterial({
        vertexShader: SNOW_VERT, fragmentShader: SNOW_FRAG,
        uniforms: {
            uTime: { value: 0 }, uFallOffset: { value: 0 }, uAreaY: { value: SNOW_AREA.y },
            uPixelRatio: { value: pr }, uColor: { value: new THREE.Color(0xfff8e6) }, uOpacity: { value: 1 },
        },
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const snow = new THREE.Points(snowGeo, snowMaterial);
    snow.frustumCulled = false;
    scene.add(snow);
    applySnowEffects();
}

export function triggerSnowBurst() { snowBurstBoost = 2.6; }

export function applySnowEffects() {
    const fx = getEffectiveEffects();
    if (snowMaterial) { snowMaterial.uniforms.uColor.value.set(fx.snowTint); snowMaterial.uniforms.uOpacity.value = fx.snowOpacity; }
    starMaterial?.uniforms.uColor.value.set(fx.snowTint);
}

/** O(1) 每帧更新：仅推进 1 个标量下落积分，零循环、零 CPU→GPU 缓冲区上传 */
export function updateSnowAndStars(dt, elapsed) {
    if (starMaterial) starMaterial.uniforms.uTime.value = elapsed;
    if (!snowMaterial) return;
    const fx = getEffectiveEffects();
    if (snowBurstBoost > 0) snowBurstBoost = Math.max(0, snowBurstBoost - dt * 1.6);
    snowFallOffset += (1 + snowBurstBoost) * fx.snowSpeedScale * dt;
    snowMaterial.uniforms.uTime.value = elapsed;
    snowMaterial.uniforms.uFallOffset.value = snowFallOffset;
    snowMaterial.uniforms.uOpacity.value = fx.snowOpacity;
}
