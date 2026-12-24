/**
 * 翡翠绿色 3D 圣诞树核心引擎（全 GPU 粒子/丝带/装饰球形变，每帧 CPU O(1) 零矩阵上传）
 */
import * as THREE from '../../vendor/three/core/three.module.js';
import { CONFIG, STATE, getEffectiveEffects } from '../config.js?v=13';
import { mainGroup, camera, scene } from './scene.js?v=13';

const GOLDEN_ANGLE = Math.PI * (3 - Math.sqrt(5));
const TRAIL_COUNT = 120;
const giftEntries = [];
const flareCache = {};
const ornU = { uExpansion: { value: 0 }, uDecorVis: { value: 1 }, uSpinTime: { value: 0 } };
let pineMat, rib1Mat, rib2Mat, rib2Mesh, dustMat, topperGroup, topperStar, topperFlare;
let ornamentGroup, giftGroup, introFlare, introOrb, introFlake, trailPts;
let ornSpinTime = 0, lastGiftExp = -1, lastGiftVis = -1;

/** 圆锥体表面积均匀逆变换采样（供属性测试与形式化证明复用） */
export function sampleOrnamentHeight(slot, totalSlots, jitter = 0.5, hMin = 0.05, hMax = 0.89) {
    const aBot = (1 - hMin) * (1 - hMin), aTop = (1 - hMax) * (1 - hMax);
    const u = Math.min(1, Math.max(0, (slot + 0.15 + jitter * 0.7) / totalSlots));
    return 1 - Math.sqrt(aBot - u * (aBot - aTop));
}

const PINE_VERT = /* glsl */ `
attribute vec3 aGalaxyPos; attribute float aHeightNorm, aColorMix, aSize, aPhase, aRole;
uniform float uTime, uPixelRatio, uParticleSizeScale, uExpansion, uBuildProgress, uTreeOpacity;
varying float vColorMix, vTwinkle, vAlpha, vSparkle, vEdgeGlow;
mat2 rot2(float a) { float c = cos(a), s = sin(a); return mat2(c, -s, s, c); }
void main() {
    vec3 pos = mix(position, aGalaxyPos, smoothstep(0.0, 1.0, uExpansion));
    if (uExpansion > 0.01 && aRole > 0.5) { pos.xz = rot2(uTime * 0.22 * uExpansion) * pos.xz; pos.y += sin(uTime * 1.4 + aPhase) * 0.55 * uExpansion; }
    pos.x += sin(uTime * 1.7 + aPhase) * 0.075 * (0.4 + aColorMix);
    pos.z += cos(uTime * 1.5 + aPhase) * 0.075 * (0.4 + aColorMix);
    float fd = aHeightNorm - uBuildProgress;
    float weave = exp(-fd * fd * 95.0) * step(0.01, uBuildProgress) * step(uBuildProgress, 0.99);
    if (weave > 0.02) pos.xz = rot2(weave * 0.9) * pos.xz;
    vec4 mv = modelViewMatrix * vec4(pos, 1.0);
    float tw = 0.55 + 0.45 * sin(uTime * (2.2 + aRole * 1.6) + aPhase * 6.283);
    gl_PointSize = clamp(aSize * (1.0 + weave * 1.05) * uParticleSizeScale * uPixelRatio * (112.0 / max(1.0, -mv.z)), 0.9, 14.0);
    vColorMix = aColorMix; vTwinkle = tw; vEdgeGlow = weave; vSparkle = step(0.89, fract(aPhase * 13.7));
    vAlpha = smoothstep(aHeightNorm - 0.08, aHeightNorm + 0.03, uBuildProgress * 1.12) * uTreeOpacity * (0.45 + 0.35 * tw);
    gl_Position = projectionMatrix * mv;
}`;

const PINE_FRAG = /* glsl */ `
uniform vec3 uColorCore, uColorMid, uColorTip, uColorSparkle;
varying float vColorMix, vTwinkle, vAlpha, vSparkle, vEdgeGlow;
void main() {
    if (vAlpha < 0.01) discard;
    vec2 uv = gl_PointCoord - 0.5; float d = length(uv); if (d > 0.5) discard;
    float core = exp(-d * d * 24.0), halo = smoothstep(0.5, 0.04, d) * 0.55, star = 0.0;
    if (vSparkle > 0.5 || vEdgeGlow > 0.2) star = (exp(-abs(uv.y) * 26.0) * exp(-abs(uv.x) * 7.5) + exp(-abs(uv.x) * 26.0) * exp(-abs(uv.y) * 7.5)) * 0.55 * (0.5 + 0.5 * vTwinkle);
    vec3 col = mix(mix(uColorCore, uColorMid, smoothstep(0.0, 0.58, vColorMix)), uColorTip, smoothstep(0.55, 1.0, vColorMix));
    col = mix(col, uColorSparkle, clamp(vSparkle * 0.72 * vTwinkle + core * 0.16 + vEdgeGlow * 0.85, 0.0, 1.0));
    gl_FragColor = vec4(col * (0.72 + 0.42 * vTwinkle + vEdgeGlow * 0.85), clamp(core * 0.88 + halo * 0.28 + star, 0.0, 1.15) * vAlpha * (mix(0.24, 0.58, vSparkle) + vEdgeGlow * 0.45));
}`;

