/**
 * Property-Based Test Suite & Formal Invariant Verifier
 *
 * Covers:
 *   A. Every bug ever fixed in this project converted into a randomized property test (10 properties)
 *   B. All implicit mathematical & state-machine invariants + regression tests for every counterexample discovered (8 properties)
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as THREE from '../vendor/three/core/three.module.js';

import {
    CONFIG, STATE, damp, getEffectiveEffects, patchCustomEffects,
    clearSavedCustomEffects, applyQuality,
} from '../src/config.js';
import { resolveFriendProfile, DEFAULT_FRIEND } from '../src/friends.js';
import { setAudioEnabled, toggleAudio, playChime } from '../src/core/audio.js';
import { renderSnapshotCanvas } from '../src/core/capture.js';
import { createOrbitControls, createHandRotator } from '../src/core/orbit-camera.js';
import { classifyGesture, createGestureTracker } from '../src/core/gestures.js';
import { evaluateDirectorAt } from '../src/scene/director.js';
import { sampleOrnamentHeight } from '../src/scene/tree.js';
import { wrapSnowY, SNOW_AREA } from '../src/scene/snow.js';
import { photoItems, safeModIndex, stepActivePhoto, computeCoverCrop, PHOTO_DAMP } from '../src/scene/photos.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// Deterministic PRNG (Mulberry32) so property tests are reproducible & fast
function makeRng(seed = 0x20261224) {
    let a = seed >>> 0;
    return () => {
        a |= 0; a = (a + 0x6d2b79f5) | 0;
        let t = Math.imul(a ^ (a >>> 15), 1 | a);
        t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}
const rand = (rng, lo, hi) => lo + rng() * (hi - lo);
const randInt = (rng, lo, hi) => Math.floor(rand(rng, lo, hi + 1));

function makeHand({ scale = 1, fingersUp = [true, true, true, true], pinchRatio = 0.9, vSpreadRatio = 0.2, backOfHand = false } = {}) {
    const lm = Array.from({ length: 21 }, () => ({ x: 0.5, y: 0.8 }));
    const palm = 0.16 * scale, wx = 0.5, wy = 0.8, side = backOfHand ? -1 : 1;
    lm[0] = { x: wx, y: wy }; lm[9] = { x: wx, y: wy - palm };
    lm[5] = { x: wx - 0.35 * palm * side, y: wy - 0.92 * palm };
    lm[17] = { x: wx + 0.35 * palm * side, y: wy - 0.85 * palm };
    [[6, 8, -0.35], [10, 12, 0], [14, 16, 0.2], [18, 20, 0.35]].forEach(([pip, tip, xo], i) => {
        lm[pip] = { x: wx + xo * palm * side, y: wy - palm * 1.35 };
        lm[tip] = { x: wx + xo * palm * side, y: fingersUp[i] ? wy - palm * 1.95 : wy - palm * 1.15 };
    });
    if (vSpreadRatio > 0 && fingersUp[0] && fingersUp[1]) lm[8].x = lm[12].x - vSpreadRatio * palm;
    lm[4] = { x: lm[8].x + pinchRatio * palm, y: lm[8].y };
    return lm;
}

function similarityTransform(lm, { scale, theta, tx, ty, mirrorX }) {
    const c = Math.cos(theta), s = Math.sin(theta);
    return lm.map((p) => {
        const mx = mirrorX ? -p.x : p.x;
        return { x: (mx * c - p.y * s) * scale + tx, y: (mx * s + p.y * c) * scale + ty };
    });
}

/* ============================================================================
 * PART A: EVERY BUG WE EVER FIXED → PROPERTY TESTS
 * ========================================================================== */

