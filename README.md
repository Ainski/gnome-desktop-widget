# desktop-widget

一套自写的 GNOME Shell 桌面挂件：**时钟 + 天气**、**快捷访问**、**日程**，以及本地网页布局编辑器。
网页里有「桌面布局 / 天气 / 快捷访问 / 日程」四个标签页：布局页可以选中组件调整位置、尺寸、
锁定状态和颜色等窗口属性，也可以添加或移除组件。日程使用独立的 MySQL 后端，桌面日程挂件和
网页日程页共用同一份数据；日程后端和配置网页都由 systemd 用户服务自启动。

> A self-written GNOME Shell desktop widget suite with a local web layout editor.
> Tested on GNOME Shell 50 / Ubuntu 26.04 / Wayland.

![桌面布局编辑器](docs/screenshot.png)

## 功能

- **桌面挂件 `desktop-widget@local`**：190×190 Cairo 模拟表盘 + 4×2 天气表格，天气数据精确到区县；
- **快捷访问 `quick-access@local`**：常用网址 / 文件 / 应用的一键入口，列表可滚动；
- **日程 `schedule@local`**：月历 + 选中日期日程列表，以及「待办 / 进行中 / 已完成」看板（只显示今天前后 3 天）；支持周期任务（每天 / 每周 / 每月 / 每年，只显示下一次）；右上角 ＋ 打开桌面弹窗添加日程；
- **日程后端**：Python 本地服务监听 `127.0.0.1:8771`，数据存本机 MySQL；允许时间重叠，不做互斥锁；
- **日程网页**：配置网页新增「日程」标签，可添加、勾选、改状态、删除，也是日历 / 看板两种视图；支持「全天」和周期任务；配置网页由 systemd 用户服务自启动后可随时访问；
- **顶部日期菜单**：点击桌面顶部时钟后，原本的 GNOME 月历 / 事件区被替换成同一套日程日历（月历、农历与节日、选中日日程、编辑 / 删除）；顶部还显示当前天气和未来 3 天天气；关闭 `schedule@local` 后恢复原生日历；
- **每天 8 点今日待办**：`desktop-daily-todo.timer` 直接读取日程 API 并用企业微信 webhook 推送今天的未完成项，不经过 DSH 会话或模型；
- **剪贴板监视（桌面）**：复制内容里出现日期（至少到日）时，自动弹出已预填的添加日程对话框；时 / 分可以空，只有日期时会保存为全天；
- **小标签页**：桌面布局、天气、快捷访问、日程四个功能分成顶部标签，快捷访问内部再分网址 / 文件 / 应用；
- **桌面布局**：蒙版按主显示器像素缩放，拖动改位置，拖右下角改大小；松手自动保存；
- **天气文字滚动**：天气表格里的文字超出列宽时，鼠标悬停到那一格会自动横向平滑滚动，移开恢复居中；
- **窗口属性**：选中组件后可调位置 / 尺寸、锁定、整窗不透明度、背景色 / 透明度、边框色 / 透明度 / 宽度、
  圆角、文字颜色；天气组件还能调表盘底色 / 边圈 / 刻度 / 指针 / 秒针颜色，快捷访问可调标题 / 图标强调色；
- **组件开关**：在网页上移除 / 添加三个组件，对应 `gnome-extensions disable/enable`，立即生效；
- **自动同步**：布局标签页每 4 秒读取一次布局，Shell 里拖动组件后网页也会跟着更新；
- **共享公共库**：拖动、布局、存储、主题色都在 `extension/shared/`，三个扩展不复制代码；
- **本地运行**：配置服务只监听 `127.0.0.1:8770`，只用标准库；日程后端只监听 `127.0.0.1:8771`，用 PyMySQL 连本机 MySQL；
- **自启动**：日程后端 `desktop-schedule.service` 和配置网页 `desktop-web.service` 都是 `systemd --user` 单元，开机后随用户会话启动；本机已开启 linger，未登录也会启动。

## 环境要求

- Ubuntu 26.04 / GNOME Shell 50（其他版本未测试；扩展使用了 Shell 内部 API）；
- Wayland 会话（本项目在 Wayland 下开发、测试）；
- Python 3.10+；日程后端需要 `PyMySQL`（本机使用 conda `dsh` 环境）；
- MySQL 8.x（本机 `mysql` 服务已启用，数据库 `desktop_schedule` 与专用账号 `schedule_app`）；
- `curl`、`jq`（`weather.sh` 联网取天气）；
- `gjs`（仅开发工具 `extension/tools/` 需要）；
- 可选：`hot-reload@thesalaty.github.io` 开发热重载扩展。

