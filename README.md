# desktop-widget

一套自写的 GNOME Shell 桌面挂件：**时钟 + 天气**、**快捷访问**，以及一个本地网页布局编辑器。
网页里有「桌面布局 / 天气 / 快捷访问」三个标签页：在布局标签页里，可以选中组件调整位置、尺寸、
锁定状态和颜色等窗口属性，也可以添加或移除组件。布局和属性写入
`~/.config/desktop-widget/layout.json`，桌面上的两个扩展会实时应用。

> A self-written GNOME Shell desktop widget suite with a local web layout editor.
> Tested on GNOME Shell 50 / Ubuntu 26.04 / Wayland.

![桌面布局编辑器](docs/screenshot.png)

## 功能

- **桌面挂件 `desktop-widget@local`**：190×190 Cairo 模拟表盘 + 4×2 天气表格，天气数据精确到区县；
- **快捷访问 `quick-access@local`**：常用网址 / 文件 / 应用的一键入口，列表可滚动；
- **小标签页**：桌面布局、天气、快捷访问三个功能分成顶部标签，快捷访问内部再分网址 / 文件 / 应用；
- **桌面布局**：蒙版按主显示器像素缩放，拖动改位置，拖右下角改大小；松手自动保存；
- **天气文字滚动**：天气表格里的文字超出列宽时，鼠标悬停到那一格会自动横向平滑滚动，移开恢复居中；
- **窗口属性**：选中组件后可调位置 / 尺寸、锁定、整窗不透明度、背景色 / 透明度、边框色 / 透明度 / 宽度、
  圆角、文字颜色；天气组件还能调表盘底色 / 边圈 / 刻度 / 指针 / 秒针颜色，快捷访问可调标题 / 图标强调色；
- **组件开关**：在网页上移除 / 添加两个组件，对应 `gnome-extensions disable/enable`，立即生效；
- **自动同步**：布局标签页每 4 秒读取一次布局，Shell 里拖动组件后网页也会跟着更新；
- **共享公共库**：拖动、布局、存储、主题色都在 `extension/shared/`，两个扩展不复制代码；
- **纯本地**：Python 标准库 HTTP 服务，只监听 `127.0.0.1`，没有第三方 Python 依赖。

## 环境要求

- Ubuntu 26.04 / GNOME Shell 50（其他版本未测试；扩展使用了 Shell 内部 API）；
- Wayland 会话（本项目在 Wayland 下开发、测试）；
- Python 3.10+（只使用标准库）；
- `curl`、`jq`（`weather.sh` 联网取天气）；
- `gjs`（仅开发工具 `extension/tools/` 需要）；
- 可选：`hot-reload@thesalaty.github.io` 开发热重载扩展。

> ⚠️ 如果安装了 **DING 桌面图标扩展**（`ding@rastersoft.com`），请先禁用。
> DING 会创建铺满屏幕的桌面窗口，盖在背景层之上，导致面板虽然可见但**点不动**。

## 安装

```bash
git clone https://github.com/Ainski/gnome-desktop-widget.git desktop-widget
cd desktop-widget

# 1. 安装两个扩展；同时写入 ~/.config/desktop-widget/paths.json
./extension/install.sh

# 2. 首次启用
gnome-extensions enable desktop-widget@local
gnome-extensions enable quick-access@local

# 3. 首次安装后注销并重新登录（Wayland 下不能只重启 Shell）
#    登录后确认：
gnome-extensions info desktop-widget@local
gnome-extensions info quick-access@local

# 4. 启动本地网页（会自动打开 http://127.0.0.1:8770）
./start.sh
```

- `start.sh` 自动寻找 `python3`；也可以用 `WW_PY=/path/to/python ./start.sh` 指定解释器；
- 换端口：`WW_PORT=8771 ./start.sh`；
- 改完源码后重新跑 `./extension/install.sh`；装了热重载扩展时无需注销，否则仍需注销重登；
- 安装脚本会把 `extension/shared/theme.css` 内联进安装后的 `stylesheet.css`（St 的 `@import` 在本机不生效）；
- 项目改名 / 移动目录后，重新跑一次 `./extension/install.sh` 更新 `paths.json` 即可。

