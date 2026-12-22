const DEFAULT_THRESHOLD = 20;

export const SnapState = Object.freeze({
    OUTSIDE_LEFT: "outside-left",
    OUTSIDE_RIGHT: "outside-right",
    OUTSIDE_UP: "outside-up",
    OUTSIDE_DOWN: "outside-down",
    INSIDE_LEFT: "inside-left",
    INSIDE_RIGHT: "inside-right",
    INSIDE_UP: "inside-up",
    INSIDE_DOWN: "inside-down",
});

/**
 * 两个矩形的 8 种边缘关系。
 * delta 是“把 rect 移动到目标边缘所需加上的位移”。
 */
function edgeCandidates(rect, target, threshold) {
    const rectRight = rect.x + rect.w;
    const rectBottom = rect.y + rect.h;
    const targetRight = target.x + target.w;
    const targetBottom = target.y + target.h;

    return [
        { state: SnapState.OUTSIDE_LEFT, axis: "x", delta: target.x - rectRight },
        { state: SnapState.OUTSIDE_RIGHT, axis: "x", delta: targetRight - rect.x },
        { state: SnapState.OUTSIDE_UP, axis: "y", delta: target.y - rectBottom },
        { state: SnapState.OUTSIDE_DOWN, axis: "y", delta: targetBottom - rect.y },
        { state: SnapState.INSIDE_LEFT, axis: "x", delta: target.x - rect.x },
        { state: SnapState.INSIDE_RIGHT, axis: "x", delta: targetRight - rectRight },
        { state: SnapState.INSIDE_UP, axis: "y", delta: target.y - rect.y },
        { state: SnapState.INSIDE_DOWN, axis: "y", delta: targetBottom - rectBottom },
    ].filter((candidate) => Math.abs(candidate.delta) <= threshold);
}

/**
 * 返回最近的一个 8 状态名称；都不在阈值内时返回 null。
 */
export function isNear(rect, target, threshold = DEFAULT_THRESHOLD) {
    const candidates = edgeCandidates(rect, target, threshold);
    if (candidates.length === 0)
        return null;

    let best = candidates[0];
    for (const candidate of candidates) {
        if (Math.abs(candidate.delta) < Math.abs(best.delta))
            best = candidate;
    }
    return best.state;
}

/**
 * 对已经判定为靠近的一个目标计算吸附位移。
 * state 是 isNear 返回的门；x/y 仍各自在阈值内取最近候选，
 * 这样角上的两个方向可以同时吸附。
 */
export function snapToTarget(rect, target, state, options = {}) {
    if (!state)
        return { dx: null, dy: null };

    const threshold = options.threshold ?? DEFAULT_THRESHOLD;
    const candidates = edgeCandidates(rect, target, threshold);
    let bestX = null;
    let bestY = null;

    for (const candidate of candidates) {
        if (candidate.axis === "x") {
            if (bestX === null || Math.abs(candidate.delta) < Math.abs(bestX.delta))
                bestX = candidate;
        } else if (bestY === null || Math.abs(candidate.delta) < Math.abs(bestY.delta)) {
            bestY = candidate;
        }
    }

    return {
        dx: bestX?.delta ?? null,
        dy: bestY?.delta ?? null,
    };
}

/**
 * 拖动结束后调用，计算最终矩形。不要在 pointermove 中逐帧调用。
 */
export function snapRect(input) {
    const rect = input.rect;
    const bounds = input.bounds;
    const options = input.options ?? {};
    const threshold = options.threshold ?? DEFAULT_THRESHOLD;
    const targets = Array.isArray(input.targets) ? input.targets : [];

    let bestDx = null;
    let bestDy = null;

    if (input.mode === "move" && options.enabled !== false) {
        for (const target of targets) {
            const state = isNear(rect, target, threshold);
            if (!state)
                continue;

            const { dx, dy } = snapToTarget(rect, target, state, options);
            if (dx !== null && (bestDx === null || Math.abs(dx) < Math.abs(bestDx)))
                bestDx = dx;
            if (dy !== null && (bestDy === null || Math.abs(dy) < Math.abs(bestDy)))
                bestDy = dy;
        }
    }

    let x = rect.x + (bestDx ?? 0);
    let y = rect.y + (bestDy ?? 0);

    if (bounds) {
        x = Math.min(Math.max(x, bounds.x), bounds.x + bounds.w - rect.w);
        y = Math.min(Math.max(y, bounds.y), bounds.y + bounds.h - rect.h);
    }

    return {
        rect: { x, y, w: rect.w, h: rect.h },
        snapped: { x: bestDx !== null, y: bestDy !== null },
        guides: [],
    };
}
