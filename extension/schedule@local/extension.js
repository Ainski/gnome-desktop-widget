/**
 * Schedule —— 桌面日程挂件。
 *
 * 数据来自本机 127.0.0.1:8771 的日程服务（MySQL）；本扩展不直接连数据库。
 * 只把 actor 挂在 Main.layoutManager._backgroundGroup 上，位置 / 尺寸 / 样式读
 * ~/.config/desktop-widget/layout.json 的 schedule 条目。
 *
 * 两种视图：
 *   - 日程表：月历 + 选中日期的日程列表；
 *   - 看板：待办 / 进行中 / 已完成三列，卡片带勾选与状态按钮。
 * 右上角 ＋ 打开 Shell 的 ModalDialog，直接在当前桌面添加日程。
 */

import Clutter from 'gi://Clutter';
import Gio from 'gi://Gio';
import GLib from 'gi://GLib';
import Pango from 'gi://Pango';
import Soup from 'gi://Soup';
import St from 'gi://St';

import * as Main from 'resource:///org/gnome/shell/ui/main.js';
import {ModalDialog} from 'resource:///org/gnome/shell/ui/modalDialog.js';
import {Extension} from 'resource:///org/gnome/shell/extensions/extension.js';

import {applyPanelStyle, cssRgba} from './lib/shared/appearance.js';
import {createDebug} from './lib/shared/debug.js';
import {DragHelper} from './lib/shared/drag.js';
import {clampToBounds} from './lib/shared/geometry.js';
import {LayoutWatcher, readComponent, updateComponent, writeScreenSize} from './lib/shared/layout.js';
import {snapComponentDrop} from './lib/shared/snap-layout.js';
import {projectPath} from './lib/shared/paths.js';
import {COLORS} from './lib/shared/theme.js';
import {detectSchedule} from './lib/detect.js';
import {festivalLabel, lunarCellLabel, lunarFullLabel} from './lib/shared/lunar.js';

Gio._promisify(Soup.Session.prototype, 'send_and_read_async');
Gio._promisify(Gio.Subprocess.prototype, 'communicate_utf8_async');

const debug = createDebug('[schedule]');

const API_BASE = 'http://127.0.0.1:8771';
const WEATHER_SCRIPT = projectPath('weather.sh');
const WEATHER_REFRESH_SECONDS = 600;
const COMPONENT_ID = 'schedule';
const DEFAULT_W = 420;
const DEFAULT_H = 560;
const MIN_W = 300;
const MIN_H = 360;
const REFRESH_SECONDS = 30;
const DAY_NAMES = ['周日', '周一', '周二', '周三', '周四', '周五', '周六'];
const STATUS_LABELS = {todo: '待办', doing: '进行中', done: '已完成'};
const REPEAT_OPTIONS = [
    ['none', '不重复'],
    ['daily', '每天'],
    ['weekly', '每周'],
    ['monthly', '每月'],
    ['yearly', '每年'],
];
const REPEAT_LABELS = Object.fromEntries(REPEAT_OPTIONS);
const WEEKDAY_CHARS = ['一', '二', '三', '四', '五', '六', '日'];