首次运行如果缺少 `config.json`，服务会自动生成一份默认城市配置；`shortcuts.json` 为空也可以从页面添加。
仓库里提供了两个可选示例：

```bash
cp config.example.json config.json
cp shortcuts.example.json shortcuts.json
```

## 使用

### 1. 桌面布局（顶部第一个标签）

- 顶部的组件标签显示当前组件的尺寸，按钮为「移除」/「添加」；
- 在蒙版里**点一下组件**选中它，右侧会出现属性面板；按住组件拖动改位置，拖**右下角**改大小；松手自动保存；
- 蒙版尺寸来自主显示器（`screen.json`）；坐标是主显示器内的相对像素，左上角为 `(0, 0)`；
- 两个组件的默认窗口尺寸统一为 `336×380`；天气组件最小 `260×380`，快捷访问最小 `220×160`，超出屏幕会自动夹回；
- 蒙版是**按真实坐标和尺寸绘制的近似预览**（时钟、天气表格、快捷访问条目），不是桌面截图；
- 布局标签页每 4 秒同步一次外部变化，所以直接在 Shell 里拖动也会反映到网页；切到其他标签页时暂停；
- 写文件：`~/.config/desktop-widget/layout.json`；扩展监听它并实时应用。

#### 窗口属性（右侧属性面板）

选中组件后，属性面板分为几组：

| 分组 | 可调项 |
|---|---|
| 位置与尺寸 | X / Y / 宽 / 高（也可以直接在蒙版里拖） |
| 行为 | 锁定位置与大小；锁定后蒙版不能拖 / 缩放，Shell 内也不能拖动 |
| 窗口外观 | 整窗不透明度、面板背景色 / 透明度、边框颜色 / 透明度 / 宽度、圆角、文字颜色 |
| 表盘（天气） | 表盘底色、边圈、刻度、时针 / 分针、秒针颜色 |
| 强调色（快捷访问） | 标题 / 图标强调色 |

- 修改通过 `POST /api/layout` 写进 `layout.json`，两个扩展的 `LayoutWatcher` 会实时应用；
- “恢复默认外观”会把该组件的颜色 / 边框 / 圆角恢复成 `app.py` 的默认值；
- 颜色属性存在 `layout.json` 的 `style` 里，**优先于**公共 `theme.css`；`theme.css` 继续提供悬停 / 错误 / 分隔线等通用样式，网页自身的配色在 `static/index.html` 的 CSS 变量里；
- 组件 id 与扩展 UUID 的对应关系、默认值、最小尺寸登记在 `app.py` 的 `COMPONENTS` 和 `STYLE_DEFAULTS`。

### 2. 天气

- 搜索框输入城市或区县（如 `嘉定`、`杭州`、`浦东`），点一项写入 `config.json`；
- 桌面挂件每 10 分钟用 `weather.sh --json` 拉一次，排成 4×2 表格；
- 天气文字超出列宽时，鼠标移到那一格上会横向平滑滚动，移开后恢复居中显示；
- 天气组件被移除时，天气数据仍可在网页预览，但桌面不显示。

### 3. 快捷访问（顶部第三个标签）

快捷访问标签页内部还有网址 / 文件 / 应用三个小标签：

| 标签 | 行为 | 目标写法 |
|---|---|---|
| **网址** | `xdg-open`，用默认浏览器打开 | `https://github.com`（只允许 http/https） |
| **文件** | `xdg-open`，用默认程序打开 | 绝对路径或 `~/...`；点「浏览…」有服务端目录选择器 |
| **应用** | `gtk-launch` 启动桌面条目 | 下拉选已安装应用；也支持 `cmd:任意命令` |

