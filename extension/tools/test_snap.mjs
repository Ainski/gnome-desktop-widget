import { snapRect, isNear } from "../shared/snap.js";
import assert from "node:assert/strict";

const bounds = { x: 0, y: 0, w: 2560, h: 1440 };
const targetA = { x: 100, y: 100, w: 400, h: 300 };
const options = { threshold: 20, enabled: true };

const cases = [
    {
        name: "far",
        rect: { x: 700, y: 700, w: 300, h: 200 },
        expected: { x: 700, y: 700, w: 300, h: 200 },
        snapped: { x: false, y: false },
        guidesEmpty: true,
    },
    {
        name: "near",
        rect: { x: 115, y: 115, w: 300, h: 200 },
        expected: { x: 100, y: 100, w: 300, h: 200 },
        snapped: { x: true, y: true },
        guidesEmpty: false,
    },
    {
        name: "out-of-bounds",
        rect: { x: -30, y: 1300, w: 300, h: 200 },
        expected: { x: 0, y: 1240, w: 300, h: 200 },
        snapped: { x: false, y: false },
        guidesEmpty: true,
    },
];

for (const testCase of cases) {
    const result = snapRect({
        mode: "move",
        rect: testCase.rect,
        bounds,
        targets: [targetA],
        options,
    });

    assert.deepEqual(result.rect, testCase.expected, `${testCase.name}: rect`);
    assert.deepEqual(result.snapped, testCase.snapped, `${testCase.name}: snapped`);
    if (testCase.guidesEmpty)
        assert.equal(result.guides.length, 0, `${testCase.name}: guides`);
}

const stateCases = [
    { expected: "outside-left", rect: { x: -5, y: 200, w: 100, h: 100 } },
    { expected: "outside-right", rect: { x: 505, y: 200, w: 100, h: 100 } },
    { expected: "outside-up", rect: { x: 200, y: -5, w: 100, h: 100 } },
    { expected: "outside-down", rect: { x: 200, y: 405, w: 100, h: 100 } },
    { expected: "inside-left", rect: { x: 105, y: 200, w: 100, h: 100 } },
    { expected: "inside-right", rect: { x: 395, y: 200, w: 100, h: 100 } },
    { expected: "inside-up", rect: { x: 200, y: 105, w: 100, h: 100 } },
    { expected: "inside-down", rect: { x: 200, y: 295, w: 100, h: 100 } },
];

for (const testCase of stateCases) {
    assert.equal(
        isNear(testCase.rect, targetA, 20),
        testCase.expected,
        `state: ${testCase.expected}`,
    );
}

assert.equal(
    isNear({ x: 700, y: 700, w: 300, h: 200 }, targetA, 20),
    null,
    "far: state",
);

console.log(`ok: ${cases.length} snap cases, ${stateCases.length} states`);
