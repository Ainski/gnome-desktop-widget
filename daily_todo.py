#!/usr/bin/env python3
"""把今天的未完成日程汇总成一条企业微信消息。

由 systemd timer 每天 08:00 调用；不依赖 DSH 会话或模型。
只读日程 API，不修改任何日程。
"""

from __future__ import annotations

import argparse
import json
import os
import sys
import urllib.error
import urllib.request
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

API_URL = "http://127.0.0.1:8771/api/schedules"
WEBHOOK_FILE = "~/.config/desktop-widget/daily-todo-webhook"
TIMEZONE = ZoneInfo("Asia/Shanghai")
MAX_CONTENT_BYTES = 1900
NOTE_LIMIT = 120


def _opener() -> urllib.request.OpenerDirector:
    # 日程 API 和 webhook 都直连；不继承 shell/服务里的 HTTP_PROXY。
    return urllib.request.build_opener(urllib.request.ProxyHandler({}))


def read_webhook() -> str:
    """读取“每日待办”专用 webhook，与聊天提醒插件的 webhook 分开。

    只读 DAILY_TODO_WEBHOOK_FILE，默认 ~/.config/desktop-widget/daily-todo-webhook；
    不读 DSH_WECOM_WEBHOOK，也不读 ~/.dsh/wecom-webhook。
    错误信息里不要带 URL。
    """
    path = Path(os.environ.get("DAILY_TODO_WEBHOOK_FILE", WEBHOOK_FILE)).expanduser()
    try:
        url = path.read_text(encoding="utf-8").strip()
    except OSError as e:
        raise RuntimeError(f"无法读取 webhook 文件：{e}") from e
    if not url:
        raise RuntimeError("webhook 文件为空")
    return url


def fetch_schedules() -> list[dict]:
    try:
        with _opener().open(API_URL, timeout=10) as response:
            data = json.load(response)
    except (OSError, ValueError) as e:
        raise RuntimeError("日程服务不可用或返回了无效 JSON") from e
    if not data.get("ok"):
        raise RuntimeError(str(data.get("error") or "日程服务返回失败"))
    schedules = data.get("schedules")
    return schedules if isinstance(schedules, list) else []


def _one_line(value: object) -> str:
    return " ".join(str(value or "").split())


def _clock(value: object) -> str:
    text = str(value or "")
    # API 的时间形如 2026-12-22T12:30:00。
    if len(text) >= 16 and text[10] in "T ":
        return text[11:16]
    return ""


def item_time(item: dict) -> str:
    if item.get("all_day"):
        return "全天"
    start = _clock(item.get("start_at"))
    end = _clock(item.get("end_at"))
    if start and end:
        return f"{start}-{end}"
    return start or "时间未定"


def build_message(items: list[dict], today: str) -> str:
    lines = [f"今日待办（{today}）"]
    if not items:
        lines.append("今日没有待办事项。")
        return "\n".join(lines)

    for index, item in enumerate(items, 1):
        title = _one_line(item.get("title")) or "（无标题）"
        lines.append(f"{index}. {item_time(item)} {title}")
        notes = _one_line(item.get("notes"))
        if notes:
            if len(notes) > NOTE_LIMIT:
                notes = notes[:NOTE_LIMIT] + "…"
            lines.append(f"   备注：{notes}")
    return "\n".join(lines)


def split_content(text: str, max_bytes: int = MAX_CONTENT_BYTES) -> list[str]:
    """按行切分，保证每段 UTF-8 编码不超过企业微信文本上限。"""
    if len(text.encode("utf-8")) <= max_bytes:
        return [text]

    chunks: list[str] = []
    current = ""

    def flush() -> None:
        nonlocal current
        if current:
            chunks.append(current)
            current = ""

    for line in text.split("\n"):
        candidate = line if not current else f"{current}\n{line}"
        if len(candidate.encode("utf-8")) <= max_bytes:
            current = candidate
            continue
        flush()
        if len(line.encode("utf-8")) <= max_bytes:
            current = line
            continue
        # 单行超长时按字符切，避免切断 UTF-8 字符。
        for char in line:
            if len((current + char).encode("utf-8")) > max_bytes:
                flush()
            current += char
    flush()
    return chunks


def send_message(webhook: str, text: str) -> None:
    payload = json.dumps(
        {"msgtype": "text", "text": {"content": text}},
        ensure_ascii=False,
    ).encode("utf-8")
    request = urllib.request.Request(
        webhook,
        data=payload,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with _opener().open(request, timeout=10) as response:
            reply = json.load(response)
    except (OSError, ValueError) as e:
        # 不把 webhook URL 写进日志。
        raise RuntimeError("企业微信 webhook 发送失败") from e

    if reply.get("errcode") != 0:
        raise RuntimeError(
            f"企业微信返回异常：errcode={reply.get('errcode')!r}，"
            f"errmsg={reply.get('errmsg')!r}"
        )


def send_all(webhook: str, message: str) -> None:
    for chunk in split_content(message):
        send_message(webhook, chunk)


def main() -> int:
    parser = argparse.ArgumentParser(description="发送今日待办到企业微信")
    parser.add_argument("--dry-run", action="store_true", help="只打印消息，不发送")
    args = parser.parse_args()

    now = datetime.now(TIMEZONE)
    today = now.date().isoformat()

    try:
        schedules = fetch_schedules()
    except Exception as e:
        message = f"今日待办读取失败：{e}"
        if args.dry_run:
            print(message)
            return 1
        try:
            send_all(read_webhook(), message)
        except Exception as send_error:
            print(f"{message}；发送失败：{send_error}", file=sys.stderr)
        else:
            print(message)
        return 1

    items = [
        item
        for item in schedules
        if str(item.get("start_at") or "")[:10] == today
        and item.get("status") != "done"
    ]
    items.sort(key=lambda item: str(item.get("start_at") or ""))
    message = build_message(items, today)

    if args.dry_run:
        print(message)
        return 0

    try:
        send_all(read_webhook(), message)
    except Exception as e:
        print(f"发送失败：{e}", file=sys.stderr)
        return 1

    print(f"已发送今日待办：{len(items)} 条")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