> ⚠️ 如果安装了 **DING 桌面图标扩展**（`ding@rastersoft.com`），请先禁用。
> DING 会创建铺满屏幕的桌面窗口，盖在背景层之上，导致面板虽然可见但**点不动**。

## 安装

```bash
git clone https://github.com/Ainski/gnome-desktop-widget.git ~/data/Projects/desktop-widget
cd ~/data/Projects/desktop-widget

# 1. 安装三个扩展；同时写入 ~/.config/desktop-widget/paths.json
./extension/install.sh

# 2. 首次启用
gnome-extensions enable desktop-widget@local
gnome-extensions enable quick-access@local
gnome-extensions enable schedule@local

# 3. 首次安装后注销并重新登录（Wayland 下不能只重启 Shell）
#    登录后确认：
gnome-extensions info desktop-widget@local
gnome-extensions info quick-access@local
gnome-extensions info schedule@local

# 4. 配置日程后端（只做一次，见下一节）

# 5. 安装配置网页服务（systemd 自启动）
cp systemd/desktop-web.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now desktop-web.service
systemctl --user status desktop-web.service --no-pager
# 然后访问 http://127.0.0.1:8770
```

- `start.sh` 仍可作为手动打开/备用启动方式：服务已在运行时它只负责打开网页，不会另起一个进程；
- `start.sh` 自动寻找 `python3`；也可以用 `WW_PY=/path/to/python ./start.sh` 指定解释器；
- 换端口：`WW_PORT=8888 ./start.sh` 只影响手动启动；systemd 服务默认固定 `8770`，要改端口请改 `desktop-web.service` 的 `WW_PORT`；
- 改完源码后重新跑 `./extension/install.sh`；装了热重载扩展时无需注销，否则仍需注销重登；
- 安装脚本会把 `extension/shared/theme.css` 内联进安装后的 `stylesheet.css`（St 的 `@import` 在本机不生效）；
- 项目改名 / 移动目录后，重新跑一次 `./extension/install.sh` 更新 `paths.json`；`desktop-web.service` 和 `desktop-schedule.service` 的 systemd 单元里也写死了当前路径，需要同步改。

首次运行如果缺少 `config.json`，服务会自动生成一份默认城市配置；`shortcuts.json` 为空也可以从页面添加。
仓库里提供了三个可选示例：

```bash
cp config.example.json config.json
cp shortcuts.example.json shortcuts.json
cp schedule_config.example.json ~/.config/desktop-schedule/config.json
```

### 日程后端（MySQL + systemd 自启动）

日程后端由 `schedule_server.py` 提供，监听 `127.0.0.1:8771`；它不提供网页（网页在配置服务里），
只提供 JSON API。数据库是本机 MySQL 的 `desktop_schedule` 库，启动时自动建 `schedules` 表和独立的 `recurring_tasks` 表。

1. 本机 MySQL 的 root 默认是 `auth_socket`，用 `sudo mysql` 创建专用库和账号：

```bash
sudo mysql <<'SQL'
CREATE DATABASE IF NOT EXISTS desktop_schedule
  CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
CREATE USER IF NOT EXISTS 'schedule_app'@'localhost' IDENTIFIED BY 'CHANGE_ME';
ALTER USER 'schedule_app'@'localhost' IDENTIFIED BY 'CHANGE_ME';
CREATE USER IF NOT EXISTS 'schedule_app'@'127.0.0.1' IDENTIFIED BY 'CHANGE_ME';
ALTER USER 'schedule_app'@'127.0.0.1' IDENTIFIED BY 'CHANGE_ME';
GRANT ALL PRIVILEGES ON desktop_schedule.* TO 'schedule_app'@'localhost';
GRANT ALL PRIVILEGES ON desktop_schedule.* TO 'schedule_app'@'127.0.0.1';
FLUSH PRIVILEGES;
SQL
```

2. 写服务配置（密码不要提交到仓库）：

```bash
mkdir -p ~/.config/desktop-schedule
cp schedule_config.example.json ~/.config/desktop-schedule/config.json
chmod 600 ~/.config/desktop-schedule/config.json
$EDITOR ~/.config/desktop-schedule/config.json   # 把 db_password 改成上面 CHANGE_ME 的值
```

