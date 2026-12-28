# 桌面扩展：开发 / 调试 / 部署

这个项目有三个独立的 GNOME Shell 扩展，源码都在 `extension/` 下：

- `desktop-widget@local` —— 时钟 + 天气挂件（时钟是 Cairo 表盘，天气是 4×2 表格）
- `quick-access@local` —— 快捷访问面板
- `schedule@local` —— 日程表 / 看板挂件，右上角可在桌面添加日程（数据来自 `schedule_server.py`）

网页端有一张「桌面蒙版」，可以拖拽移动 / 缩放这三个组件，也可以添加 / 移除组件。
布局统一存在 `~/.config/desktop-widget/layout.json`，三个扩展都监听这个文件并实时应用。

**不要直接改 `~/.local/share/gnome-shell/extensions/` 里的副本**。改源码后用 `install.sh` 覆盖。

## 目录

```
extension/
├── shared/                     # 三个扩展共用的工具库（单一来源）
│   ├── appearance.js           # 窗口颜色 / 透明度 / 圆角 / Cairo 调色
│   ├── debug.js                # createDebug(prefix, {filePath, maxLines})
│   ├── drag.js                 # DragHelper：鼠标拖动（可 enable/disable）
│   ├── geometry.js             # clampToBounds：夹到屏幕内
│   ├── layout.js               # layout.json / screen.json 读写 + LayoutWatcher
│   ├── paths.js                # 读 install.sh 写的 paths.json，定位项目根目录
│   ├── storage.js              # 文本 / JSON 读写
│   ├── theme.css               # CSS 主题色（颜色规则）
│   ├── theme.js                # JS / Cairo 主题色
│   └── window.js               # DesktopWindow：拖动 + 写 layout.json + 夹边界
├── desktop-widget@local/       # 时钟 + 天气扩展
│   ├── metadata.json
│   ├── extension.js            # enable/disable、时钟、天气、布局
│   ├── stylesheet.css
│   └── lib/
│       ├── clock.js            # 纯 Cairo 画表盘
│       ├── weather.js          # weather.sh --json → 4×2 表格行
│       └── shared -> ../../shared
├── quick-access@local/         # 快捷访问扩展
│   ├── metadata.json
│   ├── extension.js
│   ├── stylesheet.css
│   └── lib/
│       └── shared -> ../../shared
├── schedule@local/             # 日程挂件
│   ├── metadata.json
│   ├── extension.js
│   ├── stylesheet.css
│   └── lib/
│       ├── detect.js           # 剪贴板日期/时间识别（纯 JS，可 node 测试）
│       └── shared -> ../../shared
├── tools/
│   ├── preview-clock.js        # 表盘渲染成 PNG
│   ├── inspect-clock.js        # 打印角度 / 指针落点
│   ├── inspect-weather.js      # 打印天气表格样例
│   └── build_css.py            # 把 shared/theme.css 内联进安装后的 stylesheet.css
├── install.sh                  # 安装扩展、写 paths.json
└── README.md
```

- 公共代码只写在 `shared/`；各扩展里的 `lib/shared` 是指向它的符号链接；
  `install.sh` 用 `cp -rL` 把共享文件实际复制进扩展目录（热重载要把整个目录带走）；
- 改 `shared/` 后也要 `./install.sh`，三个扩展会一起更新并热重载。

## 公用工具库

