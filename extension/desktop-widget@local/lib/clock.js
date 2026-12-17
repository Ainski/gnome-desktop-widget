/**
 * 桌面时钟的绘制核心。
 *
 * 纯 Cairo，不 import St / Clutter —— 所以能脱离 GNOME Shell 单独渲染成 PNG 测试
 * （见 extension/tools/preview-clock.js）。
 *
 * 角度约定：0 表示 12 点方向，顺时针为正，单位弧度。
 * 在 Cairo 的坐标里（x 向右、y 向下）把角度换成落点：
 *   x = cx + sin(angle) * len
 *   y = cy - cos(angle) * len
 */

import Cairo from 'cairo';

import {COLORS} from './shared/theme.js';

export const CLOCK_SIZE = 190;
export const TAU = Math.PI * 2;

const FACE_COLOR = COLORS.clockFace;
const RING_COLOR = COLORS.clockRing;
const TICK_COLOR = COLORS.clockTick;
const HAND_COLOR = COLORS.clockHand;
const SECOND_COLOR = COLORS.second;

/**
 * 算出三根针此刻的角度。
 *
 * @param {Date} date 要显示的时刻
 * @returns {{hour: number, minute: number, second: number}}
 *          弧度，0 = 12 点方向，顺时针
 */
export function computeHandAngles(date) {
    const second = date.getSeconds() * TAU / 60;
    const minute = date.getMinutes() * TAU / 60 + second / 60;
    const hour = date.getHours() % 12 * TAU / 12 + minute / 12;
    return {
        hour,
        minute,
        second,
    };
}

/** 把 [r, g, b, a] 数组设成当前绘图颜色。 */
function setColor(ctx, [r, g, b, a]) {
    ctx.setSourceRGBA(r, g, b, a);
}

/**
 * 把一个时钟画进 Cairo 上下文。
 *
 * @param {Cairo.Context} ctx 目标上下文
 * @param {number} size       画布边长（像素）
 * @param {Date} date         要显示的时刻
 * @param {{face?:number[],ring?:number[],tick?:number[],hand?:number[],second?:number[]}} [colors]
 *        每个颜色都是 [r, g, b, a]；不传就用公共主题色
 */
export function drawClock(ctx, size, date, colors = {}) {
    const palette = {
        face: colors.face ?? FACE_COLOR,
        ring: colors.ring ?? RING_COLOR,
        tick: colors.tick ?? TICK_COLOR,
        hand: colors.hand ?? HAND_COLOR,
        second: colors.second ?? SECOND_COLOR,
    };
    const cx = size / 2;
    const cy = size / 2;
    const r = size / 2 - 2;

    // 圆形底盘：先填一层半透明深色，再描一圈青色细边
    ctx.save();
    ctx.arc(cx, cy, r, 0, TAU);
    setColor(ctx, palette.face);
    ctx.fill();
    ctx.restore();

    ctx.save();
    ctx.arc(cx, cy, r, 0, TAU);
    setColor(ctx, palette.ring);
    ctx.setLineWidth(1);
    ctx.stroke();
    ctx.restore();

    // 60 根刻度，每 5 分钟一根长刻度
    for (let i = 0; i < 60; i++) {
        const angle = i * TAU / 60;
        const major = i % 5 === 0;
        const inner = r - (major ? 14 : 7);
        const outer = r - 5;
        ctx.moveTo(cx + Math.sin(angle) * inner, cy - Math.cos(angle) * inner);
        ctx.lineTo(cx + Math.sin(angle) * outer, cy - Math.cos(angle) * outer);
        setColor(ctx, palette.tick);
        ctx.setLineWidth(major ? 1.6 : 1);
        ctx.stroke();
    }

    // 三根针：hour / minute / second 的角度由 computeHandAngles 决定
    const angles = computeHandAngles(date);
    const hands = [
        {angle: angles.hour, length: r * 0.48, width: 5.0, tail: 0.10, color: palette.hand},
        {angle: angles.minute, length: r * 0.70, width: 3.0, tail: 0.12, color: palette.hand},
        {angle: angles.second, length: r * 0.80, width: 1.5, tail: 0.18, color: palette.second},
    ];

    for (const hand of hands) {
        const sin = Math.sin(hand.angle);
        const cos = Math.cos(hand.angle);
        // 针尾越过圆心一小段，看起来更像真表针
        ctx.moveTo(cx - sin * r * hand.tail, cy + cos * r * hand.tail);
        ctx.lineTo(cx + sin * hand.length, cy - cos * hand.length);
        setColor(ctx, hand.color);
        ctx.setLineWidth(hand.width);
        ctx.setLineCap(Cairo.LineCap.ROUND);
        ctx.stroke();
    }

    // 中心圆点
    ctx.arc(cx, cy, 3.5, 0, TAU);
    setColor(ctx, palette.second);
    ctx.fill();
}