3. 安装并启用用户服务：

```bash
# systemd 单元里的路径按 ~/data/Projects/desktop-widget 写的；换了目录要改
cp systemd/desktop-schedule.service ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now desktop-schedule.service
systemctl --user status desktop-schedule.service --no-pager
curl --noproxy '*' http://127.0.0.1:8771/api/health
```

- 这个单元是 `systemd --user`，开机后随用户会话启动；如果希望**未登录也启动**，需要
  `sudo loginctl enable-linger "$USER"`（本机已经开启）；
- 当前使用的 dsh 环境如果没有 `PyMySQL`：`$HOME/applications/miniconda3/envs/dsh/bin/python -m pip install pymysql`；
- 配置网页也有 `desktop-web.service`，默认监听 `127.0.0.1:8770`；同样建议设置 linger（本机已开启）；
- 两个服务都自启动后，无需手动跑 `start.sh`；桌面挂件和网页日程页都可以直接使用；
- 重新加载：`systemctl --user restart desktop-schedule.service`；看日志：`journalctl --user -u desktop-schedule.service -f`。

## 使用

### 1. 桌面布局（顶部第一个标签）

- 顶部的组件标签显示当前组件的尺寸，按钮为「移除」/「添加」；
- 在蒙版里**点一下组件**选中它，右侧会出现属性面板；按住组件拖动改位置，拖**右下角**改大小；松手自动保存；
- 蒙版尺寸来自主显示器（`screen.json`）；坐标是主显示器内的相对像素，左上角为 `(0, 0)`；
- 天气 / 快捷访问默认 `336×380`，日程默认 `420×560`；天气最小 `260×380`，快捷访问最小 `220×160`，日程最小 `300×360`，超出屏幕会自动夹回；
- 蒙版是**按真实坐标和尺寸绘制的近似预览**（时钟、天气表格、快捷访问条目、日程缩略图），不是桌面截图；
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
| 强调色（日程） | 视图按钮 / 选中日期 / 勾选 / 加号强调色 |

- 修改通过 `POST /api/layout` 写进 `layout.json`，三个扩展的 `LayoutWatcher` 会实时应用；
- “恢复默认外观”会把该组件的颜色 / 边框 / 圆角恢复成 `app.py` 的默认值；
- 颜色属性存在 `layout.json` 的 `style` 里，**优先于**公共 `theme.css`；`theme.css` 继续提供悬停 / 错误 / 分隔线等通用样式，网页自身的配色在 `static/index.html` 的 CSS 变量里；
- 组件 id 与扩展 UUID 的对应关系、默认值、最小尺寸登记在 `app.py` 的 `COMPONENTS` 和 `STYLE_DEFAULTS`。

### 2. 天气

- 搜索框输入城市或区县（如 `嘉定`、`杭州`、`浦东`），点一项写入 `config.json`；
- 桌面挂件每 10 分钟用 `weather.sh --json` 拉一次，排成 4×2 表格；顶部日期菜单也会每 10 分钟拉一次，显示当前天气和未来 3 天预报；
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

### 4. 日程（第四个标签 / 桌面日程挂件）

