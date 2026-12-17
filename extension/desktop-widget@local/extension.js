/**
 * Desktop Widget —— 自写的桌面时钟 + 天气挂件
 *
 * 结构：
 *   - 挂载点：Main.layoutManager._backgroundGroup（桌面背景层，普通窗口会盖住它）
 *   - 时钟：St.DrawingArea + Cairo，每秒 queue_repaint() 重画一次
 *   - 天气：每 10 分钟异步跑一次 weather.sh --json，把结果排成 4×2 表格
 *   - 位置/尺寸：读 ~/.config/desktop-widget/layout.json 的 desktop-widget 条目；
 *     没有时放主显示器右上角 (0.985, 0.045)，尺寸 336×380
 *
 * 为什么挂到 _backgroundGroup：
 *   GNOME Wayland 没有公开的「桌面层」API，桌面就是壁纸那一层。
 *   想放一个不属于任何窗口的东西，只能把 actor 塞进背景层。
 */

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {CLOCK_SIZE, drawClock} from './lib/clock.js';
import {applyPanelStyle, clockColorsFromStyle} from './lib/shared/appearance.js';
import {createDebug} from './lib/shared/debug.js';
import {clampToBounds} from './lib/shared/geometry.js';
import {LayoutWatcher, writeScreenSize} from './lib/shared/layout.js';
import {projectPath} from './lib/shared/paths.js';
import {COLORS} from './lib/shared/theme.js';
import {weatherRows} from './lib/weather.js';
import {DesktopWindow} from './lib/shared/window.js';

const debug = createDebug('[desktop-widget]');

Gio._promisify(Gio.Subprocess.prototype, 'communicate_utf8_async');

/** 挂件右上角在屏幕上的相对位置 */
const REL_X = 0.985;
const REL_Y = 0.045;

/** 天气刷新间隔：10 分钟 */
const WEATHER_INTERVAL_MS = 10 * 60 * 1000;

/** 天气表格列数 */
const WEATHER_COLS = 2;

/**
 * 面板默认尺寸（像素）；实际尺寸可由 layout.json 覆盖，最小 MIN_W × MIN_H。
 * 内容区 = 302 × 354；里 = 时钟 190 + 间距 10 + 天气表格（实测 preferredHeight 150）。
 */
const PANEL_W = 336;
const PANEL_H = 380;

/** 布局允许的最小尺寸；网页编辑器用同一组值 */
const MIN_W = 260;
const MIN_H = 380;

/** 天气表格列间距 + hover 像素级滚动节奏 */
const WEATHER_COL_SPACING = 8;
const MARQUEE_INTERVAL_MS = 30;
const MARQUEE_STEP_PX = 2;
const MARQUEE_PAUSE_TICKS = 10;

/** 天气数据脚本（项目里的 weather.sh，由 paths.json 定位） */
const WEATHER_SCRIPT = projectPath('weather.sh');

export default class DesktopWidgetExtension extends Extension {
    enable() {
        this._box = null;
        this._clockArea = null;
        this._weatherGrid = null;
        this._weatherLayout = null;
        this._window = null;
        this._tickId = 0;
        this._weatherId = 0;
        this._weatherCancellable = null;
        this._monitorsId = 0;
        this._startupId = 0;
        this._layoutWatcher = null;
        this._style = {};
        this._clockColors = null;
        this._marquees = new Map();
        this._lastGridWidth = 0;

        // 样式表由 GNOME Shell 自动加载（Shell 会加载扩展目录下的 stylesheet.css），
        // 这里不要再手动 load_stylesheet，否则同一份 CSS 会被注册多次，热重载后旧规则残留。
        debug('enable');

        // 登录过程中 shell 还没布局完，等 startup-complete 再挂 actor
        if (Main.layoutManager._startingUp) {
            this._startupId = Main.layoutManager.connect('startup-complete', () => {
                this._startupId = 0;
                this._setup();
            });
        } else {
            this._setup();
        }
    }

