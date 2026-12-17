/**
 * 公共主题色（JS 侧）。
 *
 * CSS 侧的对应色在 shared/theme.css；两边的值要保持一致。
 * JS 里主要给 Cairo 用，所以数组是 [r, g, b, a]。
 */

export const COLORS = {
    panel: 'rgba(8, 12, 20, 0.34)',
    panelStrong: 'rgba(10, 14, 22, 0.58)',
    border: 'rgba(120, 200, 255, 0.28)',
    borderStrong: 'rgba(120, 200, 255, 0.26)',
    borderSoft: 'rgba(120, 200, 255, 0.18)',
    accent: '#7fd4ff',
    text: '#e8f4ff',
    textStrong: '#eaf6ff',
    textMuted: '#7d94ab',
    error: '#ff8a8a',
    hover: 'rgba(127, 212, 255, 0.16)',
    active: 'rgba(127, 212, 255, 0.26)',

    // Cairo 颜色（[r, g, b, a]）
    clockFace: [0.024, 0.055, 0.102, 0.42],
    clockRing: [0.471, 0.784, 1.0, 0.40],
    clockTick: [0.561, 0.839, 1.0, 1.0],
    clockHand: [0.918, 0.965, 1.0, 1.0],
    second: [1.0, 0.302, 0.427, 1.0],
};

/** 表盘颜色各部分的默认透明度（网页属性只改色相，透明度沿用主题） */
export const CLOCK_ALPHAS = {
    face: 0.42,
    ring: 0.40,
    tick: 1.0,
    hand: 1.0,
    second: 1.0,
};
