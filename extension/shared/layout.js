/**
 * 桌面布局 / 桌面尺寸的读写与监听。
 *
 * layout.json 结构（坐标相对主显示器左上角）：
 * {
 *   "version": 1,
 *   "screen": {"w": 1920, "h": 1200},
 *   "components": {
 *     "desktop-widget": {"x": 1555, "y": 54, "w": 336, "h": 380},
 *     "quick-access":   {"x": 1214, "y": 50, "w": 336, "h": 380}
 *   }
 * }
 */

import Gio from 'gi://Gio';
import GLib from 'gi://GLib';

import {readJsonFile, writeJsonFile} from './storage.js';

export const LAYOUT_PATH = GLib.build_filenamev([
    GLib.get_user_config_dir(), 'desktop-widget', 'layout.json',
]);

export const SCREEN_PATH = GLib.build_filenamev([
    GLib.get_user_config_dir(), 'desktop-widget', 'screen.json',
]);

function emptyLayout() {
    return {version: 1, screen: null, components: {}};
}

export function readLayout() {
    const layout = readJsonFile(LAYOUT_PATH);
    if (!layout || typeof layout !== 'object' || Array.isArray(layout))
        return emptyLayout();
    if (!layout.components || typeof layout.components !== 'object')
        layout.components = {};
    return layout;
}

export function writeLayout(layout) {
    writeJsonFile(LAYOUT_PATH, layout);
}

/** 读某个组件的位置/尺寸；没有就返回 null。 */
export function readComponent(id) {
    const entry = readLayout().components[id];
    if (!entry || typeof entry !== 'object')
        return null;

    const out = {};
    for (const key of ['x', 'y', 'w', 'h']) {
        if (typeof entry[key] === 'number')
            out[key] = entry[key];
    }
    if (typeof entry.locked === 'boolean')
        out.locked = entry.locked;
    if (entry.style && typeof entry.style === 'object' && !Array.isArray(entry.style))
        out.style = {...entry.style};
    return out;
}

/** 只更新某个组件的字段，其他组件原样保留。 */
export function updateComponent(id, patch) {
    const layout = readLayout();
    layout.components[id] = {...(layout.components[id] ?? {}), ...patch};
    writeLayout(layout);
    return layout.components[id];
}

/** 当前主显示器尺寸（weather 扩展写，网页/脚本读）。 */
export function readScreenSize() {
    const data = readJsonFile(SCREEN_PATH);
    if (!data || typeof data.w !== 'number' || typeof data.h !== 'number')
        return null;
    return {w: data.w, h: data.h};
}

export function writeScreenSize(w, h) {
    const cur = readScreenSize();
    if (cur && cur.w === w && cur.h === h)
        return;
    writeJsonFile(SCREEN_PATH, {w, h});
}

/** 监听 layout.json，文件变化后静默 interval 毫秒再回调。 */
export class LayoutWatcher {
    constructor(onChange, interval = 150) {
        this._onChange = onChange;
        this._interval = interval;
        this._timeoutId = 0;
        this._monitor = Gio.File.new_for_path(LAYOUT_PATH)
            .monitor_file(Gio.FileMonitorFlags.NONE, null);
        this._monitorId = this._monitor.connect('changed', () => this._schedule());
    }

    _schedule() {
        if (this._timeoutId)
            return;
        this._timeoutId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, this._interval, () => {
            this._timeoutId = 0;
            this._onChange();
            return GLib.SOURCE_REMOVE;
        });
    }

    destroy() {
        if (this._timeoutId) {
            GLib.source_remove(this._timeoutId);
            this._timeoutId = 0;
        }
        if (this._monitor && this._monitorId) {
            this._monitor.disconnect(this._monitorId);
            this._monitorId = 0;
        }
        if (this._monitor) {
            this._monitor.cancel();
            this._monitor = null;
        }
    }
}
