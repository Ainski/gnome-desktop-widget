/**
 * Quick Access —— 桌面快捷访问面板
 *
 * 在桌面背景层（Main.layoutManager._backgroundGroup）画一个面板，列出
 * 项目里的 shortcuts.json 里的条目，点一下直接打开：
 *   网址 / 文件 → xdg-open
 *   应用        → gtk-launch <desktop-id>（或 cmd: 里的命令）
 *
 * 布局：位置和尺寸从 ~/.config/desktop-widget/layout.json 的 quick-access 条目读取，
 * 网页布局编辑器 / Shell 内拖动都会更新它；条目超出高度时列表内部可上下滚动。
 *
 * 数据由本地前端（desktop-widget 项目）维护；这里用 Gio.FileMonitor 监听，
 * 前端增删条目后面板会立刻重建，不需要重启 shell。
 */

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {applyPanelStyle} from './lib/shared/appearance.js';
import {createDebug} from './lib/shared/debug.js';
import {DragHelper} from './lib/shared/drag.js';
import {clampToBounds} from './lib/shared/geometry.js';
import {LayoutWatcher, readComponent, updateComponent} from './lib/shared/layout.js';
import {snapComponentDrop} from './lib/shared/snap-layout.js';
import {projectPath} from './lib/shared/paths.js';
import {readJsonFile} from './lib/shared/storage.js';
import {COLORS} from './lib/shared/theme.js';

const SHORTCUTS_PATH = projectPath('shortcuts.json');

const DEBUG_LOG_PATH = GLib.build_filenamev([
    GLib.get_user_config_dir(), 'quick-access', 'debug.log',
]);

/** layout.json 里的组件 id */
const COMPONENT_ID = 'quick-access';

/** 默认 / 最小尺寸；网页布局编辑器用同一组值 */
const DEFAULT_W = 336;
const DEFAULT_H = 380;
const MIN_W = 220;
const MIN_H = 160;

const TYPE_ICON = {
    url: 'web-browser-symbolic',
    file: 'folder-symbolic',
    app: 'application-x-executable-symbolic',
};

export default class QuickAccessExtension extends Extension {
    enable() {
        this._reloadId = 0;
        this._monitor = null;
        this._monitorId = 0;
        this._monitorsId = 0;
        this._dragHelper = null;
        this._layoutWatcher = null;
        this._box = null;
        this._scroll = null;
        this._rows = null;
        this._startupId = 0;
        this._style = {};
        this._accent = COLORS.accent;
        this._icons = [];
        this._nameLabels = [];
        this._emptyLabel = null;
        this._headerLabel = null;

        this._debug = createDebug('[quick-access]', {filePath: DEBUG_LOG_PATH});

        // 样式表由 GNOME Shell 自动加载（扩展目录下的 stylesheet.css）

        // 开机时 shell 还在启动中，等 startup-complete 再挂 actor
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

        // ---- 外层：固定尺寸的竖向盒子
        this._box = new St.BoxLayout({
            vertical: true,
            style_class: 'qa-panel theme-panel-strong theme',
            reactive: true,
            track_hover: true,
        });

        this._box.add_child(this._buildHeader());

        // ---- 可滚动的条目区
        this._rows = new St.BoxLayout({
            vertical: true,
            x_expand: true,
        });

        this._scroll = new St.ScrollView({
            style_class: 'qa-scroll',
            x_expand: true,
            y_expand: true,
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
        });
        this._scroll.set_child(this._rows);
        this._box.add_child(this._scroll);

        // 背景层：和天气挂件同一层
        Main.layoutManager._backgroundGroup.add_child(this._box);
        // 确保画在同类 actor 之上（DING 之类如果也往这层塞东西）
        try {
            Main.layoutManager._backgroundGroup.set_child_above_sibling(this._box, null);
        } catch (e) {
            // 拿不到兄弟节点就算了
        }

        this._applyLayout();
        this._monitorsId = Main.layoutManager.connect('monitors-changed', () => {
            this._applyLayout();
        });
        this._layoutWatcher = new LayoutWatcher(() => this._applyLayout());

        this._rebuild();
        this._watchSource();
    }

