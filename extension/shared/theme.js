/**
 * 公共主题色（JS 侧）。
 *
 * CSS 侧的对应色在 shared/theme.css；两边的值要保持一致。
 * JS 里主要给 Cairo 用，所以数组是 [r, g, b, a]。
 */

export const COLORS = {
    panel: 'rgba(23, 16, 12, 0.34)',
    panelStrong: 'rgba(26, 18, 13, 0.58)',
    border: 'rgba(255, 180, 92, 0.28)',
    borderStrong: 'rgba(255, 180, 92, 0.26)',
    borderSoft: 'rgba(255, 180, 92, 0.18)',
    accent: '#ffb45c',
    text: '#fff1df',
    textStrong: '#fff6e8',
    textMuted: '#b08e70',
    error: '#ff8a7a',
    hover: 'rgba(255, 180, 92, 0.16)',
    active: 'rgba(255, 180, 92, 0.26)',

    // Cairo 颜色（[r, g, b, a]）
    clockFace: [0.09, 0.063, 0.047, 0.42],
    clockRing: [1.0, 0.706, 0.361, 0.40],
    clockTick: [1.0, 0.816, 0.541, 1.0],
    clockHand: [1.0, 0.965, 0.91, 1.0],
    second: [1.0, 0.420, 0.290, 1.0],
};

/** 表盘颜色各部分的默认透明度（网页属性只改色相，透明度沿用主题） */
export const CLOCK_ALPHAS = {
    face: 0.42,
    ring: 0.40,
    tick: 1.0,
    hand: 1.0,
    second: 1.0,
};
