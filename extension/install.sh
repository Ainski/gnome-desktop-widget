#!/bin/bash
# 安装三个自写扩展：
#   desktop-widget@local  —— 时钟 + 天气挂件
#   quick-access@local    —— 快捷访问面板
#   schedule@local        —— 日程表 / 看板挂件
#
# 公共工具库在 shared/；各扩展里的 lib/shared 是指向它的符号链接，
# 安装时用 cp -rL 把实际文件拷进扩展目录（热重载扩展会整个目录复制）。
# 另外会把项目根目录写进 ~/.config/desktop-widget/paths.json，
# 扩展通过它定位 weather.sh / shortcuts.json，不依赖写死的个人路径。
#
# 用法：./install.sh
# 已装热重载扩展时，改完源码跑这个脚本即可，约 0.5s 后自动重载；
# 否则 Wayland 下仍需注销重登。
set -euo pipefail

HERE="$(cd "$(dirname "$0")" && pwd)"
ROOT="$(cd "$HERE/.." && pwd)"
EXT_DIR="$HOME/.local/share/gnome-shell/extensions"
CONFIG_DIR="$HOME/.config/desktop-widget"
UUIDS=(
    desktop-widget@local
    quick-access@local
    schedule@local
)

# 本机默认用 dsh 环境；其他机器退回 python3，也可以用 WW_PY 指定
PY="${WW_PY:-}"
if [ -z "$PY" ]; then
    if [ -x "$HOME/applications/miniconda3/envs/dsh/bin/python" ]; then
        PY="$HOME/applications/miniconda3/envs/dsh/bin/python"
    else
        PY="$(command -v python3 || true)"
    fi
fi
if [ -z "$PY" ] || [ ! -x "$PY" ]; then
    echo "找不到 python3（用 WW_PY 指定解释器）" >&2
    exit 1
fi

mkdir -p "$EXT_DIR" "$CONFIG_DIR"

# 两个扩展通过这个文件找到项目的 weather.sh / shortcuts.json
"$PY" - "$ROOT" "$CONFIG_DIR/paths.json" <<'PYCODE'
import json
import sys
from pathlib import Path

root, target = sys.argv[1], Path(sys.argv[2])
target.write_text(
    json.dumps({"project_root": root}, ensure_ascii=False, indent=2) + "\n",
    encoding="utf-8",
)
PYCODE

for UUID in "${UUIDS[@]}"; do
    SRC="$HERE/$UUID"
    DEST="$EXT_DIR/$UUID"
    rm -rf "$DEST"
    cp -rL "$SRC" "$DEST"
    # 把 shared/theme.css 内联进安装后的 stylesheet.css（St 不支持 @import）
    "$PY" "$HERE/tools/build_css.py" "$SRC/stylesheet.css" "$HERE/shared/theme.css" "$DEST/stylesheet.css"
    echo "已安装：$DEST"
done

echo
echo "项目路径已写入：$CONFIG_DIR/paths.json"
echo "启用 / 查看状态："
for UUID in "${UUIDS[@]}"; do
    echo "  gnome-extensions enable $UUID     # 首次需要"
    echo "  gnome-extensions info $UUID"
done
echo
echo "看日志："
echo "  journalctl --user -b -o cat | grep -iE '\\[desktop-widget\\]|\\[quick-access\\]|\\[schedule\\]|Hot Reload' | tail -50"