test('Prop A1 [Bug: Headless Audio crash]: arbitrary audio/chime sequences never throw in Node', () => {
    const rng = makeRng(101);
    const kinds = ['bloom', 'expand', 'compact', 'swipe', 'greeting', 'sparkle', 'unknown', null, undefined];
    for (let i = 0; i < 200; i++) {
        const op = randInt(rng, 0, 2);
        if (op === 0) {
            const target = rng() > 0.5;
            assert.equal(setAudioEnabled(target), target);
            assert.equal(STATE.audioEnabled, target);
        } else if (op === 1) {
            const prev = STATE.audioEnabled;
            assert.equal(toggleAudio(), !prev);
            assert.equal(STATE.audioEnabled, !prev);
        } else {
            playChime(kinds[randInt(rng, 0, kinds.length - 1)]);
        }
    }
    setAudioEnabled(false);
});

test('Prop A2 [Bug: Distance & Back-of-hand sensitivity]: classifyGesture is 2D similarity + reflection invariant', () => {
    const rng = makeRng(202);
    const archetypes = [
        { fingersUp: [true, true, true, true], pinchRatio: 0.9, vSpreadRatio: 0.2 },
        { fingersUp: [false, false, false, false], pinchRatio: 0.18, vSpreadRatio: 0.1 },
        { fingersUp: [false, true, true, false], pinchRatio: 0.30, vSpreadRatio: 0.2 },
        { fingersUp: [true, true, false, false], pinchRatio: 0.85, vSpreadRatio: 0.55 },
        { fingersUp: [true, false, false, true], pinchRatio: 0.70, vSpreadRatio: 0.1 },
    ];
    for (let i = 0; i < 500; i++) {
        const base = makeHand(archetypes[i % archetypes.length]);
        const ref = classifyGesture(base);
        const transformed = similarityTransform(base, {
            scale: rand(rng, 0.25, 4.0),
            theta: rand(rng, 0, Math.PI * 2),
            tx: rand(rng, -5, 5),
            ty: rand(rng, -5, 5),
            mirrorX: rng() > 0.5,
        });
        const got = classifyGesture(transformed);
        assert.equal(got.gesture, ref.gesture, `gesture mismatch on trial ${i}`);
        assert.equal(got.isTightFist, ref.isTightFist);
        assert.ok(Math.abs(got.extRatio - ref.extRatio) < 1e-10);
        assert.ok(Math.abs(got.pinchRatio - ref.pinchRatio) < 1e-10);
    }
});

test('Prop A3 [Bug: Repeated pinch stuck on Photo 1]: arbitrary N photos x K cycles visit 0..N-1 mod N', () => {
    const rng = makeRng(303);
    for (let trial = 0; trial < 40; trial++) {
        const N = randInt(rng, 1, 25);
        const K = randInt(rng, N + 1, N * 2 + 5);
        photoItems.length = 0;
        for (let j = 0; j < N; j++) photoItems.push({ id: `p${j}`, title: `#${j}` });
        STATE.mode = 'GALAXY'; STATE.targetExpansion = 1; STATE.activePhotoIndex = 0; STATE.hasFocusedPhoto = false; STATE.introRunning = false;

        const tracker = createGestureTracker(STATE);
        let t = 1000;
        for (let c = 0; c < K; c++) {
            t += randInt(rng, 260, 600);
            const holdFrames = randInt(rng, 4, 12);
            for (let f = 0; f < holdFrames; f++) {
                t += 33;
                tracker.step(classifyGesture(makeHand({ fingersUp: [false, true, true, false], pinchRatio: rand(rng, 0.18, 0.36) })), t);
            }
            assert.equal(STATE.mode, 'MEMORY');
            assert.equal(STATE.activePhotoIndex, c % N);

            const relFrames = randInt(rng, 4, 9);
            for (let f = 0; f < relFrames; f++) {
                t += 33;
                tracker.step(classifyGesture(makeHand({ fingersUp: [true, true, true, true], pinchRatio: rand(rng, 0.68, 0.95) })), t);
            }
            assert.equal(STATE.mode, 'GALAXY');
        }
    }
    photoItems.length = 0;
});