const RIBBON_VERT = /* glsl */ `
attribute vec3 aGalaxyPos; attribute float aProgress; uniform float uExpansion, uTime; varying vec2 vUv; varying float vProgress;
void main() {
    vUv = uv; vProgress = aProgress; float e = smoothstep(0.0, 1.0, uExpansion);
    vec3 pos = mix(position, aGalaxyPos, e); pos.y += sin(aProgress * 18.0 - uTime * 2.1) * (0.08 + 0.28 * e);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
}`;

const RIBBON_FRAG = /* glsl */ `
uniform vec3 uColor; uniform float uTime, uRibbonProgress, uOpacity; varying vec2 vUv; varying float vProgress;
void main() {
    if (vProgress > uRibbonProgress) discard;
    float edge = 1.0 - abs(vUv.y - 0.5) * 2.0, sheen = pow(max(0.0, edge), 2.5);
    float flow = 0.65 + 0.35 * sin(vProgress * 32.0 - uTime * 3.8);
    float tip = exp(-pow((uRibbonProgress - vProgress) * 26.0, 2.0)) * step(uRibbonProgress, 0.995);
    vec3 col = uColor * (0.72 + 0.38 * flow + 0.32 * sheen) + vec3(sheen * 0.22 + tip * 0.75);
    float fade = smoothstep(0.0, 0.03, vProgress) * smoothstep(uRibbonProgress, max(0.0, uRibbonProgress - 0.035), vProgress);
    gl_FragColor = vec4(col, smoothstep(0.0, 0.42, edge) * (0.64 + 0.22 * flow) * uOpacity * clamp(fade + tip, 0.0, 1.0));
}`;

const ORN_HEAD = /* glsl */ `
attribute vec3 aTreePos, aGalaxyPos, aRot0, aRotSpeed; attribute float aBaseScale;
uniform float uExpansion, uDecorVis, uSpinTime;
mat3 ornRot(vec3 e) {
    vec3 c = cos(e), s = sin(e);
    return mat3(c.y*c.z, c.z*s.x*s.y - c.x*s.z, c.x*c.z*s.y + s.x*s.z, c.y*s.z, c.x*c.z + s.x*s.y*s.z, c.x*s.y*s.z - c.z*s.x, -s.y, c.y*s.x, c.x*c.y);
}`;

function gpuOrnMat(mat) {
    mat.onBeforeCompile = (sh) => {
        Object.assign(sh.uniforms, ornU);
        sh.vertexShader = ORN_HEAD + '\n' + sh.vertexShader
            .replace('#include <beginnormal_vertex>', 'mat3 ornMat = ornRot(aRot0 + aRotSpeed * uSpinTime); vec3 objectNormal = ornMat * vec3(normal);')
            .replace('#include <begin_vertex>', 'vec3 transformed = (ornMat * vec3(position)) * max(0.0001, aBaseScale * uDecorVis * (1.0 + uExpansion * 0.32)) + mix(aTreePos, aGalaxyPos, uExpansion);');
    };
    return mat;
}

const prVal = () => Math.min(window.devicePixelRatio, CONFIG.render.pixelRatio || 2);

export function createTreeSystem() {
    createPine();
    createRibbons();
    createOrnamentsAndGifts();
    createTopperAndIntro();
    applyTreeEffects();
}