- 点条目的**名字**打开，点右侧 `×` 删除；
- 添加时只校验、不启动；文件不存在、应用找不到、网址 scheme 不对会当场报错；
- `shortcuts.json` 变化后，快捷访问扩展 250ms 内重建面板；
- 数据在项目根目录的 `shortcuts.json`，可直接编辑或通过网页维护。

### 4. 添加 / 移除组件

网页上的按钮会调用 `gnome-extensions enable/disable`，然后刷新布局。
当前内置两个组件（见 `app.py` 的 `COMPONENTS` 表）：

| id | 名称 | 扩展 UUID |
|---|---|---|
| `desktop-widget` | 时钟 + 天气 | `desktop-widget@local` |
| `quick-access` | 快捷访问 | `quick-access@local` |

添加 / 移除只是在开关扩展；布局条目保留，重新添加会回到原来的位置。
想新增第三种组件，需要写对应的扩展并在 `app.py` 的 `COMPONENTS` 里登记；详见
[extension/README.md](extension/README.md)。

## 项目结构

```
desktop-widget/
├── app.py                  # 本地 HTTP 服务：配置、快捷访问、布局、组件开关
├── static/index.html       # 单页前端（内联 CSS / JS，无框架）
├── weather.sh              # 天气抓取；默认 Pango markup，--json 给扩展
├── start.sh                # 启动服务
├── city.js                 # 中国天气网城市表
├── config.example.json     # 天气城市示例
├── shortcuts.example.json  # 快捷访问示例
├── docs/screenshot.png     # 网页布局编辑器截图
├── extension/
│   ├── shared/             # 两个扩展共用的 JS / CSS 工具库
│   ├── desktop-widget@local/
│   ├── quick-access@local/
│   ├── tools/              # Cairo 预览 / 表格检查 / CSS 内联脚本
│   ├── install.sh
│   └── README.md           # 扩展开发、调试、部署、热重载
└── LICENSE
```

`config.json`、`shortcuts.json` 是个人数据，已写进 `.gitignore`，不会提交到仓库。
`layout.json` / `screen.json` / `paths.json` 位于 `~/.config/desktop-widget/`，同样不在仓库里。

## 配置与数据文件

| 路径 | 作用 |
|---|---|
| `~/.config/desktop-widget/layout.json` | 组件位置 / 尺寸 / 锁定 / 窗口属性（网页和扩展共用） |
| `~/.config/desktop-widget/screen.json` | 主显示器尺寸（天气扩展写入） |
| `~/.config/desktop-widget/paths.json` | 项目根目录（`install.sh` 写入） |
| `~/.config/desktop-widget/pos.json` | 旧版天气位置；只在首次迁移时读取 |
| `~/.config/quick-access/pos.json` | 旧版快捷访问位置 / 尺寸；只在首次迁移时读取 |
| `~/.config/quick-access/debug.log` | 快捷访问调试日志 |

`layout.json` 结构：

```json
{
  "version": 1,
  "screen": {"w": 1920, "h": 1200},
  "components": {
    "desktop-widget": {
      "x": 1491, "y": 54, "w": 336, "h": 380,
      "locked": false,
      "style": {
        "bg": "#080c14", "bgAlpha": 0.34,
        "border": "#78c8ff", "borderAlpha": 0.28,
        "borderWidth": 1, "radius": 28, "opacity": 1,
        "text": "#e8f4ff",
        "clockFace": "#060e1a", "clockRing": "#78c8ff",
        "clockTick": "#8fd6ff", "clockHand": "#eaf6ff",
        "clockSecond": "#ff4d6d"
      }
    },
    "quick-access": {
      "x": 1488, "y": 435, "w": 336, "h": 380,
      "locked": false,
      "style": {
        "bg": "#0a0e16", "bgAlpha": 0.58,
        "border": "#78c8ff", "borderAlpha": 0.26,
        "borderWidth": 1, "radius": 16, "opacity": 1,
        "text": "#e8f4ff", "accent": "#7fd4ff"
      }
    }
  }
}
```

