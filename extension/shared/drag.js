/**
 * 鼠标拖动 helper。
 *
 * 用法：
 *   const drag = new DragHelper(moveActor, {
 *       dragActor: headerBox,      // 不传就整个 moveActor 可拖
 *       onDrop: (x, y) => { ... }, // 松手时回调 actor 的最终位置
 *   });
 *   drag.enable();
 *   ...
 *   drag.destroy();
 */

import Clutter from 'gi://Clutter';

export class DragHelper {
    /**
     * @param {Clutter.Actor} moveActor 被移动的 actor
     * @param {object} [options]
     * @param {Clutter.Actor} [options.dragActor] 接收鼠标事件的 actor（默认同 moveActor）
     * @param {(x:number, y:number) => void} [options.onDrop]
     */
    constructor(moveActor, options = {}) {
        this._moveActor = moveActor;
        this._dragActor = options.dragActor ?? moveActor;
        this._onDrop = options.onDrop ?? null;
        this._drag = null;
        this._signalIds = [];

        // 不设 reactive，dragActor 收不到鼠标事件
        this._dragActor.reactive = true;
    }

    /** 开始监听鼠标；重复调用不会重复连接。 */
    enable() {
        if (this._signalIds.length > 0)
            return;

        this._signalIds.push(
            this._dragActor.connect('button-press-event',
                (_actor, event) => this._onPress(event)),
            this._dragActor.connect('motion-event',
                (_actor, event) => this._onMotion(event)),
            this._dragActor.connect('button-release-event',
                () => this._onRelease()),
        );
    }

    /** 暂时断开鼠标信号；之后还可以重新 enable()。 */
    disable() {
        for (const id of this._signalIds)
            this._dragActor.disconnect(id);
        this._signalIds = [];
        this._drag = null;
    }

    /** 断开鼠标信号。 */
    destroy() {
        this.disable();
    }

    _onPress(event) {
        if (event.get_button() !== 1)
            return Clutter.EVENT_PROPAGATE;

        const [stageX, stageY] = event.get_coords();
        const [x, y] = this._moveActor.get_position();
        this._drag = {stageX, stageY, x, y};
        return Clutter.EVENT_STOP;
    }

    _onMotion(event) {
        if (!this._drag)
            return Clutter.EVENT_PROPAGATE;

        const [stageX, stageY] = event.get_coords();
        this._moveActor.set_position(
            Math.round(this._drag.x + stageX - this._drag.stageX),
            Math.round(this._drag.y + stageY - this._drag.stageY));
        return Clutter.EVENT_STOP;
    }

    _onRelease() {
        if (!this._drag)
            return Clutter.EVENT_PROPAGATE;

        this._drag = null;
        const [x, y] = this._moveActor.get_position();
        this._onDrop?.(x, y);
        return Clutter.EVENT_STOP;
    }
}