function createPine() {
    const N = CONFIG.particles.treeParticles || 24000, { height: H, radius: R, tiers } = CONFIG.tree;
    const pos = new Float32Array(N * 3), gPos = new Float32Array(N * 3);
    const hArr = new Float32Array(N), cMix = new Float32Array(N), sizes = new Float32Array(N), phases = new Float32Array(N), roles = new Float32Array(N);

    for (let i = 0; i < N; i++) {
        const i3 = i * 3, hNorm = Math.pow(Math.random(), 0.82), tp = hNorm * tiers;
        const maxR = Math.max(0.28, R * Math.pow(1 - hNorm, 0.94) * (1 - 0.24 * Math.pow(tp - Math.floor(tp), 0.85)));
        const isCore = Math.random() < 0.32, boughs = Math.max(5, Math.round(9 - hNorm * 4));
        const rf = isCore ? Math.pow(Math.random(), 0.7) * 0.58 : 0.36 + 0.64 * Math.pow(Math.random(), 0.62);
        const angle = isCore ? Math.random() * Math.PI * 2
            : (Math.floor(Math.random() * boughs) / boughs) * Math.PI * 2 + Math.floor(tp) * 0.618 * Math.PI + (Math.random() - 0.5) * (0.48 + 0.35 * (1 - rf));
        const droop = isCore ? (Math.random() - 0.5) * 0.5 : -Math.pow(rf, 1.55) * 1.15 * (1 - hNorm * 0.55) + (Math.random() - 0.5) * 0.38;
        const r = maxR * rf, tx = Math.cos(angle) * r, ty = hNorm * H - H * 0.5 + droop, tz = Math.sin(angle) * r;
        pos[i3] = tx; pos[i3 + 1] = ty; pos[i3 + 2] = tz;

        if (isCore || Math.random() < 0.44) {
            roles[i] = 0; gPos[i3] = tx * 0.95; gPos[i3 + 1] = ty * 0.96; gPos[i3 + 2] = tz * 0.95;
        } else {
            roles[i] = 1;
            const gr = 10.5 + Math.pow(Math.random(), 0.85) * 16.5, ga = (i % 3) * (Math.PI * 2 / 3) + gr * 0.24 + (Math.random() - 0.5) * 1.1;
            gPos[i3] = Math.cos(ga) * gr; gPos[i3 + 1] = (Math.random() - 0.5) * 14 * (1 - gr / 36); gPos[i3 + 2] = Math.sin(ga) * gr;
        }
        hArr[i] = hNorm; cMix[i] = THREE.MathUtils.clamp(rf * 0.85 + hNorm * 0.22, 0, 1);
        sizes[i] = isCore ? 0.55 + Math.random() * 0.85 : 0.65 + Math.random() * 1.45; phases[i] = Math.random();
    }

    const geo = new THREE.BufferGeometry();
    for (const [k, a, s] of [['position', pos, 3], ['aGalaxyPos', gPos, 3], ['aHeightNorm', hArr, 1], ['aColorMix', cMix, 1], ['aSize', sizes, 1], ['aPhase', phases, 1], ['aRole', roles, 1]]) {
        geo.setAttribute(k, new THREE.BufferAttribute(a, s));
    }
    pineMat = new THREE.ShaderMaterial({
        vertexShader: PINE_VERT, fragmentShader: PINE_FRAG, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
        uniforms: {
            uTime: { value: 0 }, uPixelRatio: { value: prVal() }, uParticleSizeScale: { value: 1 },
            uExpansion: { value: 0 }, uBuildProgress: { value: 1 }, uTreeOpacity: { value: 1 },
            uColorCore: { value: new THREE.Color(0x0b402c) }, uColorMid: { value: new THREE.Color(0x1d8858) },
            uColorTip: { value: new THREE.Color(0x8de8b8) }, uColorSparkle: { value: new THREE.Color(0xffe49e) },
        },
    });
    const pts = new THREE.Points(geo, pineMat); pts.frustumCulled = false; mainGroup.add(pts);
}

