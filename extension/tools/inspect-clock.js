#!/usr/bin/env gjs -m
/**
 * 打印时钟的中间变量：角度（弧度 / 角度制）和指针落点。
 * 不启动 GNOME Shell，直接调用 lib/clock.js 里的函数。
 *
 * 用法：
 *   gjs -m extension/tools/inspect-clock.js           # 当前时间
 *   gjs -m extension/tools/inspect-clock.js 03:00:00  # 指定时刻
 *
 * 例：03:00:00 应该看到时针 90°、分针 0°、秒针 0°。
 */

import System from 'system';

import {
    CLOCK_SIZE, TAU, computeHandAngles,
} from '../desktop-widget@local/lib/clock.js';

function usage() {
    printerr('用法: gjs -m extension/tools/inspect-clock.js [HH:MM[:SS]]');
    System.exit(1);
}

function parseTime(text) {
    const m = /^(\d{1,2}):(\d{2})(?::(\d{2}))?$/.exec(text);
    if (!m)
        usage();

    const [h, mi, s] = [Number(m[1]), Number(m[2]), Number(m[3] ?? 0)];
    if (h > 23 || mi > 59 || s > 59)
        usage();

    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate(), h, mi, s);
}

const date = System.programArgs.length > 0
    ? parseTime(System.programArgs[0])
    : new Date();

const angles = computeHandAngles(date);

const cx = CLOCK_SIZE / 2;
const cy = CLOCK_SIZE / 2;
const r = CLOCK_SIZE / 2 - 2;

const round2 = n => Math.round(n * 100) / 100;
const deg = rad => round2(((rad * 180 / Math.PI) % 360 + 360) % 360);
const tip = (angle, factor) => ({
    x: round2(cx + Math.sin(angle) * r * factor),
    y: round2(cy - Math.cos(angle) * r * factor),
});

print(`时刻        : ${date.toLocaleString()}`);
print(`弧度        : hour=${angles.hour}  minute=${angles.minute}  second=${angles.second}`);
print(`角度 (deg)  : hour=${deg(angles.hour)}  minute=${deg(angles.minute)}  second=${deg(angles.second)}`);
print(`指针端点    : hour=${JSON.stringify(tip(angles.hour, 0.48))}  ` +
    `minute=${JSON.stringify(tip(angles.minute, 0.70))}  ` +
    `second=${JSON.stringify(tip(angles.second, 0.80))}`);
print(`画布        : ${CLOCK_SIZE}x${CLOCK_SIZE}  圆心 (${cx}, ${cy})  半径 ${r}`);
print(`一圈        : TAU = ${TAU}`);