test('Prop A4 [Bug: Slow pinch fails to trigger]: arbitrarily slow pinch ramps (2..180 frames) always trigger', () => {
    const rng = makeRng(404);
    photoItems.length = 0;
    photoItems.push({ id: 'p1', title: '1' }, { id: 'p2', title: '2' });

    for (let trial = 0; trial < 60; trial++) {
        STATE.mode = 'GALAXY'; STATE.targetExpansion = 1; STATE.activePhotoIndex = 0; STATE.hasFocusedPhoto = false; STATE.introRunning = false;
        const tracker = createGestureTracker(STATE);
        const rampLen = randInt(rng, 2, 180);
        // Any non-tight-fist, non-vsign pose (at least ring or pinky up, or middle+ring up)
        const poses = [[false, false, true, false], [false, false, false, true], [false, true, true, false], [true, true, true, true]];
        const fingersUp = poses[randInt(rng, 0, poses.length - 1)];
        let t = 1000, entered = false;
        for (let step = 0; step <= rampLen + 4; step++) {
            const p = Math.min(1, step / rampLen);
            const ratio = 0.95 - p * 0.70; // smoothly 0.95 -> 0.25
            t += 33;
            const res = tracker.step(classifyGesture(makeHand({ fingersUp, pinchRatio: ratio })), t);
            if (res.triggered === 'pinch') entered = true;
        }
        assert.equal(entered, true, `slow pinch failed at rampLen=${rampLen}`);
        assert.equal(STATE.mode, 'MEMORY');
    }
    photoItems.length = 0;
});

test('Prop A5 [Bug: Top-heavy ornaments]: cone inverse-CDF sampling gives stratified uniform lateral-area density', () => {
    const rng = makeRng(505);
    const hMin = 0.05, hMax = 0.89;
    const areaBot = (1 - hMin) ** 2, areaTop = (1 - hMax) ** 2;

    for (let trial = 0; trial < 40; trial++) {
        const N = randInt(rng, 100, 1200);
        const B = randInt(rng, 4, 10);
        const counts = new Array(B).fill(0);
        let prevH = -1;

        for (let slot = 0; slot < N; slot++) {
            const h = sampleOrnamentHeight(slot, N, rng(), hMin, hMax);
            assert.ok(h >= hMin - 1e-12 && h <= hMax + 1e-12, `height out of bounds: ${h}`);
            assert.ok(h > prevH, 'stratified heights must be strictly increasing across slots');
            prevH = h;
            const areaFrac = (areaBot - (1 - h) ** 2) / (areaBot - areaTop);
            const band = Math.min(B - 1, Math.floor(areaFrac * B));
            counts[band]++;
        }
        const expected = N / B;
        for (let b = 0; b < B; b++) {
            assert.ok(Math.abs(counts[b] - expected) < 2, `band ${b} count ${counts[b]} vs expected ${expected}`);
        }
    }
});

test('Prop A6 [Bug: Photo return too fast]: slow exponential return is FPS-invariant, >35% at 0.5s, <6% at 1.6s, no overshoot', () => {
    const rng = makeRng(606);
    for (let trial = 0; trial < 100; trial++) {
        const fps = rand(rng, 20, 240);
        const dt = 1 / fps;
        let dist = 1.0;
        const steps05 = Math.round(0.5 / dt);
        for (let i = 0; i < steps05; i++) {
            const prev = dist;
            dist += (0 - dist) * damp(PHOTO_DAMP.returnPos, dt);
            assert.ok(dist >= 0 && dist <= prev, 'must decay monotonically without overshoot');
        }
        const exact05 = Math.exp(-PHOTO_DAMP.returnPos * (steps05 * dt));
        assert.ok(Math.abs(dist - exact05) < 1e-10);
        assert.ok(dist > 0.35, `expected gentle return (>35% at 0.5s), got ${dist}`);

        const stepsRest = Math.round((PHOTO_DAMP.returnDuration - steps05 * dt) / dt);
        for (let i = 0; i < stepsRest; i++) dist += (0 - dist) * damp(PHOTO_DAMP.returnPos, dt);
        assert.ok(dist < 0.06, `expected near-completion by ${PHOTO_DAMP.returnDuration}s, got ${dist}`);
    }
});

