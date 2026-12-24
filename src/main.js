/**
 * 翡翠星愿（专属好友礼物精简版）主入口
 */
import { CONFIG, STATE, applyQuality, parseInitialParams, getEffectiveEffects, patchCustomEffects, damp } from './config.js';
import { initScene, composer, controls, mainGroup, clock, updateScene } from './scene/scene.js';
import { createTreeSystem, updateTreeSystem } from './scene/tree.js';
import { createSnowAndStars, updateSnowAndStars } from './scene/snow.js';
import { initPhotos, updatePhotos, setPhotoCountCallback } from './scene/photos.js';
import { unlockAudioOnFirstGesture } from './core/audio.js';
import { setDirectorCallbacks, prepareDirectorStandby, startDirectorIntro, finishDirectorImmediately, updateDirector } from './scene/director.js';
import { setGestureCallbacks } from './core/gestures.js';
import { initUI, setupGiftEntry, syncBrandUI, syncModeUI, setGestureStatus, setGestureDebug, setCameraVisualState, applyAllVisualEffects } from './ui/ui.js';
import { createHandRotator } from './core/orbit-camera.js';

let demoMode = false, demoTimer = 0, demoStep = 0, lastUiSync = 0;
const handRotator = createHandRotator();

function boot() {
    const tier = applyQuality();
    const opts = parseInitialParams();
    demoMode = opts.demo;
    console.info(`[EmeraldGift] 画质: ${tier} | 松针粒子: ${CONFIG.particles.treeParticles} | 好友: ${STATE.friend.id}`);

    initScene();
    createTreeSystem();
    createSnowAndStars();
    initUI();
    unlockAudioOnFirstGesture();
    setPhotoCountCallback(syncModeUI);

    let photosStarted = false;
    const ensurePhotos = () => {
        if (photosStarted) return;
        photosStarted = true;
        initPhotos();
    };

    setDirectorCallbacks({ onStageChange: syncModeUI, onIntroComplete: syncModeUI });
    setGestureCallbacks({ onStatus: setGestureStatus, onDebug: setGestureDebug, onCameraState: setCameraVisualState, onGestureChange: syncModeUI });

    if (demoMode) document.body.classList.add('ui-hidden');
    if (opts.autoIntro && !demoMode) {
        prepareDirectorStandby();
        setupGiftEntry({
            skip: false,
            onEnter: () => {
                ensurePhotos();
                startDirectorIntro();
                syncModeUI();
            },
        });
    } else {
        setupGiftEntry({ skip: true });
        ensurePhotos();
        finishDirectorImmediately();
    }

    window.NOEL_STUDIO = {
        state: STATE,
        getConfig: getEffectiveEffects,
        patchEffects: (patch) => { patchCustomEffects(patch); applyAllVisualEffects(true); },
        setExpansion: (v) => {
            if (STATE.introRunning) finishDirectorImmediately();
            STATE.targetExpansion = Math.max(0, Math.min(1, Number(v) || 0));
            STATE.mode = STATE.targetExpansion > 0.15 ? 'GALAXY' : 'TREE';
            syncModeUI();
        },
        setMode: (mode) => {
            if (STATE.introRunning) finishDirectorImmediately();
            STATE.mode = mode;
            if (mode === 'GALAXY' || mode === 'MEMORY') STATE.targetExpansion = 1;
            else if (mode === 'TREE') STATE.targetExpansion = 0;
            syncModeUI();
        },
        replayIntro: () => { startDirectorIntro(); syncModeUI(); },
    };

    syncBrandUI();
    syncModeUI();
    animate();
}

function updateRotation(dt) {
    const fx = getEffectiveEffects();
    const spin = (STATE.mode === 'MEMORY' ? 0.06 : STATE.introRunning ? 0.42 : STATE.expansion > 0.4 ? 0.16 : 0.28) * fx.spinSpeedScale;
    const handActive = !STATE.introRunning && (STATE.mode === 'GALAXY' || STATE.expansion > 0.25) && STATE.mode !== 'MEMORY';
    handRotator.step({
        rotation: STATE.rotation,
        hand: STATE.hand,
        active: handActive,
        spinSpeed: spin,
        userControlling: STATE.userControllingCamera,
        dt,
    });
    mainGroup.rotation.set(STATE.rotation.x, STATE.rotation.y, 0);
}

function animate() {
    requestAnimationFrame(animate);
    const dt = Math.min(clock.getDelta(), 0.08), elapsed = clock.elapsedTime;

    updateDirector(dt);
    if (demoMode && !STATE.introRunning && (demoTimer += dt) >= 4.5) {
        demoTimer = 0;
        const seq = [['GALAXY', 1], ['MEMORY', 1], ['TREE', 0]][demoStep++ % 3];
        STATE.mode = seq[0]; STATE.targetExpansion = seq[1];
        syncModeUI();
    }

    const prevExp = STATE.expansion;
    STATE.expansion += (STATE.targetExpansion - STATE.expansion) * damp(4.2, dt);
    if (Math.abs(STATE.expansion - STATE.targetExpansion) < 0.001) STATE.expansion = STATE.targetExpansion;

    updateRotation(dt);
    mainGroup.updateMatrixWorld(true);
    updateScene(elapsed);
    updateTreeSystem(dt, elapsed);
    updatePhotos(dt, elapsed);
    updateSnowAndStars(dt, elapsed);
    controls.update(dt);
    composer.render();

    if (elapsed - lastUiSync > 0.1 && (Math.abs(STATE.expansion - prevExp) > 0.002 || STATE.introRunning)) {
        lastUiSync = elapsed;
        syncModeUI();
    }
}

boot();
