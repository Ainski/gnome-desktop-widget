/**
 * 坐标小工具。
 */

/**
 * 把 (x, y) 夹进 bounds 里，并留出 margin 边距。
 *
 * @param {number} x
 * @param {number} y
 * @param {number} width  被放置对象的宽
 * @param {number} height 被放置对象的高
 * @param {{x:number, y:number, w:number, h:number}} bounds
 * @param {number} [margin]
 * @returns {{x:number, y:number}}
 */
export function clampToBounds(x, y, width, height, bounds, margin = 0) {
    return {
        x: Math.round(Math.min(
            Math.max(x, bounds.x + margin),
            bounds.x + bounds.w - width - margin)),
        y: Math.round(Math.min(
            Math.max(y, bounds.y + margin),
            bounds.y + bounds.h - height - margin)),
    };
}
