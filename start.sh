#!/bin/bash
# 手动打开/备用启动本地桌面挂件管理前端
#   服务已由 desktop-web.service 自启动时只打开网页
#   用法：./start.sh        （前台手动运行时 Ctrl-C 停止）
#   可选：WW_PORT=8888 ./start.sh
set -e

ROOT="$(cd "$(dirname "$0")" && pwd)"
PORT="${WW_PORT:-8770}"
URL="http://127.0.0.1:${PORT}"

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

if ss -ltn 2>/dev/null | grep -q ":${PORT} "; then
    # 如果已经是我们自己的服务，直接打开网页；否则提示换端口
    if curl --noproxy '*' -fsS --max-time 1 "${URL}/api/layout" >/dev/null 2>&1; then
        echo "服务已在 ${URL} 运行，直接打开页面。"
        ( xdg-open "$URL" >/dev/null 2>&1 || true ) &
        exit 0
    fi
    echo "端口 ${PORT} 已被其他程序占用，换一个：WW_PORT=8771 ./start.sh" >&2
    exit 1
fi

echo "desktop-widget 启动中…"
echo "  目录：$ROOT"
echo "  地址：$URL"

# 稍等服务起来再开浏览器；没有图形环境时静默跳过
( sleep 1.2; xdg-open "$URL" >/dev/null 2>&1 || true ) &

export WW_PORT="$PORT"
exec "$PY" "$ROOT/app.py"