- 网页「日程」标签：顶部表单填标题、开始 / 结束时间、备注，点「添加」；下方可在「日程表」和「看板」之间切换；
- 编辑与删除：网页日程表每一行、看板每一张卡片都有「编辑」按钮，点后顶部表单切到「编辑日程」，改完点「保存修改」；可修改标题 / 开始 / 结束 / 备注，状态保持不变；日程表每行和看板卡片右侧都有 `×` 删除按钮，删除前会确认；
- 开始时间可以只填日期（桌面弹窗里写成 `2026-12-18`，网页勾选「全天」）；这时后端自动记为 `all_day`，列表显示「全天」；
- 网页日程表：月历 + 选中日期的日程列表；日期格内显示农历（初一显示月份，闰月显示“闰X月”），关键节日（春节、清明、端午、中秋、国庆、冬至等）会替换农历并高亮，选中日期标题保留完整农历；日期上的小点时该日有日程；点日期切换；
- 网页看板：「待办 / 进行中 / 已完成」三列；只显示今天前后 3 天（含今天，按开始/结束日期判断）的日程，避免累积旧任务；复选框可勾选完成（取消勾选回到待办），每张卡片还有「开始 / 退回待办 / 重新打开」按钮；
- 桌面 `schedule@local` 挂件也有同样的月历 / 看板双视图；看板同样只显示今天前后 3 天的日程，右上角 **＋** 打开 Shell 弹窗，直接填标题、开始、结束、备注并添加；
- 桌面编辑：点击日程行里的时间 / 标题，或看板卡片的标题，打开「编辑日程」弹窗；标题、开始、结束、备注预填，保存后走 PATCH，状态不变；日程行和看板卡片右侧有 `×` 删除按钮，点击后弹出确认框再删除；
- **周期任务**：表单里选择「重复」频率（每天 / 每周 / 每月 / 每年）和「周期结束日期」；每周可以多选星期（如周二三四）；可以设置开始 / 结束时间，不勾选「全天」时按具体时间显示。桌面弹窗里「重复」是下拉菜单，开始 / 结束 / 周期结束日期右侧有 `⚙` 日期选择器；开始 / 结束的日期选择器带「时 / 分」滚轮，全天周期任务只显示日期选择；规则单独存 `recurring_tasks` 表，`start_date` / `end_date` 是起止日期，`start_time` / `end_time` 是时间，`weekdays` 是每周星期。只显示下一次实例，过去的那一次无论是否完成都不再返回；下一次从今天或之后算起，当前这次标记完成后，下一次自动回到待办。列表里周期任务带 `↻` 标记；
- **复制监视**：扩展每秒读取一次系统剪贴板文本；发现日期后弹出「检测到日期，是否添加日程？」的预填弹窗。参考微信手机版常见中文表达，覆盖：
  - 数字：`2026-12-18`、`2026/12/18`、`2026.12.18`、`12.19`、`12/19`、`19.12.2026`、`20261219`；
  - 中文：`2026年12月18日`、`十二月十九日`、`二〇二六年十二月十九日`、`12月19号`；
  - 相对：今天 / 明天 / 后天 / 今晚 / 明早 / 明晚、周几 / 星期几 / 礼拜几、本周 / 下周 / 上周、下个月5号、月底 / 年底、`3天后` / `两周后`；
  - 英文：`Dec 19, 2026`、`19 Dec 2026`、`December 19`、`tomorrow`、`next Monday`；
  - 时间：`14:30`、`14时30分`、`下午3点`、`下午3点半`、`三点一刻`、`3:30 PM`；`15:00-16:00` 这类范围会同时填结束时间（只给日期则时间留空、建为全天）；
  - 同一天出现多个写法（如“明天（12.19周六）”）时优先具体日期，标题会删掉同一天的日期表达；识别是启发式的，歧义写法可在弹窗中改；
  - 标题取日期所在行，去掉日期/时间；没有剩余内容时用「新日程」；备注保存全文；
- 桌面和网页的数据完全同步：都走 `127.0.0.1:8771/api/schedules`；共享月历和选中日期状态；关闭 `schedule@local` 时顶部日期菜单恢复 GNOME 原生日历；
- 任意两条日程的时间可以重叠，**没有互斥锁**；只校验标题非空、结束不早于开始；
- 状态只有 `todo` / `doing` / `done`；勾选会把状态改为 `done`，取消勾选改回 `todo`；
- 日程后端和配置网页分别是用户的 systemd 服务（`desktop-schedule.service`、`desktop-web.service`），开机自启；
  登录后直接打开 `http://127.0.0.1:8770` 即可；

![网页日程管理](docs/screenshot-schedule.png)

### 每天 08:00 今日待办推送

这不是 DSH 定时任务，也不经过 agent；由 systemd 用户 timer 直接执行 `daily_todo.py`。

- 数据：`http://127.0.0.1:8771/api/schedules`，只读；取开始日期为今天、`status != done` 的日程，按开始时间排序，全天也列出；
- 消息：纯文本 `今日待办（YYYY-MM-DD）`；无待办发送“今日没有待办事项。”；备注每条约 120 字；
- 发送：直接 POST 到 `.config/desktop-widget/daily-todo-webhook`（脚本只读 `DAILY_TODO_WEBHOOK_FILE`，默认 `~/.config/desktop-widget/daily-todo-webhook`；**不读** `DSH_WECOM_WEBHOOK`，也不读聊天提醒插件使用的 `~/.dsh/wecom-webhook`）；
- 时区：`Asia/Shanghai`，每天 08:00；`Persistent=true`，8 点关机/休眠时会在下次启动补发当天；
- 首次安装：