| 文件 | 导出 | 谁在用 |
|---|---|---|
| `appearance.js` | `applyPanelStyle` / `clockColorsFromStyle` / `cssRgba` / `rgbaArray` | 三个扩展 |
| `debug.js` | `createDebug(prefix, {filePath?, maxLines?})` | 三个扩展 |
| `drag.js` | `DragHelper(moveActor, {dragActor?, onDrop?})` | desktop-widget（经 DesktopWindow）、quick-access / schedule（标题栏） |
| `geometry.js` | `clampToBounds(x, y, w, h, bounds, margin?)` | 三个扩展 |
| `layout.js` | `readComponent` / `updateComponent` / `writeScreenSize` / `LayoutWatcher` | 三个扩展 |
| `layout.js` 的 `readComponent` | 返回 `{x,y,w,h,locked?,style?}` | 三个扩展 |
| `paths.js` | `projectRoot()` / `projectPath(...parts)` | desktop-widget / quick-access |
| `storage.js` | `readTextFile` / `writeTextFile` / `readJsonFile` / `writeJsonFile` | desktop-widget / quick-access |
| `theme.css` | `.theme-panel`、`.theme-text`、`.theme-accent`、`.theme-error` 等颜色类 | 三个扩展 |
| `theme.js` | `COLORS`（CSS 字符串 + Cairo 用的 `[r,g,b,a]`）、`CLOCK_ALPHAS` | desktop-widget / quick-access / schedule |
| `window.js` | `DesktopWindow(actor, componentId)`，含 `setLocked()` | desktop-widget（以后别的挂件也可用） |

`DragHelper` 的事件协议：`button-press-event` 记下 stage 起点和 actor 的 x/y，
`motion-event` 按增量移动 actor，`button-release-event` 调 `onDrop(x, y)`；
只处理鼠标左键。`DesktopWindow` 在 `onDrop` 里夹边界，把 actor 写成相对主显示器的
`x/y`，再更新 `layout.json`。

## 布局、属性与组件

### layout.json

`~/.config/desktop-widget/layout.json` 是**唯一的位置 / 尺寸 / 窗口属性来源**，网页编辑器和
Shell 内拖动都写它。结构：

```json
{
  "version": 1,
  "screen": {"w": 1920, "h": 1200},
  "components": {
    "desktop-widget": {
      "x": 1491, "y": 54, "w": 336, "h": 380,
      "locked": false,
      "style": {
        "bg": "#17100c", "bgAlpha": 0.34,
        "border": "#ffb45c", "borderAlpha": 0.28,
        "borderWidth": 1, "radius": 28, "opacity": 1,
        "text": "#fff1df",
        "clockFace": "#120c08", "clockRing": "#ffb45c",
        "clockTick": "#ffd08a", "clockHand": "#fff6e8",
        "clockSecond": "#ff6b4a"
      }
    },
    "quick-access": {
      "x": 1488, "y": 435, "w": 336, "h": 380,
      "locked": false,
      "style": {
        "bg": "#1a120d", "bgAlpha": 0.58,
        "border": "#ffb45c", "borderAlpha": 0.26,
        "borderWidth": 1, "radius": 16, "opacity": 1,
        "text": "#fff1df", "accent": "#ffb45c"
      }
    },
    "schedule": {
      "x": 475, "y": 461, "w": 420, "h": 560,
      "locked": false,
      "style": {
        "bg": "#1a120d", "bgAlpha": 0.58,
        "border": "#ffb45c", "borderAlpha": 0.26,
        "borderWidth": 1, "radius": 16, "opacity": 1,
        "text": "#fff1df", "accent": "#ffb45c"
      }
    }
  }
}
```

- `x/y/w/h` 都是**主显示器内的相对像素**，左上角为 `(0, 0)`；
- 组件 id 与扩展 UUID 的对应关系、默认 / 最小尺寸、默认窗口属性登记在
  `app.py` 的 `COMPONENTS` 和 `STYLE_DEFAULTS`；
- `app.py` 在读取布局时会把默认 `style` 补全并写回 `layout.json`，所以扩展总能拿到完整的
  `style`；网页保存布局后，扩展的 `LayoutWatcher`（150ms 去抖）会重新读文件并应用；
- Shell 内拖动后，扩展把新的相对 `x/y` 写回 `layout.json`，网页下次读取时能看到；
- `screen.json` 由 desktop-widget / schedule 扩展在主屏尺寸变化时写入，网页端用它作为蒙版尺寸；
  如果 `screen.json` 不存在，网页端退回浏览器报告的屏幕尺寸；
- 旧的 `~/.config/desktop-widget/pos.json` 和 `~/.config/quick-access/pos.json`
  只在 `layout.json` 还没有对应组件时用来做一次迁移，之后不再读取。

### 窗口属性（style）

每个组件的 `style` 字段由 `app.py` 校验 / 夹紧，扩展用 `appearance.js` 写成 inline style：

