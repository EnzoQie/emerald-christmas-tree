/**
 * Three.js 翡翠星夜舞台：渲染器、相机、穹顶、地面倒映涟漪 Shader、半分辨率 Bloom 后期
 */
import * as THREE from '../../vendor/three/core/three.module.js';
import { EffectComposer } from '../../vendor/three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from '../../vendor/three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from '../../vendor/three/addons/postprocessing/UnrealBloomPass.js';
import { RoomEnvironment } from '../../vendor/three/addons/environments/RoomEnvironment.js';
import { CONFIG, STATE, getEffectiveEffects } from '../config.js?v=14';
import { createOrbitControls } from '../core/orbit-camera.js?v=14';

export let scene, camera, renderer, composer, bloomPass, controls, mainGroup, floorMaterial;
export const clock = new THREE.Clock();
let skyMaterial, innerLight, rimLight, keyLight;

const FLOOR_FRAG = /* glsl */ `
uniform float uTime, uRipple, uExpansion;
uniform vec3 uFloorColor, uRingColor;
varying vec2 vUv;
void main() {
    vec2 p = (vUv - 0.5) * 2.0;
    float r = length(p);
    if (r > 1.0) discard;
    float center = exp(-r * r * 5.2) * 0.42 + exp(-r * r * 1.9) * 0.16;
    float ring = exp(-pow((r - 0.36) * 28.0, 2.0)) * 0.16
               + exp(-pow((r - 0.62) * 32.0, 2.0)) * (0.08 + 0.22 * uExpansion);
    float ripple = 0.0;
    if (uRipple > 0.001) {
        float fade = sin(clamp(uRipple, 0.0, 1.0) * 3.14159);
        ripple = (exp(-pow((r - fract(uRipple) * 0.85) * 30.0, 2.0)) * 0.85
               + exp(-pow((r - fract(uRipple + 0.33) * 0.85) * 34.0, 2.0)) * 0.55
               + exp(-r * r * 16.0) * 0.7) * fade;
    }
    float shimmer = 0.5 + 0.5 * sin(r * 45.0 - uTime * 2.2 + sin(atan(p.y, p.x) * 6.0));
    float specks = pow(shimmer, 6.0) * exp(-r * r * 3.0) * 0.18;
    vec3 col = uFloorColor * (center + specks) + uRingColor * (ring + ripple);
    float alpha = clamp((center + ring + ripple + specks) * smoothstep(1.0, 0.45, r), 0.0, 0.92);
    gl_FragColor = vec4(col, alpha);
}`;