    disable() {
        if (this._startupId) {
            Main.layoutManager.disconnect(this._startupId);
            this._startupId = 0;
        }
        if (this._monitorsId) {
            Main.layoutManager.disconnect(this._monitorsId);
            this._monitorsId = 0;
        }
        if (this._reloadId) {
            GLib.source_remove(this._reloadId);
            this._reloadId = 0;
        }
        if (this._monitor) {
            if (this._monitorId) {
                this._monitor.disconnect(this._monitorId);
                this._monitorId = 0;
            }
            this._monitor.cancel();
            this._monitor = null;
        }
        if (this._layoutWatcher) {
            this._layoutWatcher.destroy();
            this._layoutWatcher = null;
        }
        if (this._dragHelper) {
            this._dragHelper.destroy();
            this._dragHelper = null;
        }
        if (this._box) {
            this._box.destroy();
            this._box = null;
        }
        this._scroll = null;
        this._rows = null;
        this._style = {};
        this._accent = COLORS.accent;
        this._icons = [];
        this._nameLabels = [];
        this._emptyLabel = null;
        this._headerLabel = null;
        this._debug = null;
    }

    // ------------------------------------------------------------ 布局

    /** 从 layout.json 读 quick-access 的 x/y/w/h 并应用。 */
    _applyLayout() {
        if (!this._box)
            return;

        const mon = Main.layoutManager.primaryMonitor;
        const geo = readComponent(COMPONENT_ID) ?? {};

        this._style = geo.style ?? {};
        this._accent = this._style.accent ?? COLORS.accent;
        applyPanelStyle(this._box, this._style, COLORS.text);
        this._applyAccent();

        if (this._dragHelper) {
            if (geo.locked)
                this._dragHelper.disable();
            else
                this._dragHelper.enable();
        }

        let w = Math.round(geo.w ?? DEFAULT_W);
        let h = Math.round(geo.h ?? DEFAULT_H);
        w = Math.max(MIN_W, Math.min(w, mon.width));
        h = Math.max(MIN_H, Math.min(h, mon.height));

        this._box.set_width(w);
        this._box.set_height(h);

        let relX;
        let relY;
        if (typeof geo.x === 'number' && typeof geo.y === 'number') {
            relX = geo.x;
            relY = geo.y;
        } else {
            // 默认贴在天气挂件的默认位置下方
            relX = Math.round(mon.width * 0.985) - w;
            relY = Math.round(mon.height * 0.045) + 380 + 12;
        }

        const pos = clampToBounds(mon.x + relX, mon.y + relY, w, h,
            {x: mon.x, y: mon.y, w: mon.width, h: mon.height}, 4);
        this._box.set_position(pos.x, pos.y);
        this._debug(`layout x=${pos.x - mon.x} y=${pos.y - mon.y} w=${w} h=${h}`);
    }

    /** 标题 / 图标用强调色，条目名称用文字颜色；都写 inline，压住旧主题规则。 */
    _applyAccent() {
        const accent = this._accent ?? COLORS.accent;
        const text = this._style.text ?? COLORS.text;
        if (this._headerLabel)
            this._headerLabel.set_style(`color: ${accent};`);
        for (const icon of this._icons)
            icon.set_style(`color: ${accent};`);
        for (const label of this._nameLabels)
            label.set_style(`color: ${text};`);
        if (this._emptyLabel)
            this._emptyLabel.set_style(`color: ${COLORS.textMuted};`);
    }

    // ------------------------------------------------------------ 数据

