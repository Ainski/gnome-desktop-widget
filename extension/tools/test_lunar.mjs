import { festivalLabel, lunarCellLabel, lunarFullLabel } from "../shared/lunar.js";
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

const festivalCases = [
    ["2026-01-01", "元旦"],
    ["2026-02-16", "除夕"],
    ["2026-02-17", "春节"],
    ["2026-03-03", "元宵"],
    ["2026-04-05", "清明"],
    ["2025-04-04", "清明"],
    ["2025-04-05", ""],
    ["2026-05-01", "劳动节"],
    ["2026-06-01", "儿童节"],
    ["2026-06-19", "端午"],
    ["2026-08-19", "七夕"],
    ["2026-09-25", "中秋"],
    ["2026-10-01", "国庆节"],
    ["2026-10-18", "重阳"],
    ["2026-12-22", "冬至"],
    ["2027-01-15", "腊八"],
    ["2025-07-25", ""],
    ["2021-12-21", "冬至"],
    ["2020-10-01", "国庆节·中秋"],
];

for (const [key, expected] of festivalCases) {
    const date = new Date(`${key}T00:00:00`);
    assert.equal(festivalLabel(date), expected, `${key}: festival`);
}

console.log(`ok: ${cases.length} lunar cases, ${festivalCases.length} festival cases`);
