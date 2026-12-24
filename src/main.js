/**
 * 翡翠星愿（专属好友礼物精简版）主入口
 */
import { CONFIG, STATE, applyQuality, parseInitialParams, getEffectiveEffects, patchCustomEffects, damp } from './config.js?v=13';
import { initScene, composer, controls, mainGroup, clock, updateScene } from './scene/scene.js?v=13';
import { createTreeSystem, updateTreeSystem } from './scene/tree.js?v=13';
import { createSnowAndStars, updateSnowAndStars } from './scene/snow.js?v=13';
import { initPhotos, updatePhotos, setPhotoCountCallback } from './scene/photos.js?v=13';
import { unlockAudioOnFirstGesture } from './core/audio.js?v=13';
import { setDirectorCallbacks, prepareDirectorStandby, startDirectorIntro, finishDirectorImmediately, updateDirector } from './scene/director.js?v=13';
import { setGestureCallbacks } from './core/gestures.js?v=13';
import { initUI, setupGiftEntry, syncBrandUI, syncModeUI, setGestureStatus, setGestureDebug, setCameraVisualState, applyAllVisualEffects } from './ui/ui.js?v=13';

let demoMode = false, demoTimer = 0, demoStep = 0, lastUiSync = 0;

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
    initPhotos();

    setDirectorCallbacks({ onStageChange: syncModeUI, onIntroComplete: syncModeUI });
    setGestureCallbacks({ onStatus: setGestureStatus, onDebug: setGestureDebug, onCameraState: setCameraVisualState, onGestureChange: syncModeUI });

    if (demoMode) document.body.classList.add('ui-hidden');
    if (opts.autoIntro && !demoMode) {
        prepareDirectorStandby();
        setupGiftEntry({ skip: false, onEnter: () => { startDirectorIntro(); syncModeUI(); } });
    } else {
        setupGiftEntry({ skip: true });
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
    if (STATE.mode === 'GALAXY' && STATE.hand.detected) {
        const k = damp(3.2, dt);
        STATE.rotation.y += (STATE.hand.x * Math.PI * 1.1 - STATE.rotation.y) * k;
        STATE.rotation.x += (STATE.hand.y * Math.PI * 0.22 - STATE.rotation.x) * k;
    } else if (!STATE.userControllingCamera) {
        const spin = STATE.mode === 'MEMORY' ? 0.06 : STATE.introRunning ? 0.42 : STATE.expansion > 0.4 ? 0.16 : 0.28;
        STATE.rotation.y += spin * fx.spinSpeedScale * dt;
        STATE.rotation.x += (0 - STATE.rotation.x) * damp(2.2, dt);
    }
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