function pad2(n) {
    return String(n).padStart(2, '0');
}
function dateKey(d) {
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
}
const BOARD_DAYS = 3;
function boardRange() {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), now.getDate() - BOARD_DAYS);
    const end = new Date(now.getFullYear(), now.getMonth(), now.getDate() + BOARD_DAYS);
    return {start: dateKey(start), end: dateKey(end)};
}
function monthOf(d) {
    return new Date(d.getFullYear(), d.getMonth(), 1);
}
function formatDateTime(d) {
    return `${dateKey(d)} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
}
function parseWeekdayText(text) {
    const raw = String(text ?? '').trim();
    if (!raw)
        return [];
    const cleaned = raw.replace(/[周星期礼拜,，\s]/g, '');
    const map = {'一': 0, '二': 1, '三': 2, '四': 3, '五': 4, '六': 5, '日': 6, '天': 6};
    const days = [];
    for (const ch of cleaned) {
        if (ch >= '0' && ch <= '6') {
            days.push(Number(ch));
            continue;
        }
        if (!(ch in map))
            return null;
        days.push(map[ch]);
    }
    return [...new Set(days)].sort((a, b) => a - b);
}

function weekdayTextFromArray(days) {
    return (days || []).map((d) => WEEKDAY_CHARS[d] ?? '').join('');
}

function inputHasTime(text) {
    return /\d{1,2}:\d{2}/.test(String(text ?? ''));
}

function formatTime(date) {
    return `${pad2(date.getHours())}:${pad2(date.getMinutes())}`;
}

function parseLocal(text) {
    const value = String(text ?? '').trim();
    const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?/.exec(value);
    if (m) {
        return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]),
            Number(m[4] ?? 0), Number(m[5] ?? 0), 0, 0);
    }
    const d = new Date(value);
    return Number.isNaN(d.getTime()) ? null : d;
}
function timeText(item) {
    if (item.all_day)
        return '全天';
    const start = String(item.start_at ?? '').slice(11, 16);
    if (!start)
        return '';
    const end = item.end_at ? String(item.end_at) : '';
    if (!end)
        return start;
    const endTime = end.slice(11, 16);
    if (end.slice(0, 10) === String(item.start_at).slice(0, 10))
        return `${start}–${endTime}`;
    return `${start}–${end.slice(5, 10)} ${endTime}`;
}
function metaText(item) {
    return `${String(item.start_at ?? '').slice(5, 10)} ${timeText(item)}`;
}
function storedDateTime(value) {
    return String(value ?? '').replace('T', ' ').slice(0, 16);
}
function storedStart(item) {
    return item.all_day ? String(item.start_at ?? '').slice(0, 10) : storedDateTime(item.start_at);
}
function dateLabel(key) {
    const d = new Date(`${key}T00:00:00`);
    if (Number.isNaN(d.getTime()))
        return key;
    const festival = festivalLabel(d);
    if (festival)
        return `${key} ${DAY_NAMES[d.getDay()]} · ${festival}（农历${lunarFullLabel(d)}）`;
    return `${key} ${DAY_NAMES[d.getDay()]} · 农历${lunarFullLabel(d)}`;
}
function dayName(key) {
    const d = new Date(`${key}T00:00:00`);
    return Number.isNaN(d.getTime()) ? '' : DAY_NAMES[d.getDay()];
}

export default class ScheduleExtension extends Extension {
    enable() {
        this._box = null;
        this._header = null;
        this._content = null;
        this._scroll = null;
        this._title = null;
        this._dragArea = null;
        this._plusButton = null;
        this._plusLabel = null;
        this._viewButtons = {};
        this._dragHelper = null;
        this._layoutWatcher = null;
        this._monitorsId = 0;
        this._startupId = 0;
        this._refreshId = 0;
        this._refreshSeq = 0;
        this._loaded = false;
        this._error = '';
        this._items = [];
        this._view = 'calendar';
        this._selectedDate = dateKey(new Date());
        this._month = monthOf(new Date());
        this._style = {};
        this._styleSig = '';
        this._accent = COLORS.accent;
        this._session = null;
        this._cancellable = null;
        this._dialog = null;
        this._deleteDialog = null;
        this._dialogBusy = false;
        this._dialogEntries = null;
        this._dialogError = null;
        this._dialogAddButton = null;
        this._dialogEditingId = null;
        this._dialogRepeatValue = 'none';
        this._dialogRepeatLabel = null;
        this._dialogRepeatButton = null;
        this._dialogRepeatOptions = null;
        this._dialogWeekdayEntry = null;
        this._dialogRepeatMenu = null;
        this._dialogRepeatItems = null;
        this._dialogPicker = null;
        this._dialogPickerEntry = null;
        this._dialogPickerMonth = null;
        this._dialogPickerDate = null;
        this._dialogPickerTime = null;
        this._dialogPickerWithTime = false;
        this._dialogPickerSeq = 0;
        this._clipboard = null;
        this._clipboardReady = false;
        this._clipboardBusy = false;
        this._clipboardTimerId = 0;
        this._lastClipboardText = '';
        this._topCalendarBox = null;
        this._topCalendarContent = null;
        this._topWeatherBox = null;
        this._topWeatherData = null;
        this._topWeatherError = '';
        this._topWeatherId = 0;
        this._topWeatherCancellable = null;
        this._topBarParent = null;
        this._topBarHidden = [];

        debug('enable');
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

        this._session = new Soup.Session({timeout: 10});
        this._cancellable = new Gio.Cancellable();

        this._box = new St.BoxLayout({
            vertical: true,
            style_class: 'sc-panel theme-panel-strong theme',
        });

        this._header = this._buildHeader();
        this._box.add_child(this._header);

        this._content = new St.BoxLayout({
            vertical: true,
            x_expand: true,
            style_class: 'sc-content',
        });
        this._scroll = new St.ScrollView({
            style_class: 'sc-scroll',
            x_expand: true,
            y_expand: true,
            hscrollbar_policy: St.PolicyType.AUTOMATIC,
            vscrollbar_policy: St.PolicyType.AUTOMATIC,
        });
        this._scroll.set_child(this._content);
        this._box.add_child(this._scroll);

        Main.layoutManager._backgroundGroup.add_child(this._box);
        try {
            Main.layoutManager._backgroundGroup.set_child_above_sibling(this._box, null);
        } catch (e) {
            // 没有兄弟节点时忽略
        }

        this._dragHelper = new DragHelper(this._box, {
            dragActor: this._dragArea,
            onDrop: (x, y) => this._onDrop(x, y),
        });
        this._dragHelper.enable();

        this._layoutWatcher = new LayoutWatcher(() => this._applyLayout());
        this._monitorsId = Main.layoutManager.connect('monitors-changed',
            () => this._applyLayout());

        this._applyLayout();
        this._render();

        this._refresh();
        this._refreshId = GLib.timeout_add_seconds(GLib.PRIORITY_DEFAULT, REFRESH_SECONDS, () => {
            this._refresh();
            return GLib.SOURCE_CONTINUE;
        });

        // 剪贴板监视：每秒读一次，第一次只记下旧内容，之后新复制的文本才检测。
        this._clipboard = St.Clipboard.get_default();
        this._clipboardReady = false;
        this._clipboardBusy = false;
        this._lastClipboardText = '';
        this._clipboardTimerId = GLib.timeout_add(GLib.PRIORITY_DEFAULT, 1000, () => {
            this._pollClipboard();
            return GLib.SOURCE_CONTINUE;
        });
        this._pollClipboard();

        this._setupTopBarCalendar();
        this._renderTopBarCalendar();
        if (this._topWeatherBox) {
            this._refreshTopWeather();
            this._topWeatherId = GLib.timeout_add_seconds(
                GLib.PRIORITY_DEFAULT, WEATHER_REFRESH_SECONDS, () => {
                    this._refreshTopWeather();
                    return GLib.SOURCE_CONTINUE;
                });
        }

        debug('setup', {DEFAULT_W, DEFAULT_H});
    }

    disable() {
        if (this._refreshId) {
            GLib.source_remove(this._refreshId);
            this._refreshId = 0;
        }
        if (this._clipboardTimerId) {
            GLib.source_remove(this._clipboardTimerId);
            this._clipboardTimerId = 0;
        }
        this._clipboard = null;
        this._clipboardReady = false;
        this._clipboardBusy = false;
        this._lastClipboardText = '';
        this._refreshSeq++;
        if (this._cancellable) {
            this._cancellable.cancel();
            this._cancellable = null;
        }
        if (this._session) {
            this._session.abort();
            this._session = null;
        }
        if (this._dialog) {
            const dialog = this._dialog;
            this._dialog = null;
            this._dialogEntries = null;
            this._dialogError = null;
            this._dialogAddButton = null;
            dialog.close();
        }
        if (this._deleteDialog) {
            const dialog = this._deleteDialog;
            this._deleteDialog = null;
            dialog.close();
        }
        this._dialogRepeatItems = null;
        this._dialogRepeatLabel = null;
        this._dialogRepeatButton = null;
        this._dialogRepeatOptions = null;
        this._dialogWeekdayEntry = null;
        this._dialogRepeatValue = 'none';
        this._dialogPicker = null;
        this._dialogPickerEntry = null;
        this._dialogPickerMonth = null;
        this._dialogPickerDate = null;
        this._dialogPickerTime = null;
        this._dialogPickerWithTime = false;
        this._dialogPickerSeq++;
        if (this._startupId) {
            Main.layoutManager.disconnect(this._startupId);
            this._startupId = 0;
        }
        if (this._monitorsId) {
            Main.layoutManager.disconnect(this._monitorsId);
            this._monitorsId = 0;
        }
        if (this._topWeatherId) {
            GLib.source_remove(this._topWeatherId);
            this._topWeatherId = 0;
        }
        this._topWeatherCancellable?.cancel();
        this._topWeatherCancellable = null;
        this._topWeatherData = null;
        this._topWeatherError = '';
        if (this._topCalendarBox) {
            this._topCalendarBox.destroy();
            this._topCalendarBox = null;
        }
        this._topCalendarContent = null;
        this._topWeatherBox = null;
        for (const actor of this._topBarHidden) {
            try {
                actor.show();
            } catch (e) {
                // date menu was recreated; nothing to restore
            }
        }
        this._topBarHidden = [];
        this._topBarParent = null;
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
        this._header = null;
        this._content = null;
        this._scroll = null;
        this._title = null;
        this._dragArea = null;
        this._plusButton = null;
        this._plusLabel = null;
        this._viewButtons = {};
        this._items = [];
        this._loaded = false;
        this._error = '';
        this._style = {};
        this._styleSig = '';
        this._accent = COLORS.accent;
        this._dialogBusy = false;
        this._dialogEditingId = null;
        debug('disable');
    }

    // ------------------------------------------------------------ 布局与样式

    _applyLayout() {
        if (!this._box)
            return;

        const mon = Main.layoutManager.primaryMonitor;
        writeScreenSize(mon.width, mon.height);
        const geo = readComponent(COMPONENT_ID) ?? {};
        const style = geo.style ?? {};
        const styleSig = JSON.stringify(style);
        const styleChanged = styleSig !== this._styleSig;
        this._style = style;
        this._accent = style.accent ?? COLORS.accent;
        this._styleSig = styleSig;
        applyPanelStyle(this._box, style, COLORS.text);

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
            relX = Math.round(mon.width * 0.985) - w;
            relY = Math.round(mon.height * 0.045);
        }
        const pos = clampToBounds(mon.x + relX, mon.y + relY, w, h,
            {x: mon.x, y: mon.y, w: mon.width, h: mon.height});
        this._box.set_position(pos.x, pos.y);

        if (styleChanged)
            this._render();
        else
            this._applyHeaderColors();

        debug('position', {
            x: pos.x, y: pos.y, w, h,
            view: this._view, items: this._items.length,
        });
    }

    _onDrop(x, y) {
        const mon = Main.layoutManager.primaryMonitor;
        const snapped = snapComponentDrop(
            COMPONENT_ID, x, y,
            this._box.get_width(), this._box.get_height());
        if (!mon || !snapped)
            return;
        this._box.set_position(snapped.x, snapped.y);
        updateComponent(COMPONENT_ID, {
            x: snapped.rect.x,
            y: snapped.rect.y,
            w: this._box.get_width(),
            h: this._box.get_height(),
        });
    }

    _applyHeaderColors() {
        const accent = this._accent ?? COLORS.accent;
        const text = this._style.text ?? COLORS.text;
        this._title?.set_style(`color: ${text};`);
        if (this._plusLabel)
            this._plusLabel.set_style(`color: ${accent};`);
        for (const [view, info] of Object.entries(this._viewButtons ?? {})) {
            const selected = view === this._view;
            info.label.set_style(`color: ${selected ? accent : text};`);
            info.button.set_style(selected
                ? `background-color: ${cssRgba(accent, 0.16)};`
                : '');
        }
    }

    // ------------------------------------------------------------ 顶部

    _buildHeader() {
        const header = new St.BoxLayout({
            x_expand: true,
            style_class: 'sc-header',
        });

        this._dragArea = new St.BoxLayout({
            x_expand: true,
            style_class: 'sc-drag',
            reactive: true,
        });
        this._title = new St.Label({
            text: '日程',
            style_class: 'sc-title',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._dragArea.add_child(this._title);
        header.add_child(this._dragArea);

        this._viewButtons = {};
        for (const [view, label] of [['calendar', '日程表'], ['board', '看板']]) {
            const button = new St.Button({
                style_class: 'sc-view-button',
                can_focus: true,
            });
            const text = new St.Label({
                text: label,
                style_class: 'sc-view-label',
                y_align: Clutter.ActorAlign.CENTER,
            });
            button.set_child(text);
            button.connect('clicked', () => this._setView(view));
            this._viewButtons[view] = {button, label: text};
            header.add_child(button);
        }

        this._plusButton = new St.Button({
            style_class: 'sc-plus',
            can_focus: true,
        });
        this._plusLabel = new St.Label({
            text: '＋',
            style_class: 'sc-plus-label',
            y_align: Clutter.ActorAlign.CENTER,
        });
        this._plusButton.set_child(this._plusLabel);
        this._plusButton.connect('clicked', () => this._openAddDialog());
        header.add_child(this._plusButton);
        return header;
    }

    _setView(view) {
        if (this._view === view)
            return;
        this._view = view;
        this._render();
    }

    // ------------------------------------------------------------ 数据

    _pollClipboard() {
        if (!this._box || !this._clipboard || this._clipboardBusy)
            return;
        this._clipboardBusy = true;
        try {
            this._clipboard.get_text(St.ClipboardType.CLIPBOARD, (clipboard, text) => {
                this._clipboardBusy = false;
                if (!this._box)
                    return;
                const value = text ? String(text) : '';
                if (!this._clipboardReady) {
                    this._clipboardReady = true;
                    this._lastClipboardText = value;
                    debug('clipboard: initial', {length: value.length});
                    return;
                }
                if (value === this._lastClipboardText)
                    return;
                if (!value.trim()) {
                    this._lastClipboardText = value;
                    return;
                }
                // 弹窗打开时先不消费这次复制；关掉后仍会处理它。
                if (this._dialog)
                    return;
                this._lastClipboardText = value;
                const detected = detectSchedule(value);
                if (!detected)
                    return;
                debug('clipboard: date', {start: detected.start, hasTime: detected.hasTime});
                this._openAddDialog(detected, true);
            });
        } catch (e) {
            this._clipboardBusy = false;
            debug('clipboard: read failed', {error: String(e.message ?? e)});
        }
    }

    async _api(method, path, body) {
        const message = Soup.Message.new(method, `${API_BASE}${path}`);
        if (body !== undefined) {
            const encoded = new TextEncoder().encode(JSON.stringify(body));
            message.set_request_body_from_bytes('application/json', new GLib.Bytes(encoded));
        }
        const bytes = await this._session.send_and_read_async(
            message, GLib.PRIORITY_DEFAULT, this._cancellable);
        let data = {};
        const text = new TextDecoder().decode(bytes.get_data());
        try {
            data = JSON.parse(text);
        } catch (e) {
            // 非 JSON 响应在下面按 HTTP 状态处理
        }
        if (message.statusCode < 200 || message.statusCode >= 300 || data.ok === false)
            throw new Error(data.error || `HTTP ${message.statusCode}`);
        return data;
    }

    async _refresh() {
        if (!this._box)
            return;
        const seq = ++this._refreshSeq;
        try {
            const data = await this._api('GET', '/api/schedules');
            if (!this._box || seq !== this._refreshSeq)
                return;
            this._items = Array.isArray(data.schedules) ? data.schedules : [];
            this._sortItems();
            this._loaded = true;
            this._error = '';
            this._render();
            debug('refresh', {count: this._items.length});
        } catch (e) {
            if (!this._box || seq !== this._refreshSeq)
                return;
            if (e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                return;
            this._loaded = true;
            this._error = '无法连接日程服务';
            this._render();
            debug('refresh failed', {error: String(e.message ?? e)});
        }
    }

    _sortItems() {
        this._items.sort((a, b) =>
            String(a.start_at).localeCompare(String(b.start_at)) || (a.id - b.id));
    }

    _itemsForDate(key) {
        return this._items
            .filter((it) => String(it.start_at).slice(0, 10) === key)
            .sort((a, b) => String(a.start_at).localeCompare(String(b.start_at)));
    }

    // ------------------------------------------------------------ 内容渲染

    _setupTopBarCalendar() {
        if (this._topCalendarBox)
            return;
        const dateMenu = Main.panel.statusArea?.dateMenu;
        const calendar = dateMenu?._calendar;
        const parent = calendar?.get_parent?.();
        if (!calendar || !parent)
            return;

        const hidden = [];
        for (const actor of [dateMenu._date, dateMenu._calendar, dateMenu._displaysSection]) {
            if (actor && actor.visible) {
                actor.hide();
                hidden.push(actor);
            }
        }
        const box = new St.BoxLayout({
            vertical: true,
            x_expand: true,
            style_class: 'sc-topbar-calendar',
        });
        const weatherBox = new St.BoxLayout({
            vertical: true,
            x_expand: true,
            style_class: 'sc-topbar-weather',
        });
        const contentBox = new St.BoxLayout({
            vertical: true,
            x_expand: true,
        });
        box.add_child(weatherBox);
        box.add_child(contentBox);
        parent.insert_child_at_index(box, 0);
        this._topCalendarBox = box;
        this._topCalendarContent = contentBox;
        this._topWeatherBox = weatherBox;
        this._topBarParent = parent;
        this._topBarHidden = hidden;
        this._renderTopBarWeather();
    }

    _renderTopBarCalendar() {
        const box = this._topCalendarContent;
        if (!box)
            return;
        box.destroy_all_children();
        if (!this._loaded) {
            box.add_child(this._emptyLabel('读取中…'));
            return;
        }
        if (this._error) {
            box.add_child(this._emptyLabel(this._error));
            return;
        }
        box.add_child(this._buildCalendar());
    }

    _renderTopBarWeather() {
        const box = this._topWeatherBox;
        if (!box)
            return;
        box.destroy_all_children();
        if (this._topWeatherError) {
            box.add_child(new St.Label({
                text: this._topWeatherError,
                style_class: 'sc-topbar-weather-error',
            }));
            return;
        }
        const data = this._topWeatherData;
        if (!data) {
            box.add_child(new St.Label({
                text: '天气读取中…',
                style_class: 'sc-topbar-weather-title',
            }));
            return;
        }
        const current = [data.name, data.weather, data.temp ? `${data.temp}°` : '']
            .filter(Boolean).join(' · ');
        box.add_child(new St.Label({
            text: `${current || '天气'} · 未来三天`,
            style_class: 'sc-topbar-weather-title',
            x_align: Clutter.ActorAlign.START,
        }));
        const forecast = Array.isArray(data.forecast) ? data.forecast.slice(0, 3) : [];
        for (const day of forecast) {
            const week = String(day.week ?? '').replace('星期', '周');
            const date = String(day.ymd ?? '').slice(5).replace('-', '/');
            const high = String(day.high ?? '').replace(/高温|低温|℃|\s/g, '');
            const low = String(day.low ?? '').replace(/高温|低温|℃|\s/g, '');
            const row = new St.BoxLayout({
                x_expand: true,
                style_class: 'sc-topbar-weather-row',
            });
            row.add_child(new St.Label({
                text: `${date} ${week}`,
                style_class: 'sc-topbar-weather-date',
                x_expand: true,
            }));
            row.add_child(new St.Label({
                text: String(day.type ?? ''),
                style_class: 'sc-topbar-weather-type',
            }));
            row.add_child(new St.Label({
                text: `${low}°~${high}°`,
                style_class: 'sc-topbar-weather-temp',
            }));
            box.add_child(row);
        }
    }

    async _refreshTopWeather() {
        if (!this._topWeatherBox)
            return;
        this._topWeatherCancellable?.cancel();
        const cancellable = new Gio.Cancellable();
        this._topWeatherCancellable = cancellable;
        try {
            const proc = Gio.Subprocess.new(
                [WEATHER_SCRIPT, '--json'],
                Gio.SubprocessFlags.STDOUT_PIPE | Gio.SubprocessFlags.STDERR_PIPE);
            const [stdout, stderr] = await proc.communicate_utf8_async(null, cancellable);
            if (cancellable.is_cancelled())
                return;
            const output = (stdout ?? '').trim();
            if (!proc.get_successful() || (stderr ?? '').trim() || !output) {
                this._topWeatherError = '天气获取失败';
                this._renderTopBarWeather();
                return;
            }
            let data;
            try {
                data = JSON.parse(output);
            } catch (e) {
                this._topWeatherError = '天气数据格式错误';
                this._renderTopBarWeather();
                return;
            }
            if (!data?.ok) {
                this._topWeatherError = data?.error ?? '天气获取失败';
                this._renderTopBarWeather();
                return;
            }
            this._topWeatherData = data;
            this._topWeatherError = '';
            this._renderTopBarWeather();
            debug('topbar-weather', {name: data.name, forecast: (data.forecast || []).length});
        } catch (e) {
            if (e.matches?.(Gio.IOErrorEnum, Gio.IOErrorEnum.CANCELLED))
                return;
            this._topWeatherError = '天气获取失败';
            this._renderTopBarWeather();
            logError(e, 'schedule: 顶部天气刷新失败');
        } finally {
            if (this._topWeatherCancellable === cancellable)
                this._topWeatherCancellable = null;
        }
    }

    _render() {
        if (!this._content)
            return;
        this._renderTopBarCalendar();
        this._content.destroy_all_children();
        this._applyHeaderColors();
        this._scroll.hscrollbar_policy = this._view === 'board'
            ? St.PolicyType.AUTOMATIC : St.PolicyType.NEVER;

        if (!this._loaded) {
            this._content.add_child(this._emptyLabel('读取中…'));
            return;
        }
        if (this._error) {
            const label = this._emptyLabel(this._error);
            label.set_style(`color: ${COLORS.error};`);
            this._content.add_child(label);
            return;
        }

        if (this._view === 'board')
            this._content.add_child(this._buildBoard());
        else
            this._content.add_child(this._buildCalendar());
    }

    _emptyLabel(text) {
        return new St.Label({
            text,
            style_class: 'sc-empty',
            x_align: Clutter.ActorAlign.CENTER,
            style: `color: ${COLORS.textMuted};`,
        });
    }

    _buildCalendar() {
        const root = new St.BoxLayout({
            vertical: true,
            x_expand: true,
            style_class: 'sc-calendar',
        });
        root.add_child(this._buildCalendarSubbar());
        root.add_child(this._buildWeekdays());
        root.add_child(this._buildMonthGrid());
        root.add_child(this._buildAgenda());
        return root;
    }

    _buildCalendarSubbar() {
        const bar = new St.BoxLayout({x_expand: true, style_class: 'sc-subbar'});
        const text = this._style.text ?? COLORS.text;
        const prev = this._navButton('‹', () => this._navMonth(-1));
        const next = this._navButton('›', () => this._navMonth(1));
        const title = new St.Label({
            text: `${this._month.getFullYear()}年${this._month.getMonth() + 1}月`,
            style_class: 'sc-month-label',
            y_align: Clutter.ActorAlign.CENTER,
            style: `color: ${text};`,
        });
        const today = this._navButton('今天', () => {
            this._month = monthOf(new Date());
            this._selectedDate = dateKey(new Date());
            this._render();
        });
        bar.add_child(prev);
        bar.add_child(title);
        bar.add_child(next);
        bar.add_child(today);
        return bar;
    }

    _navButton(text, onClick) {
        const button = new St.Button({
            style_class: 'sc-nav-button',
            can_focus: true,
        });
        const label = new St.Label({
            text,
            style_class: 'sc-nav-label',
            style: `color: ${this._style.text ?? COLORS.text};`,
        });
        button.set_child(label);
        button.connect('clicked', onClick);
        return button;
    }

    _buildWeekdays() {
        const row = new St.BoxLayout({x_expand: true, style_class: 'sc-weekday-box'});
        for (const day of ['一', '二', '三', '四', '五', '六', '日']) {
            row.add_child(new St.Label({
                text: day,
                style_class: 'sc-weekday',
                x_expand: true,
                x_align: Clutter.ActorAlign.CENTER,
                style: `color: ${COLORS.textMuted};`,
            }));
        }
        return row;
    }

    _buildMonthGrid() {
        const grid = new St.Widget({
            layout_manager: new Clutter.GridLayout({
                column_spacing: 4,
                row_spacing: 4,
                column_homogeneous: true,
            }),
            x_expand: true,
            x_align: Clutter.ActorAlign.FILL,
            style_class: 'sc-month-grid',
        });
        const y = this._month.getFullYear();
        const m = this._month.getMonth();
        const first = new Date(y, m, 1);
        const startOffset = (first.getDay() + 6) % 7;
        const todayKey = dateKey(new Date());
        const text = this._style.text ?? COLORS.text;
        const accent = this._accent ?? COLORS.accent;

        for (let i = 0; i < 42; i++) {
            const d = new Date(y, m, 1 - startOffset + i);
            const key = dateKey(d);
            const selected = key === this._selectedDate;
            const today = key === todayKey;
            const count = this._itemsForDate(key).length;
            const festival = festivalLabel(d);
            const button = new St.Button({
                style_class: 'sc-day',
                can_focus: true,
                x_expand: true,
                x_align: Clutter.ActorAlign.FILL,
            });
            const content = new St.BoxLayout({
                vertical: true,
                x_expand: true,
                x_align: Clutter.ActorAlign.CENTER,
                y_align: Clutter.ActorAlign.CENTER,
                style_class: 'sc-day-content',
            });
            content.add_child(new St.Label({
                text: String(d.getDate()) + (count ? '·' : ''),
                style_class: 'sc-day-label',
                x_align: Clutter.ActorAlign.CENTER,
                style: `color: ${selected || today ? accent : (d.getMonth() === m ? text : COLORS.textMuted)};`,
            }));
            content.add_child(new St.Label({
                text: festival || lunarCellLabel(d),
                style_class: festival ? 'sc-day-lunar festival' : 'sc-day-lunar',
                x_align: Clutter.ActorAlign.CENTER,
                style: `color: ${festival || selected || today ? accent : COLORS.textMuted};`,
            }));
            button.set_child(content);
            if (selected) {
                button.set_style(`background-color: ${cssRgba(accent, 0.18)}; ` +
                    `border-color: ${cssRgba(accent, 0.55)};`);
            } else if (today) {
                button.set_style(`border-color: ${cssRgba(accent, 0.35)};`);
            }
            if (d.getMonth() !== m)
                button.set_opacity(125);
            button.connect('clicked', () => {
                this._selectedDate = key;
                this._month = monthOf(d);
                this._render();
            });
            grid.layout_manager.attach(button, i % 7, Math.floor(i / 7), 1, 1);
        }
        return grid;
    }

    _buildAgenda() {
        const box = new St.BoxLayout({vertical: true, x_expand: true, style_class: 'sc-agenda'});
        const text = this._style.text ?? COLORS.text;
        const items = this._itemsForDate(this._selectedDate);
        const head = new St.BoxLayout({x_expand: true, style_class: 'sc-agenda-head'});
        head.add_child(new St.Label({
            text: dateLabel(this._selectedDate),
            style_class: 'sc-agenda-date',
            style: `color: ${text};`,
        }));
        const count = new St.Label({
            text: `${items.length} 个日程`,
            style_class: 'sc-agenda-count',
            x_expand: true,
            x_align: Clutter.ActorAlign.END,
            style: `color: ${COLORS.textMuted};`,
        });
        head.add_child(count);
        box.add_child(head);

        if (!items.length) {
            box.add_child(this._emptyLabel('这一天没有日程'));
            return box;
        }
        for (const item of items)
            box.add_child(this._buildAgendaRow(item));
        return box;
    }

    _buildAgendaRow(item) {
        const row = new St.BoxLayout({x_expand: true, style_class: 'sc-agenda-row'});
        const done = item.status === 'done';
        const accent = this._accent ?? COLORS.accent;
        const text = this._style.text ?? COLORS.text;
        const check = new St.Button({
            style_class: 'sc-agenda-check',
            can_focus: true,
        });
        check.set_child(new St.Label({
            text: done ? '☑' : '☐',
            style_class: 'sc-agenda-check-label',
            style: `color: ${done ? accent : COLORS.textMuted};`,
        }));
        check.connect('clicked', () => this._setStatus(item.id, done ? 'todo' : 'done'));
        row.add_child(check);

        const edit = new St.Button({
            x_expand: true,
            style_class: 'sc-agenda-edit',
            can_focus: true,
        });
        const editBox = new St.BoxLayout({
            x_expand: true,
            style_class: 'sc-agenda-edit-box',
        });
        editBox.add_child(new St.Label({
            text: timeText(item) + (item.recurring ? ' ↻' : ''),
            style_class: 'sc-agenda-time',
            style: `color: ${accent};`,
        }));
        editBox.add_child(new St.Label({
            text: item.title,
            style_class: 'sc-agenda-title',
            x_expand: true,
            style: `color: ${done ? COLORS.textMuted : text};`,
        }));
        editBox.add_child(new St.Label({
            text: '✎',
            style_class: 'sc-edit-pencil',
        }));
        edit.set_child(editBox);
        edit.connect('clicked', () => this._openEditDialog(item));
        row.add_child(edit);

        const remove = new St.Button({
            style_class: 'sc-del',
            can_focus: true,
        });
        remove.set_child(new St.Label({
            text: '×',
            style_class: 'sc-del-label',
        }));
        remove.connect('clicked', () => this._confirmDelete(item));
        row.add_child(remove);
        return row;
    }

    _buildBoard() {
        const range = boardRange();
        const boardItems = this._items.filter((it) => {
            const start = String(it.start_at ?? '').slice(0, 10);
            const end = String(it.end_at ?? it.start_at ?? '').slice(0, 10);
            return start && end && start <= range.end && end >= range.start;
        });
        const board = new St.BoxLayout({
            x_expand: true,
            style_class: 'sc-board',
        });
        for (const status of ['todo', 'doing', 'done']) {
            const column = new St.BoxLayout({
                vertical: true,
                x_expand: true,
                style_class: 'sc-column',
            });
            const items = boardItems
                .filter((it) => it.status === status)
                .sort((a, b) => String(a.start_at).localeCompare(String(b.start_at)));
            const head = new St.BoxLayout({x_expand: true, style_class: 'sc-column-head'});
            head.add_child(new St.Label({
                text: STATUS_LABELS[status],
                style_class: 'sc-column-title',
                style: `color: ${COLORS.textMuted};`,
            }));
            head.add_child(new St.Label({
                text: String(items.length),
                style_class: 'sc-column-count',
                x_expand: true,
                x_align: Clutter.ActorAlign.END,
                style: `color: ${COLORS.textMuted};`,
            }));
            column.add_child(head);
            if (!items.length)
                column.add_child(this._emptyLabel('暂无'));
            for (const item of items)
                column.add_child(this._buildCard(item));
            board.add_child(column);
        }

        const root = new St.BoxLayout({
            vertical: true,
            x_expand: true,
            style_class: 'sc-board-wrap',
        });
        root.add_child(new St.Label({
            text: `前后3天 · ${range.start.slice(5)}–${range.end.slice(5)}`,
            style_class: 'sc-board-note',
            style: `color: ${COLORS.textMuted};`,
        }));
        root.add_child(board);
        return root;
    }

    _buildCard(item) {
        const card = new St.BoxLayout({vertical: true, x_expand: true, style_class: 'sc-card'});
        const done = item.status === 'done';
        const accent = this._accent ?? COLORS.accent;
        const text = this._style.text ?? COLORS.text;
        const top = new St.BoxLayout({x_expand: true, style_class: 'sc-card-top'});

        const check = new St.Button({style_class: 'sc-check', can_focus: true});
        check.set_child(new St.Label({
            text: done ? '☑' : '☐',
            style_class: 'sc-check-label',
            style: `color: ${done ? accent : COLORS.textMuted};`,
        }));
        check.connect('clicked', () => this._setStatus(item.id, done ? 'todo' : 'done'));
        top.add_child(check);

        const titleButton = new St.Button({
            x_expand: true,
            style_class: 'sc-card-title-button',
            can_focus: true,
        });
        const title = new St.Label({
            text: item.title,
            style_class: 'sc-card-title',
            x_expand: true,
            style: `color: ${done ? COLORS.textMuted : text};`,
        });
        title.get_clutter_text().set_line_wrap(true);
        title.get_clutter_text().set_ellipsize(Pango.EllipsizeMode.NONE);
        const titleBox = new St.BoxLayout({
            x_expand: true,
            style_class: 'sc-card-title-box',
        });
        titleBox.add_child(title);
        titleBox.add_child(new St.Label({
            text: '✎',
            style_class: 'sc-edit-pencil',
        }));
        titleButton.set_child(titleBox);
        titleButton.connect('clicked', () => this._openEditDialog(item));
        top.add_child(titleButton);

        const remove = new St.Button({
            style_class: 'sc-del',
            can_focus: true,
        });
        remove.set_child(new St.Label({
            text: '×',
            style_class: 'sc-del-label',
        }));
        remove.connect('clicked', () => this._confirmDelete(item));
        top.add_child(remove);
        card.add_child(top);

        card.add_child(new St.Label({
            text: (item.recurring ? '↻ ' : '') + metaText(item),
            style_class: 'sc-card-meta',
            style: `color: ${COLORS.textMuted};`,
        }));
        if (item.notes) {
            const notes = new St.Label({
                text: item.notes,
                style_class: 'sc-card-notes',
                style: `color: ${COLORS.textMuted};`,
            });
            notes.get_clutter_text().set_line_wrap(true);
            notes.get_clutter_text().set_ellipsize(Pango.EllipsizeMode.NONE);
            card.add_child(notes);
        }

        let actionText = '';
        let actionStatus = '';
        if (item.status === 'todo') {
            actionText = '开始';
            actionStatus = 'doing';
        } else if (item.status === 'doing') {
            actionText = '退回待办';
            actionStatus = 'todo';
        } else {
            actionText = '重新打开';
            actionStatus = 'todo';
        }
        if (actionText) {
            const actions = new St.BoxLayout({style_class: 'sc-card-actions'});
            const button = new St.Button({style_class: 'sc-action', can_focus: true});
            button.set_child(new St.Label({
                text: actionText,
                style_class: 'sc-action-label',
                style: `color: ${accent};`,
            }));
            button.connect('clicked', () => this._setStatus(item.id, actionStatus));
            actions.add_child(button);
            card.add_child(actions);
        }
        return card;
    }

    // ------------------------------------------------------------ 操作

    async _setStatus(id, status) {
        try {
            const data = await this._api('PATCH', `/api/schedules/${id}`, {status});
            if (data.schedule)
                this._items = this._items.map((it) => it.id === id ? data.schedule : it);
            this._sortItems();
            this._render();
        } catch (e) {
            debug('set status failed', {id, status, error: String(e.message ?? e)});
            Main.notify('日程', `更新失败：${e.message ?? e}`);
        }
    }

    _confirmDelete(item) {
        if (this._dialog || this._deleteDialog)
            return;

        const dialog = new ModalDialog({
            styleClass: 'sc-dialog',
            destroyOnClose: true,
        });
        this._deleteDialog = dialog;

        const content = new St.BoxLayout({
            vertical: true,
            style_class: 'sc-dialog-content',
            width: 320,
        });
        const title = new St.Label({
            text: `删除「${item.title}」？`,
            style_class: 'sc-dialog-title',
        });
        title.get_clutter_text().set_line_wrap(true);
        content.add_child(title);
        content.add_child(new St.Label({
            text: '删除后无法恢复。',
            style_class: 'sc-dialog-hint',
        }));
        dialog.contentLayout.add_child(content);

        dialog.addButton({
            label: '取消',
            action: () => dialog.close(),
            key: Clutter.KEY_Escape,
        });
        dialog.addButton({
            label: '删除',
            action: () => {
                dialog.close();
                this._deleteSchedule(item.id);
            },
        });
        dialog.connect('closed', () => {
            if (this._deleteDialog === dialog)
                this._deleteDialog = null;
        });
        if (!dialog.open()) {
            this._deleteDialog = null;
            dialog.destroy();
        }
    }

    async _deleteSchedule(id) {
        try {
            await this._api('DELETE', `/api/schedules/${id}`);
            this._items = this._items.filter((it) => it.id !== id);
            this._sortItems();
            this._render();
            debug('deleted', {id});
        } catch (e) {
            debug('delete failed', {id, error: String(e.message ?? e)});
            Main.notify('日程', `删除失败：${e.message ?? e}`);
        }
    }

    _navMonth(delta) {
        const y = this._month.getFullYear();
        const m = this._month.getMonth();
        this._month = new Date(y, m + delta, 1);
        const now = new Date();
        const sameMonth = this._month.getFullYear() === now.getFullYear()
            && this._month.getMonth() === now.getMonth();
        this._selectedDate = sameMonth
            ? dateKey(now)
            : dateKey(new Date(this._month.getFullYear(), this._month.getMonth(), 1));
        this._render();
    }

    _defaultStart() {
        const selected = new Date(`${this._selectedDate}T00:00:00`);
        if (dateKey(selected) === dateKey(new Date())) {
            const now = new Date();
            const start = new Date(now);
            start.setSeconds(0, 0);
            if (now.getMinutes() < 30)
                start.setMinutes(30);
            else
                start.setHours(start.getHours() + 1, 0, 0, 0);
            return start;
        }
        return new Date(selected.getFullYear(), selected.getMonth(), selected.getDate(),
            9, 0, 0, 0);
    }

    _setDialogRepeat(value) {
        if (!(value in REPEAT_LABELS))
            value = 'none';
        this._dialogRepeatValue = value;
        if (this._dialogRepeatLabel)
            this._dialogRepeatLabel.set_text(`重复：${REPEAT_LABELS[value]} ▾`);
        if (this._dialogRepeatItems) {
            for (const [key, item] of Object.entries(this._dialogRepeatItems)) {
                if (key === value)
                    item.add_style_class_name('active');
                else
                    item.remove_style_class_name('active');
            }
        }
        if (this._dialogWeekdayEntry)
            this._dialogWeekdayEntry.visible = value === 'weekly';
    }

    _dateRow(entry, allowTime = false) {
        const row = new St.BoxLayout({
            x_expand: true,
            style_class: 'sc-date-row',
        });
        row.add_child(entry);
        const button = new St.Button({
            style_class: 'sc-date-pick',
            can_focus: true,
        });
        button.set_child(new St.Label({
            text: '⚙',
            style_class: 'sc-date-pick-label',
        }));
        button.connect('clicked', () => this._openDatePicker(entry, allowTime));
        row.add_child(button);
        return row;
    }

    _openDatePicker(entry, allowTime = false) {
        if (!this._dialogPicker)
            return;
        if (this._dialogPickerEntry === entry && this._dialogPicker.visible) {
            this._closeDatePicker();
            return;
        }
        const parsed = parseLocal(entry.get_text().trim());
        const seed = parsed ?? new Date();
        this._dialogPickerEntry = entry;
        this._dialogPickerMonth = new Date(seed.getFullYear(), seed.getMonth(), 1);
        this._dialogPickerDate = dateKey(seed);
        this._dialogPickerTime = {
            hour: seed.getHours(),
            minute: seed.getMinutes(),
        };
        this._dialogPickerWithTime = !!allowTime
            && (this._dialogRepeatValue === 'none' || inputHasTime(entry.get_text()));
        this._dialogPickerSeq++;
        this._dialogPicker.show();
        this._renderDatePicker();
    }

    _closeDatePicker() {
        if (this._dialogPicker) {
            this._dialogPicker.hide();
            this._dialogPicker.destroy_all_children();
        }
        this._dialogPickerEntry = null;
        this._dialogPickerMonth = null;
        this._dialogPickerDate = null;
        this._dialogPickerTime = null;
        this._dialogPickerWithTime = false;
        this._dialogPickerSeq++;
    }

    _shiftDatePicker(delta) {
        if (!this._dialogPickerMonth)
            return;
        this._dialogPickerMonth = new Date(
            this._dialogPickerMonth.getFullYear(),
            this._dialogPickerMonth.getMonth() + delta, 1);
        this._renderDatePicker();
    }

    _applyDatePicker() {
        const entry = this._dialogPickerEntry;
        const date = this._dialogPickerDate;
        if (!entry || !date)
            return;
        if (this._dialogPickerWithTime) {
            const {hour, minute} = this._dialogPickerTime;
            entry.set_text(`${date} ${pad2(hour)}:${pad2(minute)}`);
        } else {
            entry.set_text(date);
        }
        this._closeDatePicker();
    }

    _buildTimeWheel(kind, count, seq) {
        const wrap = new St.BoxLayout({
            vertical: true,
            x_expand: true,
            style_class: 'sc-picker-wheel',
        });
        wrap.add_child(new St.Label({
            text: kind === 'hour' ? '时' : '分',
            style_class: 'sc-picker-wheel-label',
            x_align: Clutter.ActorAlign.CENTER,
        }));
        const scroll = new St.ScrollView({
            style_class: 'sc-picker-wheel-scroll',
            hscrollbar_policy: St.PolicyType.NEVER,
            vscrollbar_policy: St.PolicyType.NEVER,
            x_expand: true,
        });
        const items = new St.BoxLayout({
            vertical: true,
            style_class: 'sc-picker-wheel-box',
        });
        const selected = this._dialogPickerTime[kind];
        for (let i = 0; i < count; i++) {
            const button = new St.Button({
                style_class: 'sc-picker-time-item',
                can_focus: true,
            });
            button.set_child(new St.Label({
                text: pad2(i),
                style_class: 'sc-picker-time-label',
                x_align: Clutter.ActorAlign.CENTER,
                style: `color: ${i === selected ? COLORS.accent : COLORS.text};`,
            }));
            button.connect('clicked', () => {
                this._dialogPickerTime[kind] = i;
                this._renderDatePicker();
            });
            items.add_child(button);
        }
        scroll.set_child(items);
        wrap.add_child(scroll);
        GLib.idle_add(GLib.PRIORITY_DEFAULT, () => {
            if (this._dialogPickerSeq !== seq)
                return GLib.SOURCE_REMOVE;
            const adj = scroll.vadjustment ?? scroll.vscroll.adjustment;
            if (adj)
                adj.set_value(selected * 24);
            return GLib.SOURCE_REMOVE;
        });
        return wrap;
    }

    _renderDatePicker() {
        const box = this._dialogPicker;
        const month = this._dialogPickerMonth;
        if (!box || !month)
            return;

        const seq = ++this._dialogPickerSeq;
        box.destroy_all_children();
        const y = month.getFullYear();
        const m = month.getMonth();

        const head = new St.BoxLayout({x_expand: true, style_class: 'sc-picker-head'});
        const prev = new St.Button({style_class: 'sc-picker-nav', can_focus: true});
        prev.set_child(new St.Label({text: '‹', style_class: 'sc-picker-nav-label'}));
        prev.connect('clicked', () => this._shiftDatePicker(-1));
        head.add_child(prev);

        head.add_child(new St.Label({
            text: `${y}年${m + 1}月`,
            style_class: 'sc-picker-month',
            x_expand: true,
            x_align: Clutter.ActorAlign.CENTER,
        }));

        const next = new St.Button({style_class: 'sc-picker-nav', can_focus: true});
        next.set_child(new St.Label({text: '›', style_class: 'sc-picker-nav-label'}));
        next.connect('clicked', () => this._shiftDatePicker(1));
        head.add_child(next);
        box.add_child(head);

        const weekdays = new St.BoxLayout({x_expand: true, style_class: 'sc-picker-weekdays'});
        for (const name of ['一', '二', '三', '四', '五', '六', '日']) {
            weekdays.add_child(new St.Label({
                text: name,
                style_class: 'sc-picker-weekday',
                x_expand: true,
                x_align: Clutter.ActorAlign.CENTER,
            }));
        }
        box.add_child(weekdays);

        const grid = new St.Widget({
            layout_manager: new Clutter.GridLayout({
                column_spacing: 2,
                row_spacing: 2,
                column_homogeneous: true,
            }),
            x_expand: true,
            style_class: 'sc-picker-grid',
        });

        const selectedKey = this._dialogPickerDate;
        const todayKey = dateKey(new Date());
        const first = new Date(y, m, 1);
        const offset = (first.getDay() + 6) % 7;

        for (let i = 0; i < 42; i++) {
            const d = new Date(y, m, 1 - offset + i);
            const key = dateKey(d);
            const active = key === selectedKey || key === todayKey;
            const color = active
                ? COLORS.accent
                : (d.getMonth() === m ? COLORS.text : COLORS.textMuted);
            const day = new St.Button({
                style_class: 'sc-picker-day',
                can_focus: true,
            });
            day.set_child(new St.Label({
                text: String(d.getDate()),
                style_class: 'sc-picker-day-label',
                x_align: Clutter.ActorAlign.CENTER,
                style: `color: ${color};`,
            }));
            day.connect('clicked', () => {
                this._dialogPickerDate = key;
                this._renderDatePicker();
            });
            grid.layout_manager.attach(day, i % 7, Math.floor(i / 7), 1, 1);
        }
        box.add_child(grid);

        if (this._dialogPickerWithTime) {
            const timeRow = new St.BoxLayout({
                x_expand: true,
                style_class: 'sc-picker-time',
            });
            timeRow.add_child(this._buildTimeWheel('hour', 24, seq));
            timeRow.add_child(this._buildTimeWheel('minute', 60, seq));
            box.add_child(timeRow);
        }

        const confirm = new St.Button({
            style_class: 'sc-picker-confirm',
            can_focus: true,
            x_align: Clutter.ActorAlign.END,
        });
        confirm.set_child(new St.Label({
            text: '确定',
            style_class: 'sc-picker-confirm-label',
        }));
        confirm.connect('clicked', () => this._applyDatePicker());
        box.add_child(confirm);
    }

    _openAddDialog(preset = null, prompt = false, editing = null) {
        if (this._dialog)
            return;

        const defaultStart = this._defaultStart();
        const defaultEnd = new Date(defaultStart.getTime() + 3600 * 1000);
        const startText = editing
            ? (editing.recurring
                ? `${editing.repeat_start}${editing.start_time ? ` ${String(editing.start_time).slice(0, 5)}` : ''}`
                : storedStart(editing))
            : (preset?.start ?? formatDateTime(defaultStart));
        const endText = editing
            ? (editing.recurring
                ? (editing.end_time ? `${editing.repeat_start} ${String(editing.end_time).slice(0, 5)}` : '')
                : (editing.end_at ? storedDateTime(editing.end_at) : ''))
            : (preset ? (preset.end ?? '') : formatDateTime(defaultEnd));
        const titleText = editing ? editing.title : (preset?.title ?? '');
        const notesText = editing ? (editing.notes ?? '') : (preset?.notes ?? '');
        const repeatText = editing?.recurring ? (editing.repeat_freq ?? '') : '';
        const weekdayText = editing?.recurring ? weekdayTextFromArray(editing.repeat_weekdays) : '';
        const repeatUntilText = editing?.recurring ? (editing.repeat_until ?? '') : '';

        const dialog = new ModalDialog({
            styleClass: 'sc-dialog',
            destroyOnClose: true,
        });
        this._dialog = dialog;
        this._dialogBusy = false;
        this._dialogEditingId = editing ? editing.id : null;

        const content = new St.BoxLayout({
            vertical: true,
            style_class: 'sc-dialog-content',
            width: 360,
        });
        content.add_child(new St.Label({
            text: editing ? (editing.recurring ? '编辑周期任务' : '编辑日程') : (prompt ? '检测到日期，是否添加日程？' : '添加日程'),
            style_class: 'sc-dialog-title',
        }));
        if (prompt) {
            content.add_child(new St.Label({
                text: '已根据复制的内容自动填写，可直接修改后添加。',
                style_class: 'sc-dialog-hint',
            }));
        }

        const titleEntry = new St.Entry({
            hint_text: '标题',
            text: titleText,
            x_expand: true,
        });
        const startEntry = new St.Entry({
            hint_text: '开始（YYYY-MM-DD [HH:MM]）',
            text: startText,
            x_expand: true,
        });
        const endEntry = new St.Entry({
            hint_text: '结束（可选）',
            text: endText,
            x_expand: true,
        });
        const notesEntry = new St.Entry({
            hint_text: '备注（可选）',
            text: notesText,
            x_expand: true,
        });
        const repeatButton = new St.Button({
            x_expand: true,
            style_class: 'sc-repeat-button',
            can_focus: true,
        });
        const repeatLabel = new St.Label({
            text: '重复：不重复 ▾',
            style_class: 'sc-repeat-label',
            x_expand: true,
            x_align: Clutter.ActorAlign.START,
        });
        repeatButton.set_child(repeatLabel);
        const repeatUntilEntry = new St.Entry({
            hint_text: '周期结束日期（YYYY-MM-DD）',
            text: repeatUntilText,
            x_expand: true,
        });
        const weekdayEntry = new St.Entry({
            hint_text: '每周几（如 二三四，留空按开始日）',
            text: weekdayText,
            x_expand: true,
            visible: repeatText === 'weekly',
        });
        this._dialogWeekdayEntry = weekdayEntry;
        const picker = new St.BoxLayout({
            vertical: true,
            style_class: 'sc-date-picker',
            visible: false,
        });
        this._dialogPicker = picker;
        this._dialogPickerEntry = null;
        this._dialogPickerMonth = null;

        this._dialogRepeatLabel = repeatLabel;
        this._dialogRepeatButton = repeatButton;
        this._dialogRepeatItems = {};
        const repeatOptions = new St.BoxLayout({
            vertical: true,
            style_class: 'sc-repeat-options',
            visible: false,
        });
        this._dialogRepeatOptions = repeatOptions;
        for (const [value, label] of REPEAT_OPTIONS) {
            const option = new St.Button({
                style_class: 'sc-repeat-option',
                can_focus: true,
            });
            option.set_child(new St.Label({
                text: label,
                style_class: 'sc-repeat-option-label',
            }));
            option.connect('clicked', () => {
                this._setDialogRepeat(value);
                repeatOptions.hide();
            });
            repeatOptions.add_child(option);
            this._dialogRepeatItems[value] = option;
        }
        repeatButton.connect('clicked', () => {
            repeatOptions.visible = !repeatOptions.visible;
        });
        if (editing && !editing.recurring)
            repeatButton.set_reactive(false);

        content.add_child(titleEntry);
        content.add_child(this._dateRow(startEntry, true));
        content.add_child(this._dateRow(endEntry, true));
        content.add_child(notesEntry);
        content.add_child(repeatButton);
        content.add_child(repeatOptions);
        content.add_child(weekdayEntry);
        content.add_child(this._dateRow(repeatUntilEntry));
        content.add_child(picker);

        const errorLabel = new St.Label({
            text: '',
            style_class: 'sc-dialog-error',
        });
        content.add_child(errorLabel);
        dialog.contentLayout.add_child(content);

        this._dialogEntries = {
            title: titleEntry,
            start: startEntry,
            end: endEntry,
            notes: notesEntry,
            repeatUntil: repeatUntilEntry,
        };
        this._dialogError = errorLabel;
        this._setDialogRepeat(repeatText || 'none');

        dialog.addButton({
            label: prompt ? '忽略' : '取消',
            action: () => dialog.close(),
            key: Clutter.KEY_Escape,
        });
        this._dialogAddButton = dialog.addButton({
            label: editing ? '保存' : (prompt ? '添加日程' : '添加'),
            action: () => this._submitDialog(),
            // 剪贴板弹窗是自动出现的，不给默认回车键，避免手滑直接添加；普通 ＋ / 编辑弹窗保留默认。
            default: !prompt,
        });
        dialog.setInitialKeyFocus(titleEntry);
        dialog.connect('closed', () => {
            this._dialogRepeatItems = null;
            this._dialogRepeatLabel = null;
            this._dialogRepeatButton = null;
            this._dialogRepeatOptions = null;
            this._dialogWeekdayEntry = null;
            this._dialogRepeatValue = 'none';
            this._dialogPicker = null;
            this._dialogPickerEntry = null;
            this._dialogPickerMonth = null;
            this._dialogPickerDate = null;
            this._dialogPickerTime = null;
            this._dialogPickerWithTime = false;
            this._dialogPickerSeq++;
            if (this._dialog === dialog) {
                this._dialog = null;
                this._dialogEntries = null;
                this._dialogError = null;
                this._dialogAddButton = null;
                this._dialogBusy = false;
                this._dialogEditingId = null;
            }
        });
        if (!dialog.open()) {
            this._dialogRepeatItems = null;
            this._dialogRepeatLabel = null;
            this._dialogRepeatButton = null;
            this._dialogRepeatOptions = null;
            this._dialogWeekdayEntry = null;
            this._dialogRepeatValue = 'none';
            this._dialogPicker = null;
            this._dialogPickerEntry = null;
            this._dialogPickerMonth = null;
            this._dialogPickerDate = null;
            this._dialogPickerTime = null;
            this._dialogPickerWithTime = false;
            this._dialogPickerSeq++;
            this._dialog = null;
            this._dialogEntries = null;
            this._dialogError = null;
            this._dialogAddButton = null;
            this._dialogEditingId = null;
            dialog.destroy();
            return;
        }
        debug('dialog open', {prompt, editing: !!editing});
    }

    _openEditDialog(item) {
        this._openAddDialog(null, false, item);
    }

    async _submitDialog() {
        const dialog = this._dialog;
        const entries = this._dialogEntries;
        const editingId = this._dialogEditingId;
        if (!dialog || !entries || this._dialogBusy)
            return;

        const title = entries.title.get_text().trim();
        const startText = entries.start.get_text().trim();
        const endText = entries.end.get_text().trim();
        const notes = entries.notes.get_text().trim();
        const repeat = this._dialogRepeatValue;
        const repeatUntilText = entries.repeatUntil.get_text().trim();
        const repeatWeekdays = repeat === 'weekly'
            ? parseWeekdayText(this._dialogWeekdayEntry?.get_text() ?? '')
            : [];
        const fail = (text) => {
            if (this._dialogError)
                this._dialogError.set_text(text);
        };

        if (!title) {
            fail('先填标题');
            return;
        }
        if (!startText) {
            fail('先填开始时间');
            return;
        }
        const startDate = parseLocal(startText);
        if (!startDate) {
            fail('开始时间格式应为 YYYY-MM-DD 或 YYYY-MM-DD HH:MM');
            return;
        }
        if (repeat === null) {
            fail('频率只能是每天 / 每周 / 每月 / 每年，或留空不重复');
            return;
        }
        const editingItem = editingId
            ? this._items.find((it) => String(it.id) === String(editingId))
            : null;
        const startHasTime = inputHasTime(startText);
        let startTimeValue = null;
        let endTimeValue = null;
        let endDate = null;
        if (repeatWeekdays === null) {
            fail('重复星期只能是 一 到 日，例如二三四');
            return;
        }
        if (repeat !== 'none') {
            if (editingItem && !editingItem.recurring) {
                fail('已有日程不能改成周期任务，请新建一个周期任务');
                return;
            }
            if (!repeatUntilText) {
                fail('周期任务需要填写结束日期');
                return;
            }
            const repeatUntil = parseLocal(repeatUntilText);
            if (!repeatUntil) {
                fail('周期结束日期格式应为 YYYY-MM-DD');
                return;
            }
            if (dateKey(repeatUntil) < dateKey(startDate)) {
                fail('周期结束日期不能早于开始日期');
                return;
            }
            if (startHasTime) {
                startTimeValue = formatTime(startDate);
                if (endText) {
                    endDate = parseLocal(endText);
                    if (!endDate) {
                        fail('结束时间格式应为 YYYY-MM-DD 或 YYYY-MM-DD HH:MM');
                        return;
                    }
                    if (endDate < startDate) {
                        fail('结束时间不能早于开始时间');
                        return;
                    }
                    endTimeValue = formatTime(endDate);
                }
            } else if (endText) {
                fail('全天周期任务不需要结束时间');
                return;
            }
        } else if (editingItem?.recurring) {
            fail('周期任务不能改成不重复，请删除后新建');
            return;
        } else if (endText) {
            endDate = parseLocal(endText);
            if (!endDate) {
                fail('结束时间格式应为 YYYY-MM-DD 或 YYYY-MM-DD HH:MM');
                return;
            }
            if (endDate < startDate) {
                fail('结束时间不能早于开始时间');
                return;
            }
        }

        this._dialogBusy = true;
        this._dialogAddButton?.set_reactive(false);
        fail(editingId ? '保存中…' : '添加中…');
        try {
            const body = repeat !== 'none'
                ? {
                    title,
                    start_at: dateKey(startDate),
                    start_time: startHasTime ? startTimeValue : null,
                    end_time: startHasTime ? endTimeValue : null,
                    all_day: !startHasTime,
                    notes,
                    repeat_freq: repeat,
                    repeat_until: dateKey(parseLocal(repeatUntilText)),
                    repeat_weekdays: repeatWeekdays,
                }
                : {
                    title,
                    start_at: startText,
                    end_at: endText || null,
                    notes,
                };
            const data = editingId
                ? await this._api('PATCH', `/api/schedules/${editingId}`, body)
                : await this._api('POST', '/api/schedules', body);
            if (data.schedule) {
                this._items = this._items.filter((it) => String(it.id) !== String(data.schedule.id));
                this._items.push(data.schedule);
                this._sortItems();
            }
            const chosen = data.schedule?.start_at
                ? new Date(String(data.schedule.start_at).replace(' ', 'T'))
                : startDate;
            this._selectedDate = dateKey(chosen);
            this._month = monthOf(chosen);
            if (this._dialog === dialog) {
                this._dialog = null;
                this._dialogEntries = null;
                this._dialogError = null;
                this._dialogAddButton = null;
                this._dialogEditingId = null;
                dialog.close();
            }
            this._render();
            debug(editingId ? 'edited' : 'added', {title, start: startText});
        } catch (e) {
            if (this._dialog === dialog)
                fail(`${editingId ? '保存失败' : '添加失败'}：${e.message ?? e}`);
        } finally {
            if (this._dialog === dialog) {
                this._dialogBusy = false;
                this._dialogAddButton?.set_reactive(true);
            }
        }
    }
}