function buildRibbon(cfg) {
    const segs = 320, { height: H, radius: R } = CONFIG.tree;
    const pos = new Float32Array((segs + 1) * 6), gPos = new Float32Array((segs + 1) * 6), uvs = new Float32Array((segs + 1) * 4), prog = new Float32Array((segs + 1) * 2), idx = [];
    const qTilt = new THREE.Quaternion().setFromEuler(new THREE.Euler(cfg.tiltX, 0, cfg.tiltZ)), vOrb = new THREE.Vector3(), vNorm = new THREE.Vector3();
    for (let i = 0; i <= segs; i++) {
        const t = i / segs, y = t * H * 0.94 - H * 0.48, rad = Math.max(0.42, (R + 0.65) * Math.pow(1 - t, 0.92));
        const a = t * cfg.turns * Math.PI * 2 + cfg.phase, cx = Math.cos(a) * rad, cz = Math.sin(a) * rad;
        const w = cfg.width * (1 - t * 0.45), hh = w * 0.55, nx = Math.cos(a) * w * 0.22, nz = Math.sin(a) * w * 0.22;
        const oa = t * Math.PI * 4 + cfg.phase, oR = cfg.orbitR + Math.sin(t * Math.PI * 2) * 1.8;
        vOrb.set(Math.cos(oa) * oR, (t - 0.5) * 4.5, Math.sin(oa) * oR).applyQuaternion(qTilt);
        vNorm.set(0, w * 0.52, 0).applyQuaternion(qTilt);
        const v0 = i * 2, v1 = v0 + 1;
        pos.set([cx - nx, y - hh, cz - nz, cx + nx, y + hh, cz + nz], v0 * 3);
        gPos.set([vOrb.x - vNorm.x, vOrb.y - vNorm.y, vOrb.z - vNorm.z, vOrb.x + vNorm.x, vOrb.y + vNorm.y, vOrb.z + vNorm.z], v0 * 3);
        uvs.set([t, 0, t, 1], v0 * 2); prog[v0] = prog[v1] = t;
        if (i < segs) idx.push(v0, v1, v0 + 2, v1, v1 + 2, v0 + 2);
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); geo.setAttribute('aGalaxyPos', new THREE.BufferAttribute(gPos, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(uvs, 2)); geo.setAttribute('aProgress', new THREE.BufferAttribute(prog, 1)); geo.setIndex(idx);
    const mat = new THREE.ShaderMaterial({
        vertexShader: RIBBON_VERT, fragmentShader: RIBBON_FRAG, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
        uniforms: { uColor: { value: new THREE.Color(cfg.color) }, uTime: { value: 0 }, uExpansion: { value: 0 }, uRibbonProgress: { value: 1 }, uOpacity: { value: cfg.opacity } },
    });
    const mesh = new THREE.Mesh(geo, mat); mesh.frustumCulled = false; mainGroup.add(mesh);
    return { mat, mesh };
}

function createRibbons() {
    rib1Mat = buildRibbon({ phase: 0, width: 0.5, turns: CONFIG.tree.ribbonTurns, orbitR: 15.2, tiltX: 0.34, tiltZ: 0.22, color: 0xf4c96b, opacity: 0.92 }).mat;
    ({ mat: rib2Mat, mesh: rib2Mesh } = buildRibbon({ phase: Math.PI, width: 0.34, turns: CONFIG.tree.ribbonTurns - 0.5, orbitR: 17.8, tiltX: -0.38, tiltZ: -0.25, color: 0xc93535, opacity: 0.85 }));

    const N = 900, { height: H, radius: R, ribbonTurns } = CONFIG.tree;
    const pos = new Float32Array(N * 3), gPos = new Float32Array(N * 3), prog = new Float32Array(N), sizes = new Float32Array(N);
    const qTilt = new THREE.Quaternion().setFromEuler(new THREE.Euler(0.34, 0, 0.22)), vOrb = new THREE.Vector3();
    for (let i = 0; i < N; i++) {
        const t = i / N, rad = Math.max(0.45, (R + 0.72) * Math.pow(1 - t, 0.92)) + (Math.random() - 0.5) * 0.5;
        const a = t * ribbonTurns * Math.PI * 2 + (Math.random() - 0.5) * 0.14;
        pos.set([Math.cos(a) * rad, t * H * 0.94 - H * 0.48 + (Math.random() - 0.5) * 0.65, Math.sin(a) * rad], i * 3);
        const oa = t * Math.PI * 4, oR = 15.2 + (Math.random() - 0.5) * 2.8;
        vOrb.set(Math.cos(oa) * oR, (t - 0.5) * 5, Math.sin(oa) * oR).applyQuaternion(qTilt);
        gPos.set([vOrb.x, vOrb.y, vOrb.z], i * 3); prog[i] = t; sizes[i] = 0.7 + Math.random() * 1.4;
    }
    const dGeo = new THREE.BufferGeometry();
    dGeo.setAttribute('position', new THREE.BufferAttribute(pos, 3)); dGeo.setAttribute('aGalaxyPos', new THREE.BufferAttribute(gPos, 3));
    dGeo.setAttribute('aProgress', new THREE.BufferAttribute(prog, 1)); dGeo.setAttribute('aSize', new THREE.BufferAttribute(sizes, 1));
    dustMat = new THREE.ShaderMaterial({
        vertexShader: `attribute vec3 aGalaxyPos; attribute float aProgress, aSize; uniform float uExpansion, uTime, uPixelRatio, uRibbonProgress; varying float vAlpha;
            void main(){ vec3 p = mix(position, aGalaxyPos, smoothstep(0.0, 1.0, uExpansion)); p.y += sin(uTime * 2.4 + aProgress * 24.0) * 0.12;
            vec4 mv = modelViewMatrix * vec4(p, 1.0); gl_PointSize = clamp(aSize * uPixelRatio * (180.0 / max(1.0, -mv.z)), 1.0, 16.0);
            vAlpha = step(aProgress, uRibbonProgress) * (0.45 + 0.55 * sin(uTime * 3.5 + aProgress * 40.0)); gl_Position = projectionMatrix * mv; }`,
        fragmentShader: `uniform vec3 uColor; varying float vAlpha; void main(){ if(vAlpha < 0.02) discard; float d = length(gl_PointCoord - 0.5); if(d > 0.5) discard; gl_FragColor = vec4(uColor * 1.35, exp(-d * d * 20.0) * vAlpha); }`,
        uniforms: { uColor: { value: new THREE.Color(0xffe8a8) }, uExpansion: { value: 0 }, uTime: { value: 0 }, uPixelRatio: { value: prVal() }, uRibbonProgress: { value: 1 } },
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const dust = new THREE.Points(dGeo, dustMat); dust.frustumCulled = false; mainGroup.add(dust);
}

function createOrnamentsAndGifts() {
    ornamentGroup = new THREE.Group(); mainGroup.add(ornamentGroup);
    const total = CONFIG.particles.ornamentCount || 240, { height: H, radius: R } = CONFIG.tree;
    const bs = new THREE.Shape(); bs.moveTo(0, 0);
    bs.bezierCurveTo(0.25, 0.35, 0.72, 0.32, 0.65, 0); bs.bezierCurveTo(0.72, -0.32, 0.25, -0.35, 0, 0);
    bs.bezierCurveTo(-0.25, 0.35, -0.72, 0.32, -0.65, 0); bs.bezierCurveTo(-0.72, -0.32, -0.25, -0.35, 0, 0);
    const bowGeo = new THREE.ExtrudeGeometry(bs, { depth: 0.12, bevelEnabled: true, bevelThickness: 0.04, bevelSize: 0.04, bevelSegments: 2 });
    bowGeo.center();

    const specs = [
        [Math.round(total * 0.42), new THREE.SphereGeometry(0.36, 20, 20), gpuOrnMat(new THREE.MeshStandardMaterial({ color: 0xf7d278, metalness: 0.92, roughness: 0.14, emissive: 0x5c3e08, emissiveIntensity: 0.35 }))],
        [Math.round(total * 0.25), new THREE.SphereGeometry(0.34, 20, 20), gpuOrnMat(new THREE.MeshPhysicalMaterial({ color: 0xc22026, metalness: 0.25, roughness: 0.16, clearcoat: 1, emissive: 0x3b0508, emissiveIntensity: 0.32 }))],
        [Math.round(total * 0.21), new THREE.SphereGeometry(0.30, 18, 18), gpuOrnMat(new THREE.MeshStandardMaterial({ color: 0xfff8eb, metalness: 0.35, roughness: 0.2, emissive: 0x4f4638, emissiveIntensity: 0.28 }))],
        [Math.max(16, Math.round(total * 0.12)), bowGeo.clone(), gpuOrnMat(new THREE.MeshStandardMaterial({ color: 0xfff0d4, metalness: 0.2, roughness: 0.35, emissive: 0x4a3b22, emissiveIntensity: 0.25 }))],
    ];
    const totalSlots = specs.reduce((s, x) => s + x[0], 0), order = [];
    specs.forEach(([c], idx) => { for (let k = 0; k < c; k++) order.push(idx); });
    for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(Math.random() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    const bufs = specs.map(([c]) => ({ t: new Float32Array(c * 3), g: new Float32Array(c * 3), r0: new Float32Array(c * 3), rs: new Float32Array(c * 3), sc: new Float32Array(c), k: 0 }));

    for (let slot = 0; slot < totalSlots; slot++) {
        const b = bufs[order[slot]], i = b.k++, i3 = i * 3;
        const hNorm = sampleOrnamentHeight(slot, totalSlots, Math.random());
        const rad = Math.max(0.55, R * Math.pow(1 - hNorm, 0.94)) * (0.82 + Math.random() * 0.19);
        const a = slot * GOLDEN_ANGLE + (Math.random() - 0.5) * 0.38, gR = 12.5 + Math.random() * 14, gA = a + (Math.random() - 0.5) * 1.4;
        b.t.set([Math.cos(a) * rad, hNorm * H - H * 0.5, Math.sin(a) * rad], i3);
        b.g.set([Math.cos(gA) * gR, (Math.random() - 0.5) * 15, Math.sin(gA) * gR], i3);
        b.r0.set([Math.random() * 3, Math.random() * 6, Math.random() * 3], i3);
        b.rs.set([(Math.random() - 0.5) * 1.1, (Math.random() - 0.5) * 1.1, (Math.random() - 0.5) * 1.1], i3);
        b.sc[i] = (0.64 + Math.random() * 0.44) * (1.06 - 0.32 * hNorm);
    }

    const idMat = new THREE.Matrix4();
    specs.forEach(([c, geo, mat], idx) => {
        const b = bufs[idx];
        for (const [k, a, s] of [['aTreePos', b.t, 3], ['aGalaxyPos', b.g, 3], ['aRot0', b.r0, 3], ['aRotSpeed', b.rs, 3], ['aBaseScale', b.sc, 1]]) {
            geo.setAttribute(k, new THREE.InstancedBufferAttribute(a, s));
        }
        const inst = new THREE.InstancedMesh(geo, mat, c);
        for (let i = 0; i < c; i++) inst.setMatrixAt(i, idMat);
        inst.instanceMatrix.needsUpdate = true; inst.frustumCulled = false; ornamentGroup.add(inst);
    });

    giftGroup = new THREE.Group(); mainGroup.add(giftGroup);
    const mats = [[0xb8242a, 0xf4cf76], [0xf4e8d1, 0xc22b2b], [0x165947, 0xf2c86b], [0xd9a84e, 0xfff3d6], [0x1e6b4f, 0xffe49e]].map(([bc, rc]) => [
        new THREE.MeshStandardMaterial({ color: bc, roughness: 0.35, metalness: 0.22, emissive: bc, emissiveIntensity: 0.14 }),
        new THREE.MeshStandardMaterial({ color: rc, roughness: 0.22, metalness: 0.72, emissive: rc, emissiveIntensity: 0.22 }),
    ]);
    for (let i = 0; i < 10; i++) {
        const [bm, rm] = mats[i % 5], w = 1.2 + Math.random() * 0.9, h = 1 + Math.random() * 0.95, d = 1.1 + Math.random() * 0.85;
        const box = new THREE.Group(), bow = new THREE.Mesh(bowGeo, rm);
        bow.position.y = h * 0.5 + 0.16; bow.scale.setScalar(Math.min(w, d) * 0.42); bow.rotation.x = Math.PI * 0.22;
        box.add(new THREE.Mesh(new THREE.BoxGeometry(w, h, d), bm), new THREE.Mesh(new THREE.BoxGeometry(w + 0.06, h + 0.05, d * 0.16), rm), new THREE.Mesh(new THREE.BoxGeometry(w * 0.16, h + 0.05, d + 0.06), rm), bow);
        const a = (i / 10) * Math.PI * 2 + 0.25, dist = 3.8 + (i % 2) * 2.1 + Math.random() * 0.8, gD = 14.5 + Math.random() * 9.5;
        const treePos = new THREE.Vector3(Math.cos(a) * dist, -H * 0.5 - 0.85 + h * 0.5, Math.sin(a) * dist);
        const galaxyPos = new THREE.Vector3(Math.cos(a + 0.5) * gD, -6.5 + Math.random() * 11, Math.sin(a + 0.5) * gD);
        box.position.copy(treePos); box.rotation.y = a + Math.random() * 0.6; giftGroup.add(box);
        giftEntries.push({ mesh: box, treePos, galaxyPos, baseRotY: box.rotation.y, spinSpeed: (Math.random() - 0.5) * 0.9 });
    }
}

function getFlareTex(anamorphic = false) {
    const key = anamorphic ? 'a' : 'c'; if (flareCache[key]) return flareCache[key];
    const c = document.createElement('canvas'); c.width = c.height = 256; const ctx = c.getContext('2d');
    const g = ctx.createRadialGradient(128, 128, 0, 128, 128, 120);
    g.addColorStop(0, '#fff'); g.addColorStop(0.18, 'rgba(255,248,225,.85)'); g.addColorStop(0.45, 'rgba(255,220,160,.22)'); g.addColorStop(1, 'rgba(255,220,160,0)');
    ctx.fillStyle = g; ctx.fillRect(0, 0, 256, 256);
    const ray = (rx, ry, a) => {
        ctx.setTransform(1, 0, 0, ry / rx, 128, 128);
        const rg = ctx.createRadialGradient(0, 0, 0, 0, 0, rx);
        rg.addColorStop(0, `rgba(255,255,255,${a})`); rg.addColorStop(1, 'rgba(255,255,255,0)');
        ctx.fillStyle = rg; ctx.beginPath(); ctx.arc(0, 0, rx, 0, Math.PI * 2); ctx.fill();
    };
    if (anamorphic) { ray(128, 7, 0.92); ray(58, 22, 0.45); } else { ray(124, 9, 0.85); ray(9, 124, 0.85); }
    const tex = new THREE.CanvasTexture(c); tex.colorSpace = THREE.SRGBColorSpace;
    return (flareCache[key] = tex);
}

function createTopperAndIntro() {
    topperGroup = new THREE.Group(); topperGroup.position.set(0, CONFIG.tree.height * 0.5 + 1.35, 0); mainGroup.add(topperGroup);
    const s = new THREE.Shape();
    for (let i = 0; i < 10; i++) { const a = (i * Math.PI) / 5 + Math.PI / 2, r = i % 2 ? 0.72 : 1.65; i ? s.lineTo(Math.cos(a) * r, Math.sin(a) * r) : s.moveTo(Math.cos(a) * r, Math.sin(a) * r); }
    const geo = new THREE.ExtrudeGeometry(s.closePath(), { depth: 0.36, bevelEnabled: true, bevelThickness: 0.14, bevelSize: 0.12, bevelSegments: 2 }); geo.center();
    topperStar = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0xffe9a3, emissive: 0xffb833, emissiveIntensity: 1.5, metalness: 0.9, roughness: 0.08 }));
    topperFlare = new THREE.Sprite(new THREE.SpriteMaterial({ map: getFlareTex(false), color: 0xffe6a3, transparent: true, opacity: 0.46, blending: THREE.AdditiveBlending, depthWrite: false }));
    topperFlare.scale.set(4.5, 4.5, 1); topperGroup.add(topperStar, topperFlare);

    introFlare = new THREE.Sprite(new THREE.SpriteMaterial({ map: getFlareTex(true), color: 0xf4c96b, transparent: true, opacity: 0, blending: THREE.AdditiveBlending, depthWrite: false }));
    introFlare.scale.set(22, 6.5, 1); scene.add(introFlare);

    introOrb = new THREE.Group(); introOrb.visible = false; scene.add(introOrb);
    const core = new THREE.Sprite(new THREE.SpriteMaterial({ map: getFlareTex(false), color: 0xfff8e6, transparent: true, opacity: 1, blending: THREE.AdditiveBlending, depthWrite: false }));
    core.scale.set(4.6, 4.6, 1); introOrb.add(core);

    introFlake = new THREE.Group();
    const fm = new THREE.MeshStandardMaterial({ color: 0xffffff, emissive: 0xffe49e, emissiveIntensity: 0.95, metalness: 0.45, roughness: 0.14 });
    introFlake.add(new THREE.Mesh(new THREE.OctahedronGeometry(0.42, 0), fm));
    const armGeo = new THREE.CylinderGeometry(0.055, 0.085, 2.05, 6), barbGeo = new THREE.CylinderGeometry(0.035, 0.048, 0.68, 5);
    for (let i = 0; i < 6; i++) {
        const w = new THREE.Group(); w.rotation.z = (i * Math.PI) / 3;
        const arm = new THREE.Mesh(armGeo, fm); arm.position.y = 1.02; w.add(arm);
        for (const [bx, by, bz, sc] of [[0.28, 1.32, -0.78, 1], [-0.28, 1.32, 0.78, 1], [0.2, 0.85, -0.78, 0.68], [-0.2, 0.85, 0.78, 0.68]]) {
            const b = new THREE.Mesh(barbGeo, fm); b.position.set(bx, by, 0); b.rotation.z = bz; b.scale.setScalar(sc); w.add(b);
        }
        introFlake.add(w);
    }
    introFlake.scale.setScalar(0.88); introOrb.add(introFlake);

    const tPos = new Float32Array(TRAIL_COUNT * 3), tSz = new Float32Array(TRAIL_COUNT), tAl = new Float32Array(TRAIL_COUNT);
    for (let i = 0; i < TRAIL_COUNT; i++) { tPos[i * 3 + 1] = -999; tSz[i] = (1 - i / TRAIL_COUNT) * 2.1; tAl[i] = Math.pow(1 - i / TRAIL_COUNT, 1.5); }
    const tGeo = new THREE.BufferGeometry();
    tGeo.setAttribute('position', new THREE.BufferAttribute(tPos, 3)); tGeo.setAttribute('aSize', new THREE.BufferAttribute(tSz, 1)); tGeo.setAttribute('aAlpha', new THREE.BufferAttribute(tAl, 1));
    trailPts = new THREE.Points(tGeo, new THREE.ShaderMaterial({
        vertexShader: `attribute float aSize, aAlpha; uniform float uPixelRatio; varying float vAlpha; void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); gl_PointSize = clamp(aSize * uPixelRatio * (210.0 / max(1.0, -mv.z)), 1.0, 24.0); vAlpha = aAlpha; gl_Position = projectionMatrix * mv; }`,
        fragmentShader: `uniform vec3 uColor; varying float vAlpha; void main(){ float d = length(gl_PointCoord - 0.5); if(d > 0.5) discard; gl_FragColor = vec4(uColor * 1.4, exp(-d * d * 18.0) * vAlpha); }`,
        uniforms: { uColor: { value: new THREE.Color(0xf4c96b) }, uPixelRatio: { value: prVal() } },
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    trailPts.frustumCulled = false; trailPts.visible = false; scene.add(trailPts);
}

export function resetIntroTrail() {
    if (!trailPts) return;
    const arr = trailPts.geometry.attributes.position.array;
    for (let i = 0; i < TRAIL_COUNT; i++) { arr[i * 3] = 0; arr[i * 3 + 1] = -999; arr[i * 3 + 2] = 0; }
    trailPts.geometry.attributes.position.needsUpdate = true;
}

export function applyTreeEffects() {
    const fx = getEffectiveEffects();
    if (pineMat) {
        pineMat.uniforms.uColorCore.value.set(fx.treeCore); pineMat.uniforms.uColorMid.value.set(fx.treeMid);
        pineMat.uniforms.uColorTip.value.set(fx.treeTip); pineMat.uniforms.uColorSparkle.value.set(fx.treeSparkle);
        pineMat.uniforms.uParticleSizeScale.value = fx.particleSizeScale;
    }
    rib1Mat?.uniforms.uColor.value.set(fx.ribbonPrimary);
    if (rib2Mat && rib2Mesh) { rib2Mat.uniforms.uColor.value.set(fx.ribbonSecondary); rib2Mesh.visible = fx.ribbonSecondaryVisible; }
    dustMat?.uniforms.uColor.value.set(fx.ribbonPrimary);
    if (ornamentGroup) ornamentGroup.visible = fx.ornamentsVisible;
    if (giftGroup) giftGroup.visible = fx.giftsVisible;
    topperFlare?.material.color.set(fx.treeSparkle);
    introFlare?.material.color.set(fx.ribbonPrimary);
    trailPts?.material.uniforms.uColor.value.set(fx.ribbonPrimary);
}

export function updateTreeSystem(dt, elapsed) {
    const d = STATE.director, exp = STATE.expansion, smoothExp = exp * exp * (3 - 2 * exp);
    if (pineMat) { pineMat.uniforms.uTime.value = elapsed; pineMat.uniforms.uExpansion.value = exp; pineMat.uniforms.uBuildProgress.value = d.buildProgress; pineMat.uniforms.uTreeOpacity.value = d.treeOpacity; }
    for (const m of [rib1Mat, rib2Mat, dustMat]) { if (!m) continue; m.uniforms.uTime.value = elapsed; m.uniforms.uExpansion.value = exp; m.uniforms.uRibbonProgress.value = d.ribbonProgress; }

    if (topperGroup) {
        topperGroup.scale.setScalar(Math.max(0.0001, d.topperScale)); topperGroup.visible = d.topperScale > 0.01;
        topperStar?.lookAt(camera.position);
        if (topperStar) topperStar.material.emissiveIntensity = 1.25 + 0.4 * Math.sin(elapsed * 2);
        if (topperFlare) { const fs = 4.2 + 0.85 * Math.sin(elapsed * 2.4); topperFlare.scale.set(fs, fs, 1); }
    }

    if (smoothExp > 0.02) ornSpinTime += dt * smoothExp;
    ornU.uExpansion.value = smoothExp; ornU.uDecorVis.value = THREE.MathUtils.clamp((d.buildProgress - 0.18) * 1.4, 0, 1); ornU.uSpinTime.value = ornSpinTime;

    if (giftGroup?.visible) {
        const gVis = THREE.MathUtils.clamp(d.buildProgress * 1.5, 0, 1);
        if (smoothExp > 0.0001 || lastGiftExp > 0.0001 || gVis !== lastGiftVis) {
            lastGiftExp = smoothExp; lastGiftVis = gVis;
            for (let i = 0; i < giftEntries.length; i++) {
                const g = giftEntries[i];
                g.mesh.position.lerpVectors(g.treePos, g.galaxyPos, smoothExp);
                g.mesh.rotation.y = g.baseRotY + elapsed * g.spinSpeed * smoothExp;
                g.mesh.rotation.x = Math.sin(elapsed * 1.1 + i) * 0.25 * smoothExp;
                g.mesh.scale.setScalar(Math.max(0.0001, gVis * (1 + smoothExp * 0.2)));
            }
        }
    }

    if (introFlare) {
        introFlare.visible = d.flareIntensity > 0.01; introFlare.material.opacity = d.flareIntensity;
        introFlare.position.set(d.orbPos.x, d.orbPos.y, d.orbPos.z);
        introFlare.scale.set(18 + d.flareIntensity * 14, 4.5 + d.flareIntensity * 3.5, 1);
    }
    if (introOrb && trailPts) {
        introOrb.visible = trailPts.visible = d.orbVisible;
        if (d.orbVisible) {
            introOrb.position.set(d.orbPos.x, d.orbPos.y, d.orbPos.z);
            if (introFlake) { introFlake.rotation.z = elapsed * 2.8; introFlake.rotation.y = elapsed * 1.4; }
            const arr = trailPts.geometry.attributes.position.array;
            arr.copyWithin(3, 0, (TRAIL_COUNT - 1) * 3);
            arr[0] = d.orbPos.x + (Math.random() - 0.5) * 0.22; arr[1] = d.orbPos.y + (Math.random() - 0.5) * 0.22; arr[2] = d.orbPos.z + (Math.random() - 0.5) * 0.22;
            trailPts.geometry.attributes.position.needsUpdate = true;
        }
    }
}