test('Prop A7 [Bug: Unwanted snapshot watermark]: renderSnapshotCanvas never draws 翡翠星愿/翡翠星环 watermark', () => {
    const rng = makeRng(707);
    for (let i = 0; i < 30; i++) {
        const texts = [];
        const mockCtx = {
            createRadialGradient: () => ({ addColorStop() {} }),
            fillRect() {}, drawImage() {},
            fillText(str, x) { texts.push({ str, x }); },
        };
        const mockCanvas = { width: 0, height: 0, getContext: () => mockCtx };
        const w = randInt(rng, 640, 2560), h = randInt(rng, 480, 1440);
        renderSnapshotCanvas({
            gl: { width: w, height: h },
            composer: { render() {} },
            fx: getEffectiveEffects(),
            canvas: mockCanvas,
        });
        assert.equal(mockCanvas.width, w);
        assert.equal(mockCanvas.height, h);
        for (const t of texts) {
            assert.ok(!/翡翠星愿|翡翠星环/.test(t.str), `forbidden watermark drawn: ${t.str}`);
        }
        assert.ok(texts.some((t) => t.str === 'Merry Christmas' && Math.abs(t.x - w * 0.5) < 1e-6));
    }
});

test('Prop A8 [Bug: Split ES module singletons & CDN leaks]: every local module uses one canonical URL, zero CDNs', () => {
    const files = [];
    const walk = (dir) => {
        for (const ent of fs.readdirSync(dir, { withFileTypes: true })) {
            if (ent.name === 'vendor' || ent.name === 'assets' || ent.name.startsWith('.')) continue;
            const full = path.join(dir, ent.name);
            if (ent.isDirectory()) walk(full);
            else if (/\.(html|js|mjs)$/.test(ent.name)) files.push(full);
        }
    };
    walk(ROOT);

    const canonicalQueries = new Map();
    const importRe = /(?:from\s+|src=)["'](\.[^"']+\.(?:js|mjs))(\?[^"']*)?["']/g;
    for (const f of files) {
        const src = fs.readFileSync(f, 'utf8');
        assert.ok(!/https?:\/\/(?:cdn|unpkg|jsdelivr|esm\.sh|fonts\.googleapis)/i.test(src), `CDN leak in ${f}`);
        assert.ok(!/<script[^>]+importmap/i.test(src), `importmap leak in ${f}`);
        for (const m of src.matchAll(importRe)) {
            const target = path.resolve(path.dirname(f), m[1]);
            const query = m[2] || '';
            if (canonicalQueries.has(target)) {
                assert.equal(canonicalQueries.get(target), query,
                    `Module singleton split for ${path.relative(ROOT, target)}: "${canonicalQueries.get(target)}" vs "${query}" in ${path.relative(ROOT, f)}`);
            } else {
                canonicalQueries.set(target, query);
            }
        }
    }
});

test('Prop A9 [Bug: Removed UI clutter staying deleted]: clean HUD & pre-entry gift unboxing invariants', () => {
    const html = fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8');
    assert.ok(!/id="brand-title"|id="status-pill"|id="ws-orbit-words"/.test(html));
    assert.ok(/id="webcam-wrapper"[^>]*cam-hidden/.test(html));
    assert.ok(/id="gift-entry"/.test(html) && /id="entry-opt-camera"/.test(html) && /id="entry-opt-music"/.test(html));
});

test('Prop A10 [Bug: Photo modulo & NaN safety]: safeModIndex & stepActivePhoto stay in [0, N-1] for any input', () => {
    const rng = makeRng(1010);
    const weird = [NaN, Infinity, -Infinity, -0, 0, 1.7, -3.9, 1e9, -1e9];
    for (let i = 0; i < 500; i++) {
        const N = randInt(rng, 1, 80);
        const idx = rng() < 0.2 ? weird[randInt(rng, 0, weird.length - 1)] : randInt(rng, -500, 500);
        const out = safeModIndex(idx, N);
        assert.ok(Number.isInteger(out) && out >= 0 && out < N);
    }
    assert.equal(safeModIndex(5, 0), 0);
    assert.equal(safeModIndex(NaN, 0), 0);

    photoItems.length = 0;
    for (let j = 0; j < 7; j++) photoItems.push({ id: `${j}`, title: `T${j}` });
    for (let i = 0; i < 300; i++) {
        STATE.activePhotoIndex = rng() < 0.15 ? NaN : randInt(rng, -200, 200);
        const delta = rng() < 0.15 ? NaN : randInt(rng, -200, 200);
        const meta = stepActivePhoto(delta);
        assert.ok(Number.isInteger(meta.index) && meta.index >= 0 && meta.index < 7);
    }
    photoItems.length = 0;
});