    _setup() {
        if (this._box)
            return;

        this._box = new St.BoxLayout({
            vertical: true,
            style_class: 'dw-panel theme-panel theme',
        });

        // ---- 时钟：DrawingArea 的 repaint 信号里自己用 Cairo 画
        this._clockArea = new St.DrawingArea({
            width: CLOCK_SIZE,
            height: CLOCK_SIZE,
            x_align: Clutter.ActorAlign.CENTER,
        });
        this._clockArea.connect('repaint', area => this._drawClock(area));
        this._box.add_child(this._clockArea);

        // ---- 天气：weather.sh --json 的结果排成 2 列表格
        this._weatherLayout = new Clutter.GridLayout({
            column_spacing: WEATHER_COL_SPACING,
            row_spacing: 4,
            column_homogeneous: true,
        });
        this._weatherGrid = new St.Widget({
            layout_manager: this._weatherLayout,
            style_class: 'dw-weather-grid theme-divider',
            x_expand: true,
            x_align: Clutter.ActorAlign.FILL,
        });
        this._weatherLayout.hookup_style(this._weatherGrid);
        this._box.add_child(this._weatherGrid);

        // 挂到桌面背景层
        Main.layoutManager._backgroundGroup.add_child(this._box);

        // 可拖动窗口：位置/尺寸读 layout.json，拖动写回 layout.json
        this._window = new DesktopWindow(this._box, 'desktop-widget');
        this._window.enable();
        this._layoutWatcher = new LayoutWatcher(() => this._position());

        debug('setup', {PANEL_W, PANEL_H});

        this._position();
        this._monitorsId = Main.layoutManager.connect('monitors-changed',
            () => this._position());

        // 时钟每秒重画一次
        this._clockArea.queue_repaint();
        this._tickId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000, () => {
            this._clockArea?.queue_repaint();
            return GLib.SOURCE_CONTINUE;
        });