export function initScene() {
    const container = document.getElementById('canvas-container');
    const w = window.innerWidth, h = Math.max(1, window.innerHeight), aspect = w / h;

    scene = new THREE.Scene();
    scene.fog = new THREE.FogExp2(0x061a16, 0.0085);

    camera = new THREE.PerspectiveCamera(CONFIG.camera.fov, aspect, 0.1, 600);
    const initialZ = aspect < 0.72
        ? Math.min(CONFIG.camera.maxDistance - 10, CONFIG.camera.z * (0.72 / Math.max(0.44, aspect)) * 0.90)
        : CONFIG.camera.z;
    camera.position.set(0, CONFIG.camera.y, initialZ);

    renderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, powerPreference: 'high-performance' });
    renderer.setSize(w, h);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, CONFIG.render.pixelRatio || 2));
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.05;
    container.appendChild(renderer.domElement);

    mainGroup = new THREE.Group();
    mainGroup.position.y = 1.1;
    scene.add(mainGroup);

    // 径向穹顶背景
    skyMaterial = new THREE.ShaderMaterial({
        vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.9999, 1.0); }',
        fragmentShader: `uniform vec3 uCenterColor, uEdgeColor; varying vec2 vUv;
            void main(){ vec2 p = vUv - vec2(0.5, 0.48); p.x *= 1.25;
            gl_FragColor = vec4(mix(uCenterColor, uEdgeColor, smoothstep(0.05, 0.85, length(p))), 1.0); }`,
        uniforms: { uCenterColor: { value: new THREE.Color('#11443a') }, uEdgeColor: { value: new THREE.Color('#04120f') } },
        depthWrite: false, depthTest: false,
    });
    const skyQuad = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), skyMaterial);
    skyQuad.frustumCulled = false;
    skyQuad.renderOrder = -1000;
    scene.add(skyQuad);

    // PBR 环境贴图与三点灯光（兼容低端移动 WebView，异常时静默降级）
    try {
        const pmrem = new THREE.PMREMGenerator(renderer);
        scene.environment = pmrem.fromScene(new RoomEnvironment(), 0.04).texture;
        pmrem.dispose();
    } catch {}

    scene.add(new THREE.AmbientLight(0xffffff, 0.55));
    innerLight = new THREE.PointLight(0xffd088, 2.8, 32);
    innerLight.position.set(0, 2, 0);
    mainGroup.add(innerLight);

    keyLight = new THREE.SpotLight(0xffe0a3, 950, 0, 0.55, 0.6);
    keyLight.position.set(28, 38, 36);
    rimLight = new THREE.SpotLight(0x66b8ff, 650, 0, 0.6, 0.6);
    rimLight.position.set(-28, 20, -28);
    const fillLight = new THREE.DirectionalLight(0xfff1d6, 0.75);
    fillLight.position.set(0, 8, 42);
    scene.add(keyLight, rimLight, fillLight);

    // 地面星环倒映涟漪
    const floorGeo = new THREE.PlaneGeometry(66, 66);
    floorGeo.rotateX(-Math.PI / 2);
    floorMaterial = new THREE.ShaderMaterial({
        vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
        fragmentShader: FLOOR_FRAG,
        uniforms: {
            uTime: { value: 0 }, uRipple: { value: 0 }, uExpansion: { value: 0 },
            uFloorColor: { value: new THREE.Color(0x185c49) }, uRingColor: { value: new THREE.Color(0xf2cd74) },
        },
        transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    });
    const floor = new THREE.Mesh(floorGeo, floorMaterial);
    floor.position.y = -CONFIG.tree.height / 2 + 0.2;
    scene.add(floor);

    controls = createOrbitControls(camera, renderer.domElement, {
        targetY: 0.4, minDistance: CONFIG.camera.minDistance, maxDistance: CONFIG.camera.maxDistance,
    });
    controls.addEventListener('start', () => { STATE.userControllingCamera = true; });
    controls.addEventListener('end', () => { STATE.userControllingCamera = false; });

    // 半分辨率 Bloom 后期（4x 填充率优化，柔光质感等价）
    bloomPass = new UnrealBloomPass(new THREE.Vector2(Math.max(1, w >> 1), Math.max(1, h >> 1)), 0.44, 0.48, 0.82);
    composer = new EffectComposer(renderer);
    composer.addPass(new RenderPass(scene, camera));
    composer.addPass(bloomPass);

    applySceneEffects();
    window.addEventListener('resize', () => {
        const nw = window.innerWidth, nh = Math.max(1, window.innerHeight);
        camera.aspect = nw / nh;
        camera.updateProjectionMatrix();
        renderer.setSize(nw, nh);
        composer.setSize(nw, nh);
        bloomPass.resolution.set(Math.max(1, nw >> 1), Math.max(1, nh >> 1));
    });
}

export function applySceneEffects() {
    const fx = getEffectiveEffects();
    scene.background = new THREE.Color(fx.bgEdge);
    scene.fog.color.set(fx.fog);
    scene.fog.density = fx.fogDensity;
    skyMaterial?.uniforms.uCenterColor.value.set(fx.bgCenter);
    skyMaterial?.uniforms.uEdgeColor.value.set(fx.bgEdge);
    floorMaterial?.uniforms.uFloorColor.value.set(fx.floorColor);
    floorMaterial?.uniforms.uRingColor.value.set(fx.floorRingColor);
    if (bloomPass) {
        bloomPass.threshold = fx.bloomThreshold;
        bloomPass.strength = fx.bloomStrength;
        bloomPass.radius = fx.bloomRadius;
    }
    innerLight?.color.set(fx.treeSparkle);
    keyLight?.color.set(fx.ribbonPrimary);
    rimLight?.color.set(fx.treeMid);
}

export function updateScene(elapsed) {
    if (!floorMaterial) return;
    floorMaterial.uniforms.uTime.value = elapsed;
    floorMaterial.uniforms.uRipple.value = STATE.director.rippleProgress;
    floorMaterial.uniforms.uExpansion.value = STATE.expansion;
}