/* ============================================================================
 * PART B: IMPLICIT INVARIANTS (FORMAL PROOFS & FIXED COUNTEREXAMPLES)
 * ========================================================================== */

test('Prop B1 [Invariant & Counterexample #1/#11]: damp & orbit-camera are FPS-invariant and bounded', () => {
    const rng = makeRng(1101);
    for (let trial = 0; trial < 200; trial++) {
        const k = rand(rng, 0.1, 20), x0 = rand(rng, -100, 100), target = rand(rng, -100, 100);
        let x = x0, totalT = 0;
        const steps = randInt(rng, 5, 60);
        for (let s = 0; s < steps; s++) {
            const dt = rand(rng, 0.001, 0.08);
            totalT += dt;
            const prev = x;
            x += (target - x) * damp(k, dt);
            assert.ok((target >= prev ? x >= prev && x <= target + 1e-12 : x <= prev && x >= target - 1e-12));
        }
        const closedForm = target + (x0 - target) * Math.exp(-k * totalT);
        assert.ok(Math.abs(x - closedForm) < 1e-9);
    }

    // Orbit camera FPS invariance (60Hz vs 120Hz) + out-of-bounds initialization clamping
    const makeMockDom = () => {
        const h = {};
        return {
            clientHeight: 800,
            addEventListener: (t, fn) => { h[t] = fn; },
            fire: (t, e) => h[t]?.(e),
        };
    };
    const cam60 = new THREE.PerspectiveCamera(42, 1.5, 0.1, 600);
    const cam120 = new THREE.PerspectiveCamera(42, 1.5, 0.1, 600);
    cam60.position.set(0, -50, 200); // intentionally out of [minDist,maxDist] and [minPolar,maxPolar]!
    cam120.position.set(0, -50, 200);
    const dom60 = makeMockDom(), dom120 = makeMockDom();
    const ctrl60 = createOrbitControls(cam60, dom60, { minDistance: 16, maxDistance: 95 });
    const ctrl120 = createOrbitControls(cam120, dom120, { minDistance: 16, maxDistance: 95 });

    // Clamped immediately on init
    const r0 = cam60.position.distanceTo(ctrl60.target);
    assert.ok(r0 >= 16 - 1e-9 && r0 <= 95 + 1e-9);

    // Identical wheel impulse, stepped for 1.0s at 60Hz vs 120Hz
    for (const d of [dom60, dom120]) d.fire('wheel', { deltaY: -100, preventDefault() {} });
    for (let i = 0; i < 60; i++) ctrl60.update(1 / 60);
    for (let i = 0; i < 120; i++) ctrl120.update(1 / 120);
    assert.ok(cam60.position.distanceTo(cam120.position) < 1e-9, '60Hz and 120Hz orbit camera must match identically');
});