        // 天气先拉一次，之后每 10 分钟刷新
        this._refreshWeather();
        this._weatherId = GLib.timeout_add(
            GLib.PRIORITY_DEFAULT, WEATHER_INTERVAL_MS, () => {
                this._refreshWeather();
                return GLib.SOURCE_CONTINUE;
            });
    }

    /** repaint 回调：拿到 Cairo 上下文后交给 lib/clock.js 去画。 */
    _drawClock(area) {
        const cr = area.get_context();
        try {
            drawClock(cr, CLOCK_SIZE, new Date(), this._clockColors ?? {});
        } finally {
            cr.$dispose();
        }
    }

    /**
     * 从 layout.json 摆面板：读 desktop-widget 的 x/y/w/h，没有就用默认值。
     * 网页布局编辑器和 Shell 内拖动都会改 layout.json，然后走这里生效。
     */
    _position() {
        if (!this._box)
            return;

        const mon = Main.layoutManager.primaryMonitor;
        writeScreenSize(mon.width, mon.height);

        const geo = this._window?.readGeometry() ?? {};
        this._style = geo.style ?? {};
        applyPanelStyle(this._box, this._style);
        this._clockColors = clockColorsFromStyle(this._style);
        this._applyTextColor();
        this._window?.setLocked(!!geo.locked);

        let w = Math.round(geo.w ?? PANEL_W);
        let h = Math.round(geo.h ?? PANEL_H);
        w = Math.max(MIN_W, Math.min(w, mon.width));
        h = Math.max(MIN_H, Math.min(h, mon.height));

        this._box.set_width(w);
        this._box.set_height(h);

        // 把表格宽度锁在面板内容区，避免长文本把列撑出面板导致截断
        const node = this._box.get_theme_node();
        const gridWidth = Math.max(0, w - node.get_horizontal_padding()
            - node.get_border_width(St.Side.LEFT) - node.get_border_width(St.Side.RIGHT));
        const widthChanged = this._lastGridWidth !== gridWidth;
        if (widthChanged) {
            this._stopAllMarquees(true);
            this._lastGridWidth = gridWidth;
        }
        this._weatherGrid.set_width(gridWidth);
        if (widthChanged)
            this._applyCellWidths();

        let relX;
        let relY;
        if (typeof geo.x === 'number' && typeof geo.y === 'number') {
            relX = geo.x;
            relY = geo.y;
        } else {
            relX = Math.round(mon.width * REL_X) - w;
            relY = Math.round(mon.height * REL_Y);
        }

        const pos = clampToBounds(mon.x + relX, mon.y + relY, w, h,
            {x: mon.x, y: mon.y, w: mon.width, h: mon.height});
        this._box.set_position(pos.x, pos.y);
        debug('position', {
            monitor: `${mon.width}x${mon.height}@${mon.x},${mon.y}`,
            x: pos.x, y: pos.y,
            relX: pos.x - mon.x, relY: pos.y - mon.y,
            w, h,
        });
    }

    /** 给天气表格设 inline 文字颜色；inline 优先级高于旧主题规则。 */
    _applyTextColor() {
        const color = this._style.text ?? COLORS.text;
        const children = this._weatherGrid?.get_children?.() ?? [];
        for (const child of children) {
            if (child.has_style_class_name?.('dw-cell')) {
                child.set_style(`color: ${color};`);
                continue;
            }
            const label = child.get_first_child?.();
            if (label?.has_style_class_name?.('dw-cell'))
                label.set_style(`color: ${color};`);
        }
    }

    /**
     * 异步跑 weather.sh --json，把结果排成表格。
     * 用 Gio.Subprocess 异步调用，避免 curl 的几秒等待卡住 Shell 主循环。
     */
    async _refreshWeather() {
        if (!this._weatherGrid)
            return;

        // 上一次还没回来就直接取消，避免慢请求回来覆盖新结果
        this._weatherCancellable?.cancel();
        const cancellable = new Gio.Cancellable();
        this._weatherCancellable = cancellable;
        debug('weather: refresh start');

        try {
            const proc = Gio.Subprocess.new(
                [WEATHER_SCRIPT, '--json'],
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
            const [stdout, stderr] = await proc.communicate_utf8_async(null, cancellable);

            if (cancellable.is_cancelled())
                return;

            const output = (stdout ?? '').trim();
            if (!proc.get_successful() || (stderr ?? '').trim() || !output) {
                if (stderr && stderr.trim())
                    console.warn(`desktop-widget: weather.sh stderr: ${stderr.trim()}`);
                debug('weather: failed', {
                    exit: proc.get_exit_status(),
                    stderr: (stderr ?? '').trim(),
                    stdoutLength: output.length,
                });
                this._renderWeatherError('天气获取失败');
                return;
            }

            let data;
            try {
                data = JSON.parse(output);
            } catch (e) {
                logError(e, 'desktop-widget: weather JSON 解析失败');
                this._renderWeatherError('天气数据格式错误');
                return;
            }

            if (!data?.ok) {
                this._renderWeatherError(data?.error ?? '天气获取失败');
                return;
            }

            this._renderWeather(data);
            debug('weather: ok', {name: data.name, temp: data.temp, bytes: output.length});
        } catch (e) {
            if (e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                return;
            logError(e, 'desktop-widget: 天气刷新失败');
            this._renderWeatherError('天气获取失败');
        }
    }

    /** 清掉旧表格，放一条跨多列的错误提示。 */
    _renderWeatherError(message) {
        if (!this._weatherGrid || !this._weatherLayout)
            return;

        this._stopAllMarquees(false);
        this._weatherGrid.destroy_all_children();
        const label = new St.Label({
            text: message,
            style_class: 'dw-error theme-error',
            style: `color: ${COLORS.error};`,
            x_align: Clutter.ActorAlign.CENTER,
            x_expand: true,
        });
        this._weatherLayout.attach(label, 0, 0, WEATHER_COLS, 1);
        this._weatherGrid.queue_relayout();
    }

    /** 把 weatherRows() 返回的字符串矩阵填进 GridLayout。 */
    _renderWeather(data) {
        if (!this._weatherGrid || !this._weatherLayout)
            return;

        const rows = weatherRows(data);
        this._stopAllMarquees(false);
        this._weatherGrid.destroy_all_children();
        const cellWidth = this._cellWidth();

        rows.forEach((row, rowIndex) => {
            row.forEach((cell, colIndex) => {
                // 外层裁切盒子：列宽固定，长文本在里面横向平移，不会撑开表格。
                const box = new St.BoxLayout({
                    style_class: 'dw-cell-box',
                    x_expand: true,
                    x_align: Clutter.ActorAlign.FILL,
                    clip_to_allocation: true,
                    reactive: true,
                });
                const label = new St.Label({
                    text: String(cell ?? ''),
                    style_class: 'dw-cell',
                    style: `color: ${this._style.text ?? COLORS.text};`,
                    x_align: Clutter.ActorAlign.START,
                    y_align: Clutter.ActorAlign.CENTER,
                });
                if (cellWidth > 0)
                    label.set_width(cellWidth);
                label.get_clutter_text().set_ellipsize(Pango.EllipsizeMode.END);
                label.get_clutter_text().set_line_alignment(Pango.Alignment.CENTER);
                box.add_child(label);
                this._attachMarquee(box, label);
                this._weatherLayout.attach(box, colIndex, rowIndex, 1, 1);
            });
        });

        this._weatherGrid.queue_relayout();
        const [, preferredHeight] = this._weatherGrid.get_preferred_height(-1);
        debug('weather: rendered', {rows: rows.length, preferredHeight});



    }

    /** 表格列宽：网格内容宽度扣掉列间距后均分。 */
    _cellWidth() {
        let gridWidth = this._lastGridWidth;
        if (!gridWidth)
            gridWidth = this._weatherGrid?.get_width?.() ?? 0;
        return Math.max(0, (gridWidth - WEATHER_COL_SPACING * (WEATHER_COLS - 1)) / WEATHER_COLS);
    }

    /** 面板内容宽度变化后，把每个单元格标签的静止宽度同步到新列宽。 */
    _applyCellWidths() {
        const width = this._cellWidth();
        if (width <= 0)
            return;
        for (const child of this._weatherGrid?.get_children?.() ?? []) {
            const label = child.get_first_child?.();
            if (label?.has_style_class_name?.('dw-cell'))
                label.set_width(width);
        }
    }

    /** 给单元格的外层裁切盒挂 hover 滚动（标签本身不滚动文字）。 */
    _attachMarquee(box, label) {
        box.connect('enter-event', () => {
            this._startMarquee(box, label);
            return Clutter.EVENT_PROPAGATE;
        });
        box.connect('leave-event', () => {
            this._stopMarquee(label);
            return Clutter.EVENT_PROPAGATE;
        });
    }

    /** 悬停时如果完整文字比列宽长，就把标签展开到自然宽度后平移。 */
    _startMarquee(box, label) {
        if (!this._marquees || this._marquees.has(label))
            return;

        const cellWidth = box.get_width();
        const clutterText = label.get_clutter_text();
        const natural = clutterText.get_preferred_width(-1)[1];
        const contentWidth = clutterText.get_width();
        const padding = label.get_theme_node().get_horizontal_padding();
        // 必须和内层 ClutterText 的实际可用宽度比；label/box 宽度包含 padding，
        // 用外框宽度会漏掉「只多 1px 但 Pango 已经省略」的真截断。
        if (!cellWidth || natural <= contentWidth + 0.5)
            return;

        label.set_width(natural + padding);
        clutterText.set_ellipsize(Pango.EllipsizeMode.NONE);
        clutterText.set_line_alignment(Pango.Alignment.LEFT);
        label.translation_x = 0;

        const state = {
            label,
            maxOffset: natural - contentWidth,
            offset: 0,
            direction: 1,
            pause: MARQUEE_PAUSE_TICKS,
            timerId: 0,
        };
        this._marquees.set(label, state);
        state.timerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, MARQUEE_INTERVAL_MS,
            () => this._marqueeTick(label, state));
    }

    _marqueeTick(label, state) {
        if (!this._marquees || this._marquees.get(label) !== state)
            return GLib.SOURCE_REMOVE;

        if (state.pause > 0) {
            state.pause--;
            return GLib.SOURCE_CONTINUE;
        }

        state.offset += state.direction * MARQUEE_STEP_PX;
        if (state.offset >= state.maxOffset) {
            state.offset = state.maxOffset;
            state.direction = -1;
            state.pause = MARQUEE_PAUSE_TICKS;
        } else if (state.offset <= 0) {
            state.offset = 0;
            state.direction = 1;
            state.pause = MARQUEE_PAUSE_TICKS;
        }

        // 颜色样式变化时 St 会把 line-align 重置回 CSS 的 center，发现被重置再校正。
        const clutterText = label.get_clutter_text();
        if (clutterText.get_ellipsize() !== Pango.EllipsizeMode.NONE)
            clutterText.set_ellipsize(Pango.EllipsizeMode.NONE);
        if (clutterText.get_line_alignment() !== Pango.Alignment.LEFT)
            clutterText.set_line_alignment(Pango.Alignment.LEFT);

        label.translation_x = -state.offset;
        return GLib.SOURCE_CONTINUE;
    }

    _stopMarquee(label, restore = true) {
        if (!this._marquees)
            return;
        const state = this._marquees.get(label);
        if (!state)
            return;
        if (state.timerId) {
            GLib.source_remove(state.timerId);
            state.timerId = 0;
        }
        this._marquees.delete(label);
        if (restore) {
            const width = this._cellWidth();
            label.translation_x = 0;
            if (width > 0)
                label.set_width(width);
            const clutterText = label.get_clutter_text();
            clutterText.set_ellipsize(Pango.EllipsizeMode.END);
            clutterText.set_line_alignment(Pango.Alignment.CENTER);
        }
    }

    _stopAllMarquees(restore = false) {
        if (!this._marquees)
            return;
        for (const label of [...this._marquees.keys()])
            this._stopMarquee(label, restore);
        this._marquees.clear();
    }

    disable() {
        debug('disable');
        if (this._startupId) {
            Main.layoutManager.disconnect(this._startupId);
            this._startupId = 0;
        }
        if (this._monitorsId) {
            Main.layoutManager.disconnect(this._monitorsId);
            this._monitorsId = 0;
        }
        if (this._tickId) {
            GLib.source_remove(this._tickId);
            this._tickId = 0;
        }
        if (this._weatherId) {
            GLib.source_remove(this._weatherId);
            this._weatherId = 0;
        }

        this._weatherCancellable?.cancel();
        this._weatherCancellable = null;
        this._stopAllMarquees(false);
        this._marquees = null;

        if (this._layoutWatcher) {
            this._layoutWatcher.destroy();
            this._layoutWatcher = null;
        }
        if (this._window) {
            this._window.destroy();
            this._window = null;
        }

        if (this._box) {
            this._box.destroy();
            this._box = null;
        }
        this._clockArea = null;
        this._weatherGrid = null;
        this._weatherLayout = null;
        this._style = {};
        this._clockColors = null;
        this._marquees = null;
    }
}
