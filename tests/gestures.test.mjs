import test from 'node:test';
import assert from 'node:assert/strict';
import { STATE } from '../src/config.js?v=12';
import { classifyGesture, createGestureTracker, triggerPinchPhotoAction } from '../src/core/gestures.js?v=12';
import { photoItems } from '../src/scene/photos.js?v=12';

function makeHand({ scale = 1, fingersUp = [false, false, false, false], pinchRatio = 0.9, vSpreadRatio = 0.2, backOfHand = false }) {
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

test('open palm works at near/far distances and back-of-hand stays open', () => {
    assert.equal(classifyGesture(makeHand({ scale: 1.4, fingersUp: [true, true, true, true] })).gesture, 'open');
    assert.equal(classifyGesture(makeHand({ scale: 0.4, fingersUp: [true, true, true, true] })).gesture, 'open');
    assert.equal(classifyGesture(makeHand({ scale: 1.0, fingersUp: [true, true, true, true], backOfHand: true })).gesture, 'open');
});

test('tight 4-finger fist is fist, while relaxed slow pinch stays pinch', () => {
    assert.equal(classifyGesture(makeHand({ fingersUp: [false, false, false, false], pinchRatio: 0.18 })).gesture, 'fist');
    assert.equal(classifyGesture(makeHand({ fingersUp: [false, false, true, false], pinchRatio: 0.38 })).gesture, 'pinch');
});

test('v-sign triggers exclusive greetings overlay', () => {
    assert.equal(classifyGesture(makeHand({ fingersUp: [true, true, false, false], vSpreadRatio: 0.55 })).gesture, 'vsign');
});

test('pinch-hold views Photo 1, release returns to GALAXY, next pinch views Photo 2, and wraps back to Photo 1', () => {
    photoItems.length = 0;
    photoItems.push({ id: 'p1', title: '1' }, { id: 'p2', title: '2' }, { id: 'p3', title: '3' });
    STATE.mode = 'GALAXY'; STATE.targetExpansion = 1; STATE.activePhotoIndex = 0; STATE.hasFocusedPhoto = false; STATE.introRunning = false;
    const tracker = createGestureTracker(STATE);
    let t = 1000;
    const feed = (ratios, fingersUp = [true, true, true, true]) => {
        for (const r of ratios) { t += 35; tracker.step(classifyGesture(makeHand({ fingersUp, pinchRatio: r })), t); }
    };

    feed([0.85, 0.68, 0.54, 0.45, 0.40, 0.38, 0.36, 0.36, 0.36]);
    assert.equal(STATE.mode, 'MEMORY'); assert.equal(STATE.activePhotoIndex, 0);
    feed([0.44, 0.54, 0.62, 0.68, 0.72]);
    assert.equal(STATE.mode, 'GALAXY');
    t += 300; feed([0.55, 0.46, 0.40, 0.38, 0.37], [false, true, true, false]);
    assert.equal(STATE.mode, 'MEMORY'); assert.equal(STATE.activePhotoIndex, 1);
    feed([0.48, 0.58, 0.66, 0.70]);
    assert.equal(STATE.mode, 'GALAXY');
    t += 300; feed([0.50, 0.41, 0.38, 0.37]);
    assert.equal(STATE.mode, 'MEMORY'); assert.equal(STATE.activePhotoIndex, 2);
    feed([0.52, 0.62, 0.70, 0.75]);
    assert.equal(STATE.mode, 'GALAXY');
    t += 300; feed([0.48, 0.40, 0.37, 0.36]);
    assert.equal(STATE.mode, 'MEMORY'); assert.equal(STATE.activePhotoIndex, 0);
    photoItems.length = 0;
});

test('triggerPinchPhotoAction cycles and wraps back to first photo', () => {
    photoItems.length = 0;
    photoItems.push({ id: 'p1', title: '1' }, { id: 'p2', title: '2' });
    STATE.mode = 'TREE'; STATE.activePhotoIndex = 0; STATE.hasFocusedPhoto = false;
    assert.equal(triggerPinchPhotoAction(STATE), 'entered'); assert.equal(STATE.activePhotoIndex, 0);
    assert.equal(triggerPinchPhotoAction(STATE), 'next'); assert.equal(STATE.activePhotoIndex, 1);
    assert.equal(triggerPinchPhotoAction(STATE), 'next'); assert.equal(STATE.activePhotoIndex, 0);
    photoItems.length = 0;
});