test('Prop B2 [Invariant & Counterexample #2]: director timeline is bounded [0,1], continuous, and buildProgress/treeOpacity monotone', () => {
    let prev = evaluateDirectorAt(0);
    for (let ms = 1; ms <= 8000; ms += 5) {
        const t = ms / 1000;
        const cur = evaluateDirectorAt(t);
        for (const k of ['buildProgress', 'ribbonProgress', 'topperScale', 'treeOpacity', 'rippleProgress', 'flareIntensity']) {
            assert.ok(Number.isFinite(cur[k]) && cur[k] >= -1e-12 && cur[k] <= 1 + 1e-12, `${k}=${cur[k]} out of [0,1] at t=${t}`);
        }
        assert.ok(cur.buildProgress >= prev.buildProgress - 1e-12, `buildProgress dropped at t=${t}: ${prev.buildProgress} -> ${cur.buildProgress}`);
        assert.ok(cur.treeOpacity >= prev.treeOpacity - 1e-12, `treeOpacity dropped at t=${t}: ${prev.treeOpacity} -> ${cur.treeOpacity}`);
        assert.ok(Math.abs(cur.buildProgress - prev.buildProgress) < 0.02, `buildProgress jump at t=${t}`);
        prev = cur;
    }
    assert.equal(evaluateDirectorAt(7.21).done, true);
    assert.equal(evaluateDirectorAt(7.21).buildProgress, 1);
});

test('Prop B3 [Invariant & Counterexample #3]: NaN / Infinity landmark frames never poison smoothPinch or classifier', () => {
    photoItems.length = 0;
    photoItems.push({ id: 'p1', title: '1' }, { id: 'p2', title: '2' });
    STATE.mode = 'GALAXY'; STATE.targetExpansion = 1; STATE.hasFocusedPhoto = false; STATE.introRunning = false;
    const tracker = createGestureTracker(STATE);

    const poisoned = makeHand({ pinchRatio: 0.3 });
    poisoned[0] = { x: NaN, y: 0.8 };
    const c1 = classifyGesture(poisoned);
    assert.equal(c1.gesture, 'none');
    assert.ok(Number.isFinite(c1.pinchRatio));

    const poisoned2 = makeHand({ pinchRatio: 0.3 });
    poisoned2[8] = { x: Infinity, y: 0.5 };
    assert.equal(classifyGesture(poisoned2).gesture, 'none');

    // Feed poisoned frame directly into tracker, then valid pinch frames
    tracker.step({ gesture: 'none', handSize: 0.1, extRatio: NaN, pinchRatio: NaN, isTightFist: false }, 1000);
    for (let i = 0; i < 4; i++) {
        const res = tracker.step(classifyGesture(makeHand({ fingersUp: [true, true, true, true], pinchRatio: 0.3 })), 1500 + i * 33);
        assert.ok(Number.isFinite(res.smoothPinch));
    }
    assert.equal(STATE.mode, 'MEMORY');
    photoItems.length = 0;
});

test('Prop B4 [Invariant & Counterexample #4]: gestures held during introRunning never lock out post-intro triggers', () => {
    photoItems.length = 0;
    photoItems.push({ id: 'p1', title: '1' });
    STATE.mode = 'TREE'; STATE.targetExpansion = 0; STATE.hasFocusedPhoto = false; STATE.introRunning = true;
    const tracker = createGestureTracker(STATE);

    // Hold 'open' throughout intro
    for (let i = 0; i < 20; i++) {
        tracker.step(classifyGesture(makeHand({ fingersUp: [true, true, true, true], pinchRatio: 0.9 })), i * 33);
    }
    assert.equal(STATE.mode, 'TREE');

    // Intro finishes -> continuing to hold 'open' MUST trigger GALAXY!
    STATE.introRunning = false;
    for (let i = 0; i < CONFIG.gestures.debounceFrames + 1; i++) {
        tracker.step(classifyGesture(makeHand({ fingersUp: [true, true, true, true], pinchRatio: 0.9 })), 1000 + i * 33);
    }
    assert.equal(STATE.mode, 'GALAXY');
    photoItems.length = 0;
});

