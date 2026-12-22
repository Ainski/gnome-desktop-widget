/**
 * DesktopWindow —— 可拖动的桌面挂件「窗口」。
 *
 * 组合了公共的 DragHelper、layout 读写和边界夹取。
 * 每个组件在 ~/.config/desktop-widget/layout.json 里有一条记录：
 *   { x, y, w, h }，坐标相对主显示器左上角。
 *
 * 调用协议：
 *   const win = new DesktopWindow(actor, 'desktop-widget');
 *   win.enable();
 *   win.readGeometry();  // {x?,y?,w?,h?} | null
 *   win.clamp(x, y);     // 绝对 stage 坐标夹到主屏内
 *   win.destroy();
 */

import * as Main from 'resource:///org/gnome/shell/ui/main.js';

import {DragHelper} from './drag.js';
import {clampToBounds} from './geometry.js';
import {readComponent, updateComponent} from './layout.js';
import {snapComponentDrop} from './snap-layout.js';

export class DesktopWindow {
    /**
     * @param {Clutter.Actor} actor
     * @param {string} componentId 例如 'desktop-widget'
     */
    constructor(actor, componentId) {
        this._actor = actor;
        this._componentId = componentId;
        this._locked = false;
        this._drag = new DragHelper(actor, {
            onDrop: (x, y) => this._onDrop(x, y),
        });
    }

    enable() {
        this.setLocked(this._locked);
    }

    /** 锁定 / 解锁拖动。 */
    setLocked(locked) {
        this._locked = !!locked;
        if (this._locked)
            this._drag.disable();
        else
            this._drag.enable();
    }

    destroy() {
        this._drag.destroy();
    }

    /** 读 layout 里的位置/尺寸；没有就返回 null。 */
    readGeometry() {
        return readComponent(this._componentId);
    }

    /** 把绝对 stage 坐标夹到主屏内。 */
    clamp(x, y) {
        const mon = Main.layoutManager.primaryMonitor;
        if (!mon)
            return {x: Math.round(x), y: Math.round(y)};

        return clampToBounds(
            x, y, this._actor.get_width(), this._actor.get_height(),
            {x: mon.x, y: mon.y, w: mon.width, h: mon.height});
    }

    /** 松手：先做一次吸附/夹取，再把相对主屏的 x/y 写回 layout.json。 */
    _onDrop(x, y) {
        if (this._locked)
            return;

        const mon = Main.layoutManager.primaryMonitor;
        const snapped = snapComponentDrop(
            this._componentId, x, y,
            this._actor.get_width(), this._actor.get_height());
        if (!mon || !snapped)
            return;

        this._actor.set_position(snapped.x, snapped.y);
        updateComponent(this._componentId, {
            x: snapped.rect.x,
            y: snapped.rect.y,
            w: this._actor.get_width(),
            h: this._actor.get_height(),
        });
    }
}