| 字段 | 范围 / 说明 |
|---|---|
| `bg`、`bgAlpha` | 面板背景色 + 透明度（0–1） |
| `border`、`borderAlpha`、`borderWidth` | 边框颜色、透明度、宽度（0–6px） |
| `radius` | 圆角（0–48px） |
| `opacity` | 整窗不透明度（0–1） |
| `text` | 文字颜色（天气表格 / 快捷访问条目） |
| `accent` | 快捷访问（标题 / 图标）和日程（视图按钮 / 选中日期 / 勾选 / 加号）强调色 |
| `clockFace` / `clockRing` / `clockTick` / `clockHand` / `clockSecond` | 仅天气：表盘各部分颜色；透明度沿用 `CLOCK_ALPHAS` |

- 面板用 `applyPanelStyle()` 设 inline 的 `background-color` / `border-*` / `border-radius` /
  `color` / `opacity`；
- 天气表格标签、快捷访问名称和图标额外写 inline `color`，避免旧的 `theme-text` /
  `dw-cell` 规则残留时盖住新颜色；
- `locked: true` 会禁用 `DragHelper`：天气通过 `DesktopWindow.setLocked()`，快捷访问和日程
  直接 `disable()` 标题栏拖动；
- 颜色 / 透明度存在 `layout.json` 后优先于 `theme.css`；改 `theme.css` 只影响没有
  style 的兜底或通用悬停 / 错误样式。

### 天气文字溢出滚动

天气表格的列宽由面板内容区限制：`_position()` 用 `theme node` 的 padding / border 算出
`gridWidth`，再 `set_width()` 给网格；列宽由 `(gridWidth - WEATHER_COL_SPACING) / 2` 得到。
每个单元格是一个 `St.BoxLayout` 裁切盒（`clip_to_allocation`）+ 内部 `St.Label`：

- 静止时标签宽度等于列宽，`ellipsize: END`、`line-align: center`，短文本居中、长文本在列尾省略；
- `_attachMarquee()` 给裁切盒连接 `enter-event` / `leave-event`，标签本身不改变文字；
- `_startMarquee()` 用内层 `ClutterText` 的 `get_preferred_width(-1)[1]` 和它
  **实际内容宽度** `get_width()` 比较是否溢出（`St.Label` 外层宽度包含 padding；用外框
  宽度会漏掉「只多 1px 但 Pango 已经省略」的截断）；溢出时临时把标签扩到
  `natural + horizontal_padding`、`ellipsize: NONE`、左对齐；
- 定时器每 `MARQUEE_INTERVAL_MS`（30ms）平移 `MARQUEE_STEP_PX`（2px），到
  `natural - contentWidth` 处停 `MARQUEE_PAUSE_TICKS` 拍，再平滑反向回到 0，循环往复；
- 鼠标移开、面板变宽、天气刷新或扩展 disable 时停掉定时器，恢复列宽、省略号和居中。

因为滚动只改 `label.translation_x`、不改 `label.text`，不会出现旧文字残影或逐字跳变；
`_applyCellWidths()` 在面板宽度变化后同步所有标签的静止宽度。裁切盒是 reactive 的，
点击/拖动事件仍会冒泡给面板的 `DragHelper`。

### 组件开关

网页上的「添加 / 移除」按钮会调用 `app.py` 的 `/api/components/toggle`，后者执行：

```bash
gnome-extensions enable  desktop-widget@local
gnome-extensions disable quick-access@local
```

三个扩展在 `COMPONENTS` 里登记后才可被管理。想新增一种组件，需要：

1. 写一个使用同样 layout 约定的扩展；
2. 在 `app.py` 的 `COMPONENTS` 加一条（uuid、默认 / 最小尺寸）；
3. 在扩展里读写自己的组件 id。

### quick-access 的定位

早期版本会扫描背景层去量天气挂件的尺寸。现在拆成独立扩展后，
`quick-access` 不再依赖天气挂件，位置和尺寸都从 `layout.json` 的
`quick-access` 条目读取；没有条目时退回「天气挂件默认位置下方」的默认值。

### 日程挂件（schedule@local）