test('Prop B5 [Invariant: pinchArmed === !pinchHeld & hysteresis liveness]: holds across 5,000 noisy frames', () => {
    const rng = makeRng(1505);
    photoItems.length = 0;
    photoItems.push({ id: 'p1', title: '1' }, { id: 'p2', title: '2' }, { id: 'p3', title: '3' });
    STATE.introRunning = false; STATE.mode = 'GALAXY'; STATE.hasFocusedPhoto = false;
    const tracker = createGestureTracker(STATE);
    const gestures = ['none', 'open', 'fist', 'pinch', 'vsign'];
    let t = 0;

    for (let i = 0; i < 5000; i++) {
        t += randInt(rng, 16, 120);
        if (rng() < 0.02) tracker.reset({ releaseMemory: rng() > 0.5 });
        const info = {
            gesture: gestures[randInt(rng, 0, gestures.length - 1)],
            handSize: rand(rng, 0.03, 0.3),
            extRatio: rand(rng, 0.8, 2.4),
            pinchRatio: rand(rng, 0.1, 1.2),
            isTightFist: rng() < 0.15,
        };
        const res = tracker.step(info, t);
        assert.equal(res.pinchArmed, !res.pinchHeld, `pinchArmed !== !pinchHeld at step ${i}`);
        assert.ok(Number.isFinite(res.smoothPinch));

        // Liveness probe: whenever held, 6 high-ratio frames MUST exit pinchHeld (no deadlock)
        if (res.pinchHeld && i % 50 === 0) {
            for (let r = 0; r < 6; r++) {
                t += 33;
                tracker.step({ gesture: 'open', handSize: 0.16, extRatio: 2.0, pinchRatio: 0.95, isTightFist: false }, t);
            }
            const after = tracker.step({ gesture: 'open', handSize: 0.16, extRatio: 2.0, pinchRatio: 0.95, isTightFist: false }, t + 33);
            assert.equal(after.pinchHeld, false, 'liveness violation: stuck in pinchHeld');
        }
    }
    photoItems.length = 0;
});

test('Prop B6 [Invariant: GPU Snowfall wrap]: wrapSnowY stays in [-H/2, H/2) and is strictly periodic', () => {
    const rng = makeRng(1606);
    for (let i = 0; i < 1000; i++) {
        const H = rand(rng, 10, 120);
        const y0 = rand(rng, -H * 0.5, H * 0.5);
        const speed = rand(rng, 0.5, 12);
        const u = rand(rng, 0, 1000);
        const y = wrapSnowY(y0, speed, u, H);
        assert.ok(y >= -H * 0.5 - 1e-12 && y < H * 0.5 + 1e-12, `out of bounds: ${y}`);
        const yPer = wrapSnowY(y0, speed, u + H / speed, H);
        // Periodic up to boundary wrap modulo H
        const diff = Math.abs(y - yPer);
        assert.ok(diff < 1e-8 || Math.abs(diff - H) < 1e-8, `periodicity failed: ${y} vs ${yPer}`);
    }
    assert.ok(SNOW_AREA.y > 0);
});

test('Prop B7 [Invariant & Counterexample #6]: prototype pollution & NaN/Infinity customEffects immunity + cache coherence', () => {
    for (const bad of ['__proto__', 'constructor', 'toString', 'valueOf', 'hasOwnProperty']) {
        assert.equal(resolveFriendProfile(`?friend=${bad}`).id, DEFAULT_FRIEND.id);
        const tier = applyQuality(`?quality=${bad}`);
        assert.ok(['high', 'medium', 'low'].includes(tier));
    }

    patchCustomEffects({ bloomStrength: NaN, snowSpeedScale: Infinity, spinSpeedScale: -100, particleSizeScale: 999, treeCore: '' });
    const fx = getEffectiveEffects();
    for (const k of ['bloomStrength', 'bloomThreshold', 'snowSpeedScale', 'snowOpacity', 'spinSpeedScale', 'particleSizeScale']) {
        assert.ok(Number.isFinite(fx[k]) && fx[k] >= 0, `unsafe numeric effect ${k}=${fx[k]}`);
    }
    assert.equal(fx.treeCore, '#0b402c');
    // O(1) cache identity check & invalidation coherence
    assert.equal(getEffectiveEffects(), fx);
    patchCustomEffects({ bloomStrength: 0.75 });
    assert.equal(getEffectiveEffects().bloomStrength, 0.75);
    clearSavedCustomEffects();
    assert.equal(getEffectiveEffects().bloomStrength, 0.44);
});

