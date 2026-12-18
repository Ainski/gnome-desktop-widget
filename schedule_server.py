#!/usr/bin/env python3
"""desktop-widget —— 本地日程后端（MySQL）。

只监听 127.0.0.1，提供 JSON API 给桌面挂件和手动启动的配置网页使用。
本服务由 systemd --user 自启动；配置网页 app.py 仍然是手动启动。

API（全部返回 JSON）：
  GET    /api/health
  GET    /api/schedules[?from=YYYY-MM-DD&to=YYYY-MM-DD&status=todo|doing|done]
  POST   /api/schedules              {title, start_at, end_at?, notes?, status?, all_day?}
  PATCH  /api/schedules/<id>         {任意可修改字段}
  DELETE /api/schedules/<id>

时间按本机 Asia/Shanghai 本地时间处理；start_at 只有日期时自动记为全天；
不检查也不阻止日程时间重叠。
"""

from __future__ import annotations

import json
import os
import re
import sys
import traceback
from datetime import date, datetime, time, timedelta
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse
from zoneinfo import ZoneInfo

try:
    import pymysql
    from pymysql.cursors import DictCursor
except ImportError as exc:  # pragma: no cover - startup guard
    print("schedule_server: 缺少 PyMySQL；请用 dsh 环境的 python 运行", file=sys.stderr)
    raise SystemExit(1) from exc

ROOT = os.path.dirname(os.path.abspath(__file__))
CONFIG_PATH = os.environ.get(
    "SCHEDULE_CONFIG",
    os.path.expanduser("~/.config/desktop-schedule/config.json"),
)
LOCAL_TZ = ZoneInfo("Asia/Shanghai")
MAX_BODY = 1024 * 1024
VALID_STATUS = {"todo", "doing", "done"}


def load_config() -> dict:
    with open(CONFIG_PATH, encoding="utf-8") as fh:
        cfg = json.load(fh)
    if not isinstance(cfg, dict):
        raise ValueError("schedule config 必须是对象")
    return cfg