- 数据来源不是本地 JSON，而是 `http://127.0.0.1:8771/api/schedules`；它由
  `schedule_server.py` + 本机 MySQL 提供，`desktop-schedule.service` 开机自启动；
- 布局条目 id 为 `schedule`，默认 `420×560`、最小 `300×360`，样式字段和其它组件一样；
- 顶部标题区是拖动把手；视图按钮「日程表 / 看板」和右上角「＋」不参与拖动；
- **日程表**：月历 + 选中日期的日程列表；每格显示农历（初一显示月份，闰月显示“闰X月”），关键节日（春节、清明、端午、中秋、国庆、冬至等）替换农历并高亮，选中日期标题带完整农历；月份、今天、日期都能点；
- **顶部日期菜单**：启用时把 GNOME `dateMenu` 的 `_calendar` / TodayButton / 事件区隐藏，在同一位置插入 `_buildCalendar()` 的副本；它与桌面日程挂件共用月份、选中日期和日程数据；顶部还显示 `weather.sh --json` 的当前天气和未来 3 天预报；关闭扩展时恢复原生控件；
- **看板**：待办 / 进行中 / 已完成三列；只显示今天前后 3 天（含今天，按开始/结束日期判断）的日程，避免旧任务堆积；每张卡片的复选框 `☐/☑` 直接改 `done/todo`，
  旁边有「开始 / 退回待办 / 重新打开」状态按钮；不实现拖拽卡片；
- **添加**：`＋` 创建 `ModalDialog`（`resource:///org/gnome/shell/ui/modalDialog.js`），
  填标题、开始 `YYYY-MM-DD [HH:MM]`、结束（可选）、备注；开始可以只写日期（全天）；
  默认按钮是「添加」，Esc 取消；
- **编辑**：点击日程行里的时间 / 标题，或看板卡片的标题，打开「编辑日程」弹窗；标题、开始、结束、备注预填，
  保存走 `PATCH /api/schedules/<id>`，只改这些字段，状态保持不变；`_openAddDialog(..., editing)` 复用同一个弹窗；
- **删除**：日程行和看板卡片右侧都有 `×` 按钮，点击后打开确认弹窗，确认走 `DELETE /api/schedules/<id>`，成功后从本地列表移除并刷新；
- **周期任务**：添加 / 编辑弹窗里的「重复」是下拉菜单（不重复 / 每天 / 每周 / 每月 / 每年），配合「周期结束日期」；选择每周时会出现「每周几」输入（如二三四）；开始 / 结束 / 周期结束日期右侧有 `⚙` 按钮，打开内嵌日历选择日期；开始 / 结束的日历下方带时 / 分滚轮，全天周期任务只显示日期选择；服务端只返回下一次，过去那一次无论是否完成都不再返回。完成后下一次自动回到待办；列表里带 `↻` 标记。周期规则存在独立的 `recurring_tasks` 表，不在 `schedules` 里；
- 所有请求走 `Soup.Session`；扩展每 30 秒刷新一次，添加 / 编辑 / 勾选后立即更新本地列表；
- **剪贴板监视**：`enable()` 后每秒用 `St.Clipboard.get_text(St.ClipboardType.CLIPBOARD, ...)` 读文本；
  第一次只记录当前内容，之后文本变化才用 `lib/detect.js` 的 `detectSchedule()` 识别。发现日期就打开
  `_openAddDialog(detected, true)`：标题 / 开始 / 备注自动填入，识别到时间区间时会同时填结束；
  标题前显示「检测到日期，是否添加日程？」；「忽略」直接关闭，弹窗打开期间新复制的文本不会被消费（关闭后继续处理）；