test('Prop B8 [Invariant: Polaroid cover-crop]: preserves exact aspect ratio, full coverage, and exact centering', () => {
    const rng = makeRng(1808);
    for (let i = 0; i < 500; i++) {
        const sw = rand(rng, 10, 4000), sh = rand(rng, 10, 4000);
        const padX = rand(rng, 0, 100), padTop = rand(rng, 0, 100);
        const bw = rand(rng, 50, 1000), bh = rand(rng, 50, 1000);
        const { dx, dy, dw, dh } = computeCoverCrop(sw, sh, padX, padTop, bw, bh);
        assert.ok(Math.abs(dw / dh - sw / sh) < 1e-10, 'aspect ratio distorted');
        assert.ok(dx <= padX + 1e-9 && dy <= padTop + 1e-9, 'gap on top/left');
        assert.ok(dx + dw >= padX + bw - 1e-9 && dy + dh >= padTop + bh - 1e-9, 'gap on bottom/right');
        assert.ok(Math.abs((dx + dw * 0.5) - (padX + bw * 0.5)) < 1e-9, 'not horizontally centered');
        assert.ok(Math.abs((dy + dh * 0.5) - (padTop + bh * 0.5)) < 1e-9, 'not vertically centered');

        // Arbitrary focusY in [0, 1] still preserves aspect ratio & full zero-gap coverage
        const fy = rand(rng, 0, 1);
        const c2 = computeCoverCrop(sw, sh, padX, padTop, bw, bh, fy);
        assert.ok(Math.abs(c2.dw / c2.dh - sw / sh) < 1e-10);
        assert.ok(c2.dx <= padX + 1e-9 && c2.dy <= padTop + 1e-9);
        assert.ok(c2.dx + c2.dw >= padX + bw - 1e-9 && c2.dy + c2.dh >= padTop + bh - 1e-9);
    }
});

test('Prop A11 [Bug: Hand swipe limited, snaps back, or whips too fast]: createHandRotator smoothly rotates 360+ with capped velocity and zero snap-back', () => {
    const rng = makeRng(2111);
    for (let trial = 0; trial < 40; trial++) {
        const rot = { x: 0, y: 0 };
        const rotator = createHandRotator();
        const dt = 1 / 60;

        for (let swipe = 0; swipe < 4; swipe++) {
            const startX = rand(rng, -0.58, -0.40);
            const endX = rand(rng, 0.40, 0.58);
            const beforeReentryY = rot.y;
            rotator.step({ rotation: rot, hand: { detected: true, x: startX, y: 0 }, active: true, spinSpeed: 0, dt });
            assert.ok(Math.abs(rot.y - beforeReentryY) < 1e-9, 're-entering camera must not snap rotation');

            const steps = 24;
            for (let s = 1; s <= steps; s++) {
                const prevY = rot.y;
                const x = startX + ((endX - startX) * s) / steps;
                rotator.step({ rotation: rot, hand: { detected: true, x, y: 0 }, active: true, spinSpeed: 0, dt });
                const angVel = Math.abs(rot.y - prevY) / dt;
                assert.ok(angVel <= 2.65, `rotation whipped too fast/rough: ${angVel.toFixed(2)} rad/s`);
            }
            const afterSwipeY = rot.y;
            assert.ok(afterSwipeY > beforeReentryY + 0.45, 'right swipe must accumulate smooth positive rotation');

            for (let f = 0; f < 60; f++) {
                const prevY = rot.y;
                rotator.step({ rotation: rot, hand: { detected: false, x: 0, y: 0 }, active: true, spinSpeed: 0, dt });
                assert.ok(Math.abs(rot.y - prevY) / dt <= 2.65, 'release coast must stay gentle');
            }
            assert.ok(rot.y >= afterSwipeY - 1e-9, `hand removal snapped back: ${afterSwipeY} -> ${rot.y}`);
            assert.ok(rot.y > beforeReentryY + 1.2, 'swipe + velvet settle must turn meaningfully');
        }
        assert.ok(rot.y > Math.PI * 2, `expected >360 deg (2π) cumulative rotation, got ${rot.y}`);
    }
});