## HTTP 接口

服务只监听 `127.0.0.1`，默认端口 `8770`。

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/search?q=` | 按名字或路径模糊搜索城市，最多 40 条 |
| GET | `/api/config` | 读天气配置 |
| POST | `/api/config` | `{code,name,path}`，校验代码存在后写入 |
| GET | `/api/preview` | 跑一遍 `weather.sh`，返回 markup 和纯文本 |
| GET | `/api/weather` | `weather.sh --json` 的结构化结果（网页蒙版预览用） |
| GET | `/api/count` | 城市表条目数 |
| GET | `/api/shortcuts` | 快捷访问列表 |
| POST | `/api/shortcuts/add` | `{type,name,target}`，先校验再存 |
| POST | `/api/shortcuts/remove` | `{id}` |
| POST | `/api/open` | `{type,target}`，真正打开 / 启动 |
| GET | `/api/apps` | 扫 `.desktop` 得到的应用列表 |
| GET | `/api/browse?path=` | 服务端目录浏览（给文件选择器用） |
| GET | `/api/layout` | 当前布局 + 组件启用状态 + 生效后的 `style` / `defaultStyle` |
| POST | `/api/layout` | `{components:{id:{x,y,w,h,locked?,style?}}}`，保存布局 / 窗口属性 |
| POST | `/api/components/toggle` | `{id,enabled}`，添加 / 移除组件 |

## 开发

扩展相关的调试、热重载、主题色、共享库约定见
[extension/README.md](extension/README.md)。快速命令：

```bash
# 不启动 Shell，预览时钟
gjs -m extension/tools/preview-clock.js

# 看天气表格行
gjs -m extension/tools/inspect-weather.js

# 看两个扩展日志
journalctl --user -b -o cat | grep -iE '\[desktop-widget\]|\[quick-access\]|Hot Reload' | tail -50
```

## 贡献

欢迎提 Issue 和 PR。提交前请：

1. 不要提交 `config.json` / `shortcuts.json`（已在 `.gitignore`）；
2. 改完扩展跑 `./extension/install.sh`，并确认两个扩展状态为 `ACTIVE`；
3. 截图请使用演示数据；`docs/screenshot.png` 当前使用北京和通用快捷访问示例。

## 数据来源与许可

- 城市表 `city.js` 来自 <https://j.i8tq.com/weather2020/search/city.js>，是 weather.com.cn 新版站使用的那份；
- 实时天气：`weather.com.cn` 的 `d1.weather.com.cn/sk_2d/<AREAID>.html`，需要带 `Referer`；
- 今日高低温：`t.weather.itboy.net/api/weather/city/<AREAID>`（镜像中国天气网数据）；
- 以上第三方数据的可用性和授权请以原站为准；如果要公开分发，请自行确认数据使用条款；
- 项目代码采用 MIT 许可，见 [LICENSE](LICENSE)；
- 可选的热重载扩展是第三方项目，不随本仓库分发。

## 已知限制

- 扩展在 GNOME Shell 50 上测试；GNOME Shell 的内部 API（`_backgroundGroup` 等）可能随版本变化；
- Wayland 下首次安装新扩展需要注销重登；热重载扩展可以避免之后的注销；
- 添加 / 移除组件依赖 `gnome-extensions` 命令和当前图形会话的 D-Bus，服务要在图形会话里启动；
- 桌面蒙版只管理**主显示器**；多显示器 / 不同缩放比例下坐标可能需要调整；
- 蒙版是位置 / 尺寸的近似可视化，不是实时桌面截图；实际字体和主题以 GNOME Shell 为准；
- 天气文字滚动是固定速度的横向平移（2px / 30ms），到两端会短暂停顿并反向；不提供速度配置；
- 窗口属性里的颜色优先于公共主题；改 `theme.css` 不会覆盖已经写进 `layout.json` 的组件颜色；
  「恢复默认外观」会把颜色重置为 `app.py` 的默认值（不会重新读取 `theme.css`）。
