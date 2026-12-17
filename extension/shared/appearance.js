/**
 * 组件窗口的外观辅助。
 *
 * layout.json 里的 style 字段（可选）：
 *   bg / bgAlpha / border / borderAlpha / borderWidth / radius / opacity
 *   text / accent（quick-access）/ clock*（desktop-widget 的表盘）
 * 这里把缺省值留给 theme.css 和 theme.js；只有显式提供才覆盖。
 */

import {COLORS, CLOCK_ALPHAS} from './theme.js';

/** '#rrggbb' -> [r, g, b]（0-255）；格式不对返回 null。 */
export function hexToRgb(hex) {
    const m = /^#?([0-9a-f]{6})$/i.exec(String(hex ?? '').trim());
    if (!m)
        return null;
    const n = parseInt(m[1], 16);
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

/** '#rrggbb' + alpha -> CSS rgba() 字符串。 */
export function cssRgba(hex, alpha = 1) {
    const rgb = hexToRgb(hex);
    if (!rgb)
        return 'transparent';
    return `rgba(${rgb[0]}, ${rgb[1]}, ${rgb[2]}, ${alpha})`;
}

/** '#rrggbb' + alpha -> Cairo 用 [r, g, b, a]。 */
export function rgbaArray(hex, alpha = 1) {
    const rgb = hexToRgb(hex);
    if (!rgb)
        return null;
    return [rgb[0] / 255, rgb[1] / 255, rgb[2] / 255, alpha];
}

/**
 * 把面板的通用外观写到 actor 的 inline style。
 * 没有提供的字段不会覆盖 theme.css 里的默认值；文字颜色和透明度总会设置。
 */
export function applyPanelStyle(actor, style = {}, defaultText = COLORS.text) {
    const s = style ?? {};
    const parts = [];
    if (typeof s.bg === 'string')
        parts.push(`background-color: ${cssRgba(s.bg, s.bgAlpha ?? 1)};`);
    if (typeof s.border === 'string')
        parts.push(`border-color: ${cssRgba(s.border, s.borderAlpha ?? 1)};`);
    if (Number.isFinite(s.borderWidth))
        parts.push(`border-width: ${Math.round(s.borderWidth)}px;`);
    if (Number.isFinite(s.radius))
        parts.push(`border-radius: ${Math.round(s.radius)}px;`);
    parts.push(`color: ${s.text ?? defaultText};`);

    actor.set_style(parts.join(' '));
    if (Number.isFinite(s.opacity))
        actor.set_opacity(Math.round(Math.max(0, Math.min(1, s.opacity)) * 255));
    else
        actor.set_opacity(255);
}

/** 从 style 里的 clock* 字段得到 Cairo 颜色；没提供的部分用公共主题色。 */
export function clockColorsFromStyle(style = {}) {
    const s = style ?? {};
    const pick = (key, fallback, alpha) => {
        if (typeof s[key] !== 'string')
            return fallback;
        return rgbaArray(s[key], CLOCK_ALPHAS[alpha]) ?? fallback;
    };
    return {
        face: pick('clockFace', COLORS.clockFace, 'face'),
        ring: pick('clockRing', COLORS.clockRing, 'ring'),
        tick: pick('clockTick', COLORS.clockTick, 'tick'),
        hand: pick('clockHand', COLORS.clockHand, 'hand'),
        second: pick('clockSecond', COLORS.second, 'second'),
    };
}