```bash
cp systemd/desktop-daily-todo.service systemd/desktop-daily-todo.timer ~/.config/systemd/user/
systemctl --user daemon-reload
systemctl --user enable --now desktop-daily-todo.timer
systemctl --user list-timers desktop-daily-todo.timer
```

- 立即试跑/看日志：

```bash
/home/chr666/applications/miniconda3/envs/dsh/bin/python daily_todo.py --dry-run
systemctl --user start desktop-daily-todo.service
journalctl --user -u desktop-daily-todo.service -f
```

- 前提：`desktop-schedule.service`（8771）、`~/.config/desktop-widget/daily-todo-webhook`、用户 systemd 会话可用；早先的 DSH 每日 agent 任务已删除。
- 两条链路严格分开：每日待办读 `~/.config/desktop-widget/daily-todo-webhook`；聊天回复的自动提醒仍由 `dsh-wecom-notify` 读 `~/.dsh/wecom-webhook`，互不影响。

### 5. 添加 / 移除组件

网页上的按钮会调用 `gnome-extensions enable/disable`，然后刷新布局。
当前内置三个组件（见 `app.py` 的 `COMPONENTS` 表）：

| id | 名称 | 扩展 UUID |
|---|---|---|
| `desktop-widget` | 时钟 + 天气 | `desktop-widget@local` |
| `quick-access` | 快捷访问 | `quick-access@local` |
| `schedule` | 日程 | `schedule@local` |

添加 / 移除只是在开关扩展；布局条目保留，重新添加会回到原来的位置。
想新增组件，需要写对应的扩展并在 `app.py` 的 `COMPONENTS` 里登记；详见
[extension/README.md](extension/README.md)。

## 项目结构

```
desktop-widget/
├── app.py                  # 配置网页 / 本地 HTTP 服务（8770，systemd 自启动）
├── schedule_server.py      # 自启动的日程后端 / MySQL API（8771）
├── daily_todo.py           # 每天 08:00 今日待办推送脚本（不经过 agent）
├── systemd/desktop-schedule.service  # 日程后端用户 systemd 单元模板
├── systemd/desktop-web.service       # 配置网页用户 systemd 单元模板
├── systemd/desktop-daily-todo.service # 今日待办推送 service
├── systemd/desktop-daily-todo.timer   # 今日待办推送 timer
├── static/index.html       # 单页前端（布局 / 天气 / 快捷访问 / 日程，无框架）
├── weather.sh              # 天气抓取；默认 Pango markup，--json 给扩展
├── start.sh                # 手动打开网页 / 备用启动配置服务
├── city.js                 # 中国天气网城市表
├── config.example.json     # 天气城市示例
├── shortcuts.example.json  # 快捷访问示例
├── schedule_config.example.json # 日程后端配置示例
├── docs/screenshot.png     # 网页布局编辑器截图
├── docs/screenshot-schedule.png # 网页日程管理截图
├── extension/
│   ├── shared/             # 三个扩展共用的 JS / CSS 工具库
│   ├── desktop-widget@local/
│   ├── quick-access@local/
│   ├── schedule@local/      # 日程表 / 看板挂件
│   ├── tools/              # Cairo 预览 / 表格检查 / CSS 内联脚本
│   ├── install.sh
│   └── README.md           # 扩展开发、调试、部署、热重载
└── LICENSE
```

`config.json`、`shortcuts.json` 是个人数据，已写进 `.gitignore`，不会提交到仓库。
`layout.json` / `screen.json` / `paths.json` 位于 `~/.config/desktop-widget/`，同样不在仓库里。
日程的数据库密码在 `~/.config/desktop-schedule/config.json`，不要提交；仓库只保留示例。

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

### 日程后端 HTTP 接口（端口 8771）

日程服务只返回 JSON，不提供网页；网页在配置服务的「日程」标签里。所有接口都允许跨域，
方便 `127.0.0.1:8770` 的配置网页调用；只监听回环地址。

