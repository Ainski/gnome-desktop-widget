import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {readLayout} from './layout.js';
import {snapRect} from './snap.js';

const THRESHOLD = 20;

const COMPONENT_UUIDS = {
    'desktop-widget': 'desktop-widget@local',
    'quick-access': 'quick-access@local',
    'schedule': 'schedule@local',
};

/**
 * 桌面挂件松手后的吸附入口。
 * 传入的是 stage 坐标；targets 从 layout.json 读取，只取当前仍处于激活状态的挂件。
 */
export function snapComponentDrop(componentId, stageX, stageY, width, height, margin = 0) {
    const mon = Main.layoutManager.primaryMonitor;
    if (!mon)
        return null;

    const layout = readLayout();
    const targets = [];

    for (const id of Object.keys(layout.components)) {
        if (id === componentId)
            continue;

        const uuid = COMPONENT_UUIDS[id];
        if (uuid) {
            const extension = Main.extensionManager.lookup(uuid);
            if (!extension || !extension.stateObj)
                continue;
        }

        const entry = layout.components[id];
        if (!entry
            || typeof entry.x !== 'number' || typeof entry.y !== 'number'
            || typeof entry.w !== 'number' || typeof entry.h !== 'number')
            continue;

        targets.push({
            id: id,
            x: entry.x,
            y: entry.y,
            w: entry.w,
            h: entry.h,
        });
    }

    const rect = {
        x: stageX - mon.x,
        y: stageY - mon.y,
        w: width,
        h: height,
    };
    const bounds = {
        x: margin,
        y: margin,
        w: mon.width - margin * 2,
        h: mon.height - margin * 2,
    };

    const result = snapRect({
        mode: 'move',
        rect: rect,
        bounds: bounds,
        targets: targets,
        options: {
            threshold: THRESHOLD,
            enabled: true,
        },
    });

    return {
        x: mon.x + result.rect.x,
        y: mon.y + result.rect.y,
        rect: result.rect,
        snapped: result.snapped,
    };
}