CFG = load_config()
HOST = str(CFG.get("http_host", "127.0.0.1"))
PORT = int(CFG.get("http_port", 8771))
DB_KW = {
    "host": str(CFG.get("db_host", "127.0.0.1")),
    "port": int(CFG.get("db_port", 3306)),
    "user": str(CFG.get("db_user", "schedule_app")),
    "password": str(CFG.get("db_password", "")),
    "database": str(CFG.get("db_name", "desktop_schedule")),
    "charset": "utf8mb4",
    "cursorclass": DictCursor,
    "autocommit": True,
    "connect_timeout": 5,
}

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS schedules (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    title VARCHAR(255) NOT NULL,
    notes TEXT NULL,
    start_at DATETIME NOT NULL,
    end_at DATETIME NULL,
    status ENUM('todo','doing','done') NOT NULL DEFAULT 'todo',
    all_day TINYINT(1) NOT NULL DEFAULT 0,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_start_at (start_at),
    KEY idx_status (status)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
"""


def connect():
    return pymysql.connect(**DB_KW)


def ensure_schema() -> None:
    conn = connect()
    try:
        with conn.cursor() as cur:
            cur.execute(SCHEMA_SQL)
            # 旧库迁移：all_day 是后加的；已有数据默认 false。
            cur.execute("SHOW COLUMNS FROM schedules LIKE 'all_day'")
            if cur.fetchone() is None:
                cur.execute(
                    "ALTER TABLE schedules ADD COLUMN all_day TINYINT(1) "
                    "NOT NULL DEFAULT 0 AFTER status"
                )
    finally:
        conn.close()


_TIME_RE = re.compile(r"[T ]\s*\d{1,2}:\d{2}")


def input_has_time(value) -> bool:
    """输入里是否显式写了时:分；只有日期时返回 False。"""
    return bool(_TIME_RE.search(str(value or "")))


def parse_local(value, field: str, allow_empty: bool = False) -> datetime | None:
    """解析本地时间。接受 YYYY-MM-DD、YYYY-MM-DD HH:MM[:SS]、ISO 8601。

    带时区的时间会转换到 Asia/Shanghai；返回无时区的本地 datetime。
    """
    if value is None or (isinstance(value, str) and not value.strip()):
        if allow_empty:
            return None
        raise ValueError(f"{field} 不能为空")
    text = str(value).strip()
    try:
        dt = datetime.fromisoformat(text)
    except ValueError as exc:
        raise ValueError(f"{field} 时间格式不对，应为 YYYY-MM-DD HH:MM") from exc
    if dt.tzinfo is not None:
        dt = dt.astimezone(LOCAL_TZ).replace(tzinfo=None)
    return dt.replace(microsecond=0)


def fmt_dt(dt: datetime | None) -> str | None:
    if dt is None:
        return None
    return dt.isoformat(timespec="seconds")


def schedule_json(row: dict) -> dict:
    return {
        "id": int(row["id"]),
        "title": row["title"],
        "notes": row.get("notes") or "",
        "start_at": fmt_dt(row["start_at"]),
        "end_at": fmt_dt(row.get("end_at")),
        "status": row["status"],
        "all_day": bool(row.get("all_day")),
        "created_at": fmt_dt(row.get("created_at")),
        "updated_at": fmt_dt(row.get("updated_at")),
    }


def validate_title(value) -> str:
    title = str(value or "").strip()
    if not title:
        raise ValueError("标题不能为空")
    if len(title) > 255:
        raise ValueError("标题不能超过 255 个字符")
    return title


def validate_notes(value) -> str:
    if value is None:
        return ""
    notes = str(value)
    if len(notes) > 20000:
        raise ValueError("备注不能超过 20000 个字符")
    return notes


def check_range(start: datetime, end: datetime | None) -> None:
    if end is not None and end < start:
        raise ValueError("结束时间不能早于开始时间")


def query_schedules(qs: dict) -> list[dict]:
    where = []
    args = []

    def first(name: str) -> str:
        return (qs.get(name) or [""])[0].strip()

    from_text = first("from")
    to_text = first("to")
    status = first("status")

    if from_text:
        from_dt = parse_local(from_text, "from")
        where.append("start_at >= %s")
        args.append(from_dt)

    if to_text:
        # 只给日期时把 to 当作「包含这一天」；给完整时间时用 <=。
        date_only = len(to_text) == 10 and to_text[4] == "-" and to_text[7] == "-"
        if date_only:
            to_day = date.fromisoformat(to_text)
            where.append("start_at < %s")
            args.append(datetime.combine(to_day + timedelta(days=1), time.min))
        else:
            to_dt = parse_local(to_text, "to")
            where.append("start_at <= %s")
            args.append(to_dt)

    if status:
        if status not in VALID_STATUS:
            raise ValueError("status 只能是 todo / doing / done")
        where.append("status = %s")
        args.append(status)

    sql = "SELECT * FROM schedules"
    if where:
        sql += " WHERE " + " AND ".join(where)
    sql += " ORDER BY start_at ASC, id ASC"

    conn = connect()
    try:
        with conn.cursor() as cur:
            cur.execute(sql, args)
            return [schedule_json(row) for row in cur.fetchall()]
    finally:
        conn.close()


def get_schedule(sid: int) -> dict | None:
    conn = connect()
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT * FROM schedules WHERE id=%s", (sid,))
            row = cur.fetchone()
            return schedule_json(row) if row else None
    finally:
        conn.close()


def create_schedule(payload: dict) -> dict:
    if not isinstance(payload, dict):
        raise ValueError("请求体必须是对象")
    title = validate_title(payload.get("title"))
    start = parse_local(payload.get("start_at"), "start_at")
    end = parse_local(payload.get("end_at"), "end_at", allow_empty=True)
    check_range(start, end)
    notes = validate_notes(payload.get("notes"))
    status = str(payload.get("status") or "todo")
    if status not in VALID_STATUS:
        raise ValueError("status 只能是 todo / doing / done")
    if "all_day" in payload and not isinstance(payload["all_day"], bool):
        raise ValueError("all_day 必须是布尔值")
    if "all_day" in payload:
        all_day = 1 if payload["all_day"] else 0
    else:
        # 没写时间（例如 2026-12-18）会自动成为全天日程。
        all_day = 0 if input_has_time(payload.get("start_at")) else 1

    conn = connect()
    try:
        with conn.cursor() as cur:
            cur.execute(
                "INSERT INTO schedules (title, notes, start_at, end_at, status, all_day) "
                "VALUES (%s, %s, %s, %s, %s, %s)",
                (title, notes, start, end, status, all_day),
            )
            sid = int(cur.lastrowid)
            cur.execute("SELECT * FROM schedules WHERE id=%s", (sid,))
            return schedule_json(cur.fetchone())
    finally:
        conn.close()


def update_schedule(sid: int, payload: dict) -> dict | None:
    if not isinstance(payload, dict):
        raise ValueError("请求体必须是对象")
    sets = []
    args = []

    if "title" in payload:
        sets.append("title=%s")
        args.append(validate_title(payload["title"]))
    if "notes" in payload:
        sets.append("notes=%s")
        args.append(validate_notes(payload["notes"]))
    if "status" in payload:
        status = str(payload["status"] or "")
        if status not in VALID_STATUS:
            raise ValueError("status 只能是 todo / doing / done")
        sets.append("status=%s")
        args.append(status)
    if "all_day" in payload:
        if not isinstance(payload["all_day"], bool):
            raise ValueError("all_day 必须是布尔值")
        sets.append("all_day=%s")
        args.append(1 if payload["all_day"] else 0)
    elif "start_at" in payload:
        sets.append("all_day=%s")
        args.append(0 if input_has_time(payload["start_at"]) else 1)
    if "start_at" in payload:
        sets.append("start_at=%s")
        args.append(parse_local(payload["start_at"], "start_at"))
    if "end_at" in payload:
        sets.append("end_at=%s")
        args.append(parse_local(payload["end_at"], "end_at", allow_empty=True))

    if not sets:
        raise ValueError("没有可修改的字段")

    # 先拿旧值，验证修改后的时间范围；不做任何日程间互斥检查。
    current = get_schedule(sid)
    if current is None:
        return None
    start = parse_local(current["start_at"], "start_at")
    end = parse_local(current["end_at"], "end_at", allow_empty=True)
    if "start_at" in payload:
        start = parse_local(payload["start_at"], "start_at")
    if "end_at" in payload:
        end = parse_local(payload["end_at"], "end_at", allow_empty=True)
    check_range(start, end)

    args.append(sid)
    conn = connect()
    try:
        with conn.cursor() as cur:
            cur.execute(
                "UPDATE schedules SET " + ", ".join(sets) + " WHERE id=%s",
                args,
            )
            cur.execute("SELECT * FROM schedules WHERE id=%s", (sid,))
            row = cur.fetchone()
            return schedule_json(row) if row else None
    finally:
        conn.close()


def delete_schedule(sid: int) -> bool:
    conn = connect()
    try:
        with conn.cursor() as cur:
            rowcount = cur.execute("DELETE FROM schedules WHERE id=%s", (sid,))
            return rowcount > 0
    finally:
        conn.close()


class Handler(BaseHTTPRequestHandler):
    server_version = "DesktopSchedule/1.0"

    def do_OPTIONS(self) -> None:  # noqa: N802
        self.send_response(204)
        self._cors_headers()
        self.send_header("Content-Length", "0")
        self.end_headers()

    def do_GET(self) -> None:  # noqa: N802
        try:
            self._handle_get()
        except Exception as exc:  # noqa: BLE001
            self._handle_error(exc)

    def do_POST(self) -> None:  # noqa: N802
        try:
            self._handle_post()
        except Exception as exc:  # noqa: BLE001
            self._handle_error(exc)

    def do_PATCH(self) -> None:  # noqa: N802
        try:
            self._handle_patch()
        except Exception as exc:  # noqa: BLE001
            self._handle_error(exc)

    def do_DELETE(self) -> None:  # noqa: N802
        try:
            self._handle_delete()
        except Exception as exc:  # noqa: BLE001
            self._handle_error(exc)

    # ------------------------------------------------------------ HTTP 工具

    def _cors_headers(self) -> None:
        self.send_header("Access-Control-Allow-Origin", "*")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PATCH, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type")
        self.send_header("Cache-Control", "no-store")

    def _send_json(self, status: int, payload: dict) -> None:
        body = json.dumps(payload, ensure_ascii=False).encode("utf-8")
        self.send_response(status)
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(body)))
        self._cors_headers()
        self.end_headers()
        self.wfile.write(body)

    def _read_json(self) -> dict:
        try:
            length = int(self.headers.get("Content-Length", "0"))
        except ValueError:
            raise ValueError("Content-Length 不合法") from None
        if length < 0 or length > MAX_BODY:
            raise ValueError("请求体太大")
        raw = self.rfile.read(length)
        if not raw:
            return {}
        try:
            data = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            raise ValueError("请求体不是合法 JSON") from None
        if not isinstance(data, dict):
            raise ValueError("请求体必须是对象")
        return data

    def _handle_error(self, exc: Exception) -> None:
        if isinstance(exc, ValueError):
            self._send_json(400, {"ok": False, "error": str(exc)})
            return
        if isinstance(exc, pymysql.MySQLError):
            print(f"schedule: MySQL error: {exc}", file=sys.stderr, flush=True)
            self._send_json(503, {"ok": False, "error": "数据库暂时不可用"})
            return
        traceback.print_exc()
        self._send_json(500, {"ok": False, "error": "服务器内部错误"})

    # ------------------------------------------------------------ 路由

    def _parts(self) -> tuple[str, list[str]]:
        parsed = urlparse(self.path)
        parts = [p for p in parsed.path.split("/") if p]
        return parsed.path, parts

    def _handle_get(self) -> None:
        path, parts = self._parts()
        if path == "/":
            self._send_json(200, {
                "ok": True,
                "service": "desktop-schedule",
                "api": "/api/schedules",
            })
            return

        if parts == ["api", "health"]:
            conn = connect()
            try:
                with conn.cursor() as cur:
                    cur.execute("SELECT 1 AS ok")
                    cur.fetchone()
            finally:
                conn.close()
            self._send_json(200, {"ok": True, "db": "ok"})
            return

        if parts == ["api", "schedules"]:
            qs = parse_qs(urlparse(self.path).query)
            self._send_json(200, {"ok": True, "schedules": query_schedules(qs)})
            return

        if len(parts) == 3 and parts[:2] == ["api", "schedules"]:
            try:
                sid = int(parts[2])
            except ValueError:
                raise ValueError("日程 id 不合法") from None
            row = get_schedule(sid)
            if row is None:
                self._send_json(404, {"ok": False, "error": "日程不存在"})
            else:
                self._send_json(200, {"ok": True, "schedule": row})
            return

        self._send_json(404, {"ok": False, "error": "not found"})

    def _handle_post(self) -> None:
        _, parts = self._parts()
        if parts == ["api", "schedules"]:
            row = create_schedule(self._read_json())
            self._send_json(201, {"ok": True, "schedule": row})
            return
        self._send_json(404, {"ok": False, "error": "not found"})

    def _handle_patch(self) -> None:
        _, parts = self._parts()
        if len(parts) != 3 or parts[:2] != ["api", "schedules"]:
            self._send_json(404, {"ok": False, "error": "not found"})
            return
        try:
            sid = int(parts[2])
        except ValueError:
            raise ValueError("日程 id 不合法") from None
        row = update_schedule(sid, self._read_json())
        if row is None:
            self._send_json(404, {"ok": False, "error": "日程不存在"})
        else:
            self._send_json(200, {"ok": True, "schedule": row})

    def _handle_delete(self) -> None:
        _, parts = self._parts()
        if len(parts) != 3 or parts[:2] != ["api", "schedules"]:
            self._send_json(404, {"ok": False, "error": "not found"})
            return
        try:
            sid = int(parts[2])
        except ValueError:
            raise ValueError("日程 id 不合法") from None
        if delete_schedule(sid):
            self._send_json(200, {"ok": True})
        else:
            self._send_json(404, {"ok": False, "error": "日程不存在"})

    def log_message(self, fmt: str, *args) -> None:
        print(f"schedule: {self.address_string()} {fmt % args}", file=sys.stderr, flush=True)


def main() -> int:
    try:
        ensure_schema()
    except Exception as exc:  # noqa: BLE001
        print(f"schedule: 无法连接或初始化数据库: {exc}", file=sys.stderr, flush=True)
        return 1

    server = ThreadingHTTPServer((HOST, PORT), Handler)
    server.daemon_threads = True
    print(f"schedule: listening on http://{HOST}:{PORT}  db={DB_KW['database']}", flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
