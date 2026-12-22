import { lunarCellLabel, lunarFullLabel } from "../shared/lunar.js";
import assert from "node:assert/strict";

const cases = [
    ["2026-12-22", "十四", "十一月十四"],
    ["2026-02-17", "正月", "正月初一"],
    ["2025-07-25", "闰六月", "闰六月初一"],
    ["2025-01-28", "廿九", "腊月廿九"],
];

for (const [key, cell, full] of cases) {
    const date = new Date(`${key}T00:00:00`);
    assert.equal(lunarCellLabel(date), cell, `${key}: cell`);
    assert.equal(lunarFullLabel(date), full, `${key}: full`);
}

console.log(`ok: ${cases.length} lunar cases`);