    _watchSource() {
        const file = Gio.File.new_for_path(SHORTCUTS_PATH);
        this._monitor = file.monitor_file(Gio.FileMonitorFlags.NONE, null);
        this._monitorId = this._monitor.connect('changed', () => {
            if (this._reloadId)
                return;
            // 前端可能连续写两次（写临时文件再 rename），合并成一次重建
            this._reloadId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 250, () => {
                this._reloadId = 0;
                this._rebuild();
                return GLib.SOURCE_REMOVE;
            });
        });
    }

    _readItems() {
        const data = readJsonFile(SHORTCUTS_PATH);
        const items = data?.items;
        return Array.isArray(items) ? items : [];
    }

    // ------------------------------------------------------------ 界面

    _rebuild() {
        if (!this._rows)
            return;

        this._rows.destroy_all_children();
        this._icons = [];
        this._nameLabels = [];
        this._emptyLabel = null;

        const items = this._readItems();

        if (items.length === 0) {
            this._emptyLabel = new St.Label({
                text: '还没有条目',
                style_class: 'qa-empty theme-text-muted',
            });
            this._rows.add_child(this._emptyLabel);
            this._applyAccent();
            return;
        }

        for (const item of items)
            this._rows.add_child(this._buildRow(item));
        this._applyAccent();
    }

    _buildHeader() {
        const box = new St.BoxLayout({
            style_class: 'qa-header-box',
            reactive: true,
            x_expand: true,
        });

        this._headerLabel = new St.Label({
            text: '快捷访问',
            style_class: 'qa-header',
            y_align: Clutter.ActorAlign.CENTER,
        });
        box.add_child(this._headerLabel);

        // 标题栏可拖动；拖动逻辑在公共 DragHelper 里
        this._dragHelper = new DragHelper(this._box, {
            dragActor: box,
            onDrop: (x, y) => {
                const mon = Main.layoutManager.primaryMonitor;
                const snapped = snapComponentDrop(
                    COMPONENT_ID, x, y,
                    this._box.get_width(), this._box.get_height(), 4);
                if (!mon || !snapped)
                    return;
                this._box.set_position(snapped.x, snapped.y);
                updateComponent(COMPONENT_ID, {
                    x: snapped.rect.x,
                    y: snapped.rect.y,
                    w: this._box.get_width(),
                    h: this._box.get_height(),
                });
            },
        });
        this._dragHelper.enable();

        return box;
    }

    _buildRow(item) {
        const button = new St.Button({
            style_class: 'qa-row theme-row',
            x_expand: true,
            can_focus: true,
        });

        const row = new St.BoxLayout({
            style_class: 'qa-row-box',
            x_expand: true,
        });

        const icon = new St.Icon({
            icon_name: TYPE_ICON[item.type] || 'application-x-executable-symbolic',
            icon_size: 14,
            style_class: 'qa-icon',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._icons.push(icon);
        row.add_child(icon);

        const nameLabel = new St.Label({
            text: item.name || item.target || '(未命名)',
            style_class: 'qa-name',
            style: `color: ${this._style.text ?? COLORS.text};`,
            x_expand: true,
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._nameLabels.push(nameLabel);
        row.add_child(nameLabel);

        button.set_child(row);
        button.connect('clicked', () => this._launch(item));

        return button;
    }

    // ------------------------------------------------------------ 启动

    _launch(item) {
        const target = String(item.target || '');
        let argv;

        if (item.type === 'url' || item.type === 'file')
            argv = ['xdg-open', target];
        else if (target.startsWith('desktop:'))
            argv = ['gtk-launch', target.slice('desktop:'.length)];
        else if (target.startsWith('cmd:'))
            argv = ['bash', '-lc', target.slice('cmd:'.length)];
        else
            argv = ['bash', '-lc', target];

        try {
            GLib.spawn_async(null, argv, null, GLib.SpawnFlags.SEARCH_PATH, null);
        } catch (e) {
            logError(e, `quick-access: 启动失败 ${target}`);
        }
    }
}