| 方法 | 路径 | 说明 |
|---|---|---|
| GET | `/api/health` | 数据库可用性 |
| GET | `/api/schedules?from=&to=&status=` | 列表，按 `start_at` 排序；普通日程 `id` 是数字，周期任务下一次是 `r:<规则id>`；`from` / `to` 支持日期或本地时间，`status` 为 `todo` / `doing` / `done` |
| POST | `/api/schedules` | `{title, start_at, end_at?, notes?, status?, all_day?}`，添加日程；`start_at` 只给日期时自动 `all_day=true`。周期任务再加 `{repeat_freq, repeat_until}`（`daily` / `weekly` / `monthly` / `yearly`），可带 `{start_time, end_time, repeat_weekdays}`；`repeat_weekdays` 用 0=周一…6=周日 |
| PATCH | `/api/schedules/<id>` | 修改任意字段；勾选完成就是 `{status:"done"}`；`start_at` 改为纯日期也会自动全天。`r:<规则id>` 同样可改周期规则 / 状态 |
| DELETE | `/api/schedules/<id>` | 删除；`r:<规则id>` 删除整条周期任务 |

时间按 `Asia/Shanghai` 本地时间处理；`start_at` / `end_at` 支持 `YYYY-MM-DD`、`YYYY-MM-DD HH:MM` 或 ISO 8601；
`start_at` 没有时:分时自动记为 `all_day=true`。服务不做日程间的时间互斥检查；只校验标题非空、
结束时间不早于开始时间。

## 开发

扩展相关的调试、热重载、主题色、共享库约定见
[extension/README.md](extension/README.md)。快速命令：

```bash
# 不启动 Shell，预览时钟
gjs -m extension/tools/preview-clock.js

# 看天气表格行
gjs -m extension/tools/inspect-weather.js

# 看三个扩展日志
journalctl --user -b -o cat | grep -iE '\[desktop-widget\]|\[quick-access\]|\[schedule\]|Hot Reload' | tail -50

# 看日程后端日志
journalctl --user -u desktop-schedule.service -f
```

## 贡献

欢迎提 Issue 和 PR。提交前请：

1. 不要提交 `config.json` / `shortcuts.json` / `~/.config/desktop-schedule/config.json`；
2. 改完扩展跑 `./extension/install.sh`，并确认三个扩展状态为 `ACTIVE`；
3. 截图请使用演示数据；`docs/screenshot.png` 当前使用北京和通用快捷访问示例，`docs/screenshot-schedule.png` 使用演示日程。

## 数据来源与许可

- 城市表 `city.js` 来自 <https://j.i8tq.com/weather2020/search/city.js>，是 weather.com.cn 新版站使用的那份；
- 实时天气：`weather.com.cn` 的 `d1.weather.com.cn/sk_2d/<AREAID>.html`，需要带 `Referer`；
- 今日高低温与未来 3 天预报：`t.weather.itboy.net/api/weather/city/<AREAID>`（镜像中国天气网数据）；
- 以上第三方数据的可用性和授权请以原站为准；如果要公开分发，请自行确认数据使用条款；
- 项目代码采用 MIT 许可，见 [LICENSE](LICENSE)；
- 可选的热重载扩展是第三方项目，不随本仓库分发。

## 已知限制

- 扩展在 GNOME Shell 50 上测试；GNOME Shell 的内部 API（`_backgroundGroup` 等）可能随版本变化；
- Wayland 下首次安装新扩展需要注销重登；热重载扩展可以避免之后的注销；
- 添加 / 移除组件依赖 `gnome-extensions` 命令和当前图形会话的 D-Bus，服务要在图形会话里启动；
- 桌面蒙版只管理**主显示器**；多显示器 / 不同缩放比例下坐标可能需要调整；
- 蒙版是位置 / 尺寸的近似可视化，不是实时桌面截图；实际字体和主题以 GNOME Shell 为准；
- 日程后端依赖本机 MySQL 和用户 systemd 会话；数据库配置在 `~/.config/desktop-schedule/config.json`，不随仓库同步；
- 日程没有时间互斥锁，允许任意重叠；看板只支持勾选和状态按钮，不支持拖动卡片；
- 看板只显示前后 3 天，周期任务如果下一次在 3 天之外，看板暂时不显示，但日历会显示下一次；
- 剪贴板监视只在扩展启用后新复制的文本上触发，启用时的旧剪贴板内容不提示；同一段文本内容不会反复提示；
  日期识别是启发式的，像 `12/18` 这种短格式可能误判，弹窗可直接「忽略」；
- 天气文字滚动是固定速度的横向平移（2px / 30ms），到两端会短暂停顿并反向；不提供速度配置；
- 窗口属性里的颜色优先于公共主题；改 `theme.css` 不会覆盖已经写进 `layout.json` 的组件颜色；
  「恢复默认外观」会把颜色重置为 `app.py` 的默认值（不会重新读取 `theme.css`）。