- 识别参考微信手机版常见表达（见 `lib/detect.js` 顶部注释）：
  - 数字：`YYYY-MM-DD` / `YYYY/MM/DD` / `YYYY.MM.DD` / 两位年 / `YYYYMMDD` / `MM.DD` / `MM-DD` / `MM/DD` / `DD.MM.YYYY` / `MM/DD/YYYY`；
  - 中文：`YYYY年MM月DD日`、`十二月十九日`、`二〇二六年十二月十九日`、`2026年12.19`；
  - 相对：今天 / 明天 / 后天 / 大后天 / 今晚 / 明早 / 明晚 / 周几 / 星期几 / 礼拜几 / 本周 / 下周 / 上周 / 下个月5号 / 月底 / 年初 / 3天后 / 过两天；
  - 英文：`Dec 19, 2026`、`19 Dec 2026`、`December 19`、`today` / `tomorrow`、`Monday` / `next Monday`；
  - 时间：`HH:MM`、`HH:MM:SS`、`HH时MM分`、`上午/下午/晚上/中午/凌晨/傍晚/夜里 + H:MM/点`、中文数字（三点半 / 三点一刻 / 三点三十分）、`3:30 PM`；
  - 时间区间：`15:00-16:00` / `下午3点-5点` / `3:30-4:30 PM`，自动填结束时间；
  - 纯日期自动全天；时间后带 `+08:00` 时区偏移会忽略偏移、按本地时间填；
- 桌面和网页共用同一个后端；**没有时间互斥锁**，后端只校验标题和结束时间不早于开始时间；
- 页面里的月份切换、日期点击、勾选、看板状态按钮全部是本地状态 + PATCH，不会改数据库结构；网页的编辑按钮复用顶部表单，保存时 PATCH；
- 依赖失败时内容区显示「无法连接日程服务」，服务恢复后下个刷新周期自动重试。

`schedule_server.py` 的 MySQL 表由服务启动时自动创建；数据库连接配置在
`~/.config/desktop-schedule/config.json`，不是 `layout.json` 的一部分，也不会被提交。

## 主题色

- CSS 默认值写在 `shared/theme.css`；各扩展的 `stylesheet.css` 顶部有一行
  `/* @include theme.css */`；
- St 的 `@import` 在本机实测不生效，所以 **`install.sh` 会调用 `tools/build_css.py`，
  把 `theme.css` 内联进安装后的 `stylesheet.css`**。改完主题色要跑一次 `./install.sh`；
- 面板通用样式现在优先用 `layout.json` 的 `style`（见上节）；`theme.css` 继续提供
  悬停 / 错误 / 分隔线等通用样式；
- Cairo 表盘默认色在 `shared/theme.js` 的 `COLORS`，各颜色透明度在 `CLOCK_ALPHAS`；
  它们和 `app.py` 的 `STYLE_DEFAULTS`、`theme.css` 是同一套色系，改默认值时三处一起看。

## 三种调试方式

### 1. 纯函数 / 绘制逻辑（不启动 Shell，最快）

```bash
cd /path/to/desktop-widget

gjs -m extension/tools/preview-clock.js                    # 默认 → ~/tmp_files/clock-preview.png
gjs -m extension/tools/preview-clock.js ~/tmp_files/clock.png
gjs -m extension/tools/inspect-clock.js 03:00:00           # 角度 / 指针落点
gjs -m extension/tools/inspect-weather.js                  # 天气表格行
```

想在函数里临时插打印，直接写，`gjs -m` 会打到终端：

```js
console.log('angles =', angles);
console.log('angles(deg) =', angles.hour * 180 / Math.PI);
```

对象建议用 `JSON.stringify(obj)`；临时脚本放 `~/tmp_files/`。跨目录 import 用
`file:///` 绝对 URL，写成普通路径会报 `Module not found`：

```js
import {computeHandAngles} from 'file:///path/to/desktop-widget/extension/desktop-widget@local/lib/clock.js';
```

### 2. 扩展在 GNOME Shell 里跑时（看 journald）

```bash
# 查本次开机以来的
journalctl --user -b -o cat | grep -iE '\[desktop-widget\]|\[quick-access\]|\[schedule\]|Hot Reload' | tail -50

# 实时跟（终端开着）
journalctl --user -b -f -o cat | grep --line-buffered -E '\[desktop-widget\]|\[quick-access\]'
```

代码里用公共库的 `createDebug`：

```js
import {createDebug} from './lib/shared/debug.js';
const debug = createDebug('[desktop-widget]');
debug('weather: ok', {name: data.name});
```

quick-access 会同时写 `~/.config/quick-access/debug.log`：

```js
this._debug = createDebug('[quick-access]', {filePath: DEBUG_LOG_PATH});
```

异常要包起来再 `logError`，journal 里才有堆栈：

```js
try { ... } catch (e) { logError(e, 'desktop-widget: 天气刷新失败'); }
```

> `console.log` 每次重绘都打会刷屏。时钟的 `_drawClock()` 里不要打日志。

### 3. 在线看一眼：Looking Glass

按 `Alt`+`F2`，输入 `lg` 回车：

- **Extensions** 页：看扩展是否报错、状态是否 Enabled；
- **Evaluator** 页：直接在当前 Shell 进程里跑 JS（比如 `Main.layoutManager.primaryMonitor`）；
- 鼠标点目标图标再点画面，可 `inspect()` 某个 actor。

Looking Glass 只用于查看，不能热重载代码。

## 部署（Wayland）

```bash
# 1. 安装三个扩展，并写入 paths.json
cd /path/to/desktop-widget
./extension/install.sh

# 2. 首次启用（写 dconf）
gnome-extensions enable desktop-widget@local
gnome-extensions enable quick-access@local
gnome-extensions enable schedule@local

# 3. 首次安装后注销并重新登录（Wayland 下不能只重启 Shell）
#    登录后：
gnome-extensions info desktop-widget@local     # 看状态是否 ACTIVE
gnome-extensions info quick-access@local
gnome-extensions info schedule@local
journalctl --user -b -o cat | grep -iE '\[desktop-widget\]|\[quick-access\]|\[schedule\]|Hot Reload' | tail -50
```

安装脚本会做三件事：

1. 把 `paths.json` 写到 `~/.config/desktop-widget/paths.json`，内容是项目根目录；
   天气 / 快捷访问通过 `shared/paths.js` 找到 `weather.sh` / `shortcuts.json`，日程扩展用固定的本机 API 地址；
2. 把三个扩展目录（含 `lib/shared` 实际文件）复制到 Shell 扩展目录；
3. 把 `shared/theme.css` 内联进安装后的 `stylesheet.css`。

只改 `weather.sh`、`config.json`、`shortcuts.json` 这类数据不用重装。

### 样式表

GNOME Shell 会在 enable 时**自动加载**扩展目录下的 `stylesheet.css`（以及
`stylesheet-*.css` 变体），disable 时自动卸载。**不要在 `enable()` 里再手动
`load_stylesheet()`**，否则同一份 CSS 会被注册多次，热重载时旧规则残留
（现象：改字号 / 颜色不生效，甚至旧值一直盖住新值）。

### 热重载（可选）

第三方开发工具 `hot-reload@thesalaty.github.io` v0.2.0
（来源 [TheSalaty/gnome-extension-hot-reload](https://github.com/TheSalaty/gnome-extension-hot-reload)，MIT）。

- 监视 `~/.local/share/gnome-shell/extensions/` 下每个扩展的目录；
- 改完源码后跑 `./extension/install.sh`，文件静默约 0.4 秒后自动重载，不用注销；
- 看日志：`journalctl --user -b -o cat | grep -i 'Hot Reload' | tail -20`；
- 手动触发：`gdbus call --session --dest org.gnome.Shell --object-path /io/github/thesalaty/HotReload --method io.github.thesalaty.HotReload.Reload 'desktop-widget@local'`；
- 它依赖 GNOME Shell 内部 API；Shell 大版本升级后若日志报 missing internals，就先别用。

### 嵌套 Shell（本机不可用）

`dbus-run-session gnome-shell --devkit --wayland` 需要 `/usr/libexec/mutter-devkit`，
本机没装、apt 里也没有这个包，所以暂不可用。

## 回退

```bash
gnome-extensions disable desktop-widget@local
gnome-extensions disable quick-access@local
gnome-extensions disable schedule@local
# 或彻底删掉
gnome-extensions uninstall desktop-widget@local
gnome-extensions uninstall quick-access@local
gnome-extensions uninstall schedule@local
```

布局文件在 `~/.config/desktop-widget/layout.json`，可以直接删掉；
下次打开网页会按默认位置重新生成。
