#!/usr/bin/env python3
"""desktop-widget —— 本地日程后端（MySQL）。

只监听 127.0.0.1，提供 JSON API 给桌面挂件和配置网页使用。
本服务和配置网页都由 systemd --user 自启动。

API（全部返回 JSON）：
  GET    /api/health
  GET    /api/schedules[?from=YYYY-MM-DD&to=YYYY-MM-DD&status=todo|doing|done]
  POST   /api/schedules              {title, start_at, end_at?, notes?, status?, all_day?}
                                     周期任务带 repeat_freq / repeat_until（只按日期，全天）
  PATCH  /api/schedules/<id>         {任意可修改字段}
  DELETE /api/schedules/<id>
  # 周期任务下一次实例使用虚拟 id：r:<规则 id>，与普通日程一起返回
  # 同一虚拟 id 也可 PATCH 标题/状态/重复规则，或 DELETE 整条周期任务

时间按本机 Asia/Shanghai 本地时间处理；start_at 只有日期时自动记为全天；
不检查也不阻止日程时间重叠。
"""

from __future__ import annotations

import calendar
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
VALID_FREQ = {"daily", "weekly", "monthly", "yearly"}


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

RECURRING_SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS recurring_tasks (
    id BIGINT UNSIGNED NOT NULL AUTO_INCREMENT,
    title VARCHAR(255) NOT NULL,
    notes TEXT NULL,
    start_date DATE NOT NULL,
    end_date DATE NOT NULL,
    start_time TIME NULL,
    end_time TIME NULL,
    frequency ENUM('daily','weekly','monthly','yearly') NOT NULL,
    weekdays VARCHAR(32) NULL,
    status ENUM('todo','doing','done') NOT NULL DEFAULT 'todo',
    occurrence_date DATE NULL,
    created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
        ON UPDATE CURRENT_TIMESTAMP,
    PRIMARY KEY (id),
    KEY idx_recurring_range (start_date, end_date)
) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
"""


def connect():
    return pymysql.connect(**DB_KW)


def ensure_schema() -> None:
    conn = connect()
    try:
        with conn.cursor() as cur:
            cur.execute(SCHEMA_SQL)
            cur.execute(RECURRING_SCHEMA_SQL)
            # 旧库迁移：all_day 是后加的；已有数据默认 false。
            cur.execute("SHOW COLUMNS FROM schedules LIKE 'all_day'")
            if cur.fetchone() is None:
                cur.execute(
                    "ALTER TABLE schedules ADD COLUMN all_day TINYINT(1) "
                    "NOT NULL DEFAULT 0 AFTER status"
                )
            cur.execute("SHOW COLUMNS FROM recurring_tasks LIKE 'start_time'")
            if cur.fetchone() is None:
                cur.execute(
                    "ALTER TABLE recurring_tasks ADD COLUMN start_time TIME NULL "
                    "AFTER end_date"
                )
            cur.execute("SHOW COLUMNS FROM recurring_tasks LIKE 'end_time'")
            if cur.fetchone() is None:
                cur.execute(
                    "ALTER TABLE recurring_tasks ADD COLUMN end_time TIME NULL "
                    "AFTER start_time"
                )
            cur.execute("SHOW COLUMNS FROM recurring_tasks LIKE 'weekdays'")
            if cur.fetchone() is None:
                cur.execute(
                    "ALTER TABLE recurring_tasks ADD COLUMN weekdays VARCHAR(32) NULL "
                    "AFTER frequency"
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


def today_local() -> date:
    return datetime.now(LOCAL_TZ).date()


def validate_frequency(value) -> str:
    frequency = str(value or "").strip().lower()
    if frequency not in VALID_FREQ:
        raise ValueError("频率只能是 daily / weekly / monthly / yearly")
    return frequency


def parse_day(value, field: str) -> date:
    return parse_local(value, field).date()


def parse_time_value(value, field: str) -> time | None:
    if value is None or (isinstance(value, str) and not value.strip()):
        return None
    try:
        parsed = time.fromisoformat(str(value).strip())
    except ValueError as exc:
        raise ValueError(f"{field} 时间格式应为 HH:MM") from exc
    return parsed.replace(microsecond=0)


WEEKDAY_NAMES = {
    'mon': 0, 'monday': 0, '一': 0,
    'tue': 1, 'tuesday': 1, '二': 1,
    'wed': 2, 'wednesday': 2, '三': 2,
    'thu': 3, 'thursday': 3, '四': 3,
    'fri': 4, 'friday': 4, '五': 4,
    'sat': 5, 'saturday': 5, '六': 5,
    'sun': 6, 'sunday': 6, '日': 6, '天': 6,
}


def parse_weekdays(value) -> list[int]:
    """0=周一 ... 6=周日；接受数组、逗号字符串或英文/中文名。"""
    if value is None or value == "":
        return []
    parts = value if isinstance(value, (list, tuple)) else str(value).split(',')
    days = []
    for part in parts:
        text = str(part).strip().lower()
        if not text:
            continue
        if text.isdigit():
            day = int(text)
        else:
            day = WEEKDAY_NAMES.get(text, -1)
        if day < 0 or day > 6:
            raise ValueError("重复星期只能是周一到周日（0-6 或 mon-sun）")
        days.append(day)
    return sorted(set(days))


def weekdays_from_row(value) -> list[int]:
    return parse_weekdays(value) if value else []


def time_from_row(value) -> time | None:
    if value is None:
        return None
    if isinstance(value, time):
        return value
    if isinstance(value, timedelta):
        total = int(value.total_seconds())
        return time((total // 3600) % 24, (total % 3600) // 60, total % 60)
    return time.fromisoformat(str(value))


def check_recurring_times(start_time: time | None, end_time: time | None) -> None:
    if start_time is None and end_time is not None:
        raise ValueError("有结束时间时必须填写开始时间")
    if start_time is not None and end_time is not None and end_time < start_time:
        raise ValueError("结束时间不能早于开始时间")


def add_months(day: date, months: int) -> date:
    total = day.year * 12 + (day.month - 1) + months
    year, month = divmod(total, 12)
    month += 1
    last = calendar.monthrange(year, month)[1]
    return date(year, month, min(day.day, last))


def next_occurrence(start_date: date, end_date: date, frequency: str, today: date, weekdays=None) -> date | None:
    """返回 >= today 的下一次日期；超过结束日期返回 None。"""
    if start_date > end_date:
        return None
    if frequency == "weekly" and weekdays:
        candidate = max(start_date, today)
        while candidate <= end_date:
            if candidate.weekday() in weekdays:
                return candidate
            candidate += timedelta(days=1)
        return None
    if frequency in ("daily", "weekly"):
        step = 1 if frequency == "daily" else 7
        if start_date >= today:
            candidate = start_date
        else:
            days = (today - start_date).days
            n = (days + step - 1) // step
            candidate = start_date + timedelta(days=n * step)
    else:
        months = 1 if frequency == "monthly" else 12
        if start_date >= today:
            candidate = start_date
        else:
            approx = (today.year - start_date.year) * 12 + (today.month - start_date.month)
            periods = approx // months
            if periods < 0:
                periods = 0
            while True:
                candidate = add_months(start_date, periods * months)
                if candidate >= today:
                    break
                periods += 1
    if candidate > end_date:
        return None
    return candidate


def recurring_json(row: dict, occurrence_date: date) -> dict:
    start_time = time_from_row(row.get("start_time"))
    end_time = time_from_row(row.get("end_time"))
    start_at = f"{occurrence_date.isoformat()}T00:00:00"
    end_at = None
    if start_time is not None:
        start_at = f"{occurrence_date.isoformat()}T{start_time.strftime('%H:%M:%S')}"
    if end_time is not None:
        end_at = f"{occurrence_date.isoformat()}T{end_time.strftime('%H:%M:%S')}"
    return {
        "id": f"r:{int(row['id'])}",
        "title": row["title"],
        "notes": row.get("notes") or "",
        "start_at": start_at,
        "end_at": end_at,
        "status": row["status"],
        "all_day": start_time is None,
        "start_time": start_time.strftime("%H:%M") if start_time is not None else None,
        "end_time": end_time.strftime("%H:%M") if end_time is not None else None,
        "created_at": fmt_dt(row.get("created_at")),
        "updated_at": fmt_dt(row.get("updated_at")),
        "recurring": True,
        "rule_id": int(row["id"]),
        "repeat_freq": row["frequency"],
        "repeat_weekdays": weekdays_from_row(row.get("weekdays")),
        "repeat_start": row["start_date"].isoformat(),
        "repeat_until": row["end_date"].isoformat(),
        "occurrence_date": occurrence_date.isoformat(),
    }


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


def advance_recurring_row(cur, row: dict, today: date) -> dict | None:
    next_date = next_occurrence(row["start_date"], row["end_date"], row["frequency"], today,
                                weekdays_from_row(row.get("weekdays")))
    if next_date is None:
        return None
    if row["occurrence_date"] != next_date:
        # 这一次已经过去：推进到下一次，并清掉上一次的完成状态。
        cur.execute(
            "UPDATE recurring_tasks SET occurrence_date=%s, status='todo' WHERE id=%s",
            (next_date, row["id"]),
        )
        row = dict(row)
        row["occurrence_date"] = next_date
        row["status"] = "todo"
    return recurring_json(row, next_date)


def refresh_recurring() -> list[dict]:
    today = today_local()
    conn = connect()
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT * FROM recurring_tasks ORDER BY start_date, id")
            items = []
            for row in cur.fetchall():
                item = advance_recurring_row(cur, row, today)
                if item is not None:
                    items.append(item)
            return items
    finally:
        conn.close()


def get_recurring(rid: int) -> dict | None:
    today = today_local()
    conn = connect()
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT * FROM recurring_tasks WHERE id=%s", (rid,))
            row = cur.fetchone()
            if row is None:
                return None
            return advance_recurring_row(cur, row, today)
    finally:
        conn.close()


def query_schedules(qs: dict) -> list[dict]:
    where = []
    args = []

    def first(name: str) -> str:
        return (qs.get(name) or [""])[0].strip()

    from_text = first("from")
    to_text = first("to")
    status = first("status")

    from_dt = parse_local(from_text, "from") if from_text else None
    to_bound = None
    to_exclusive = False
    if to_text:
        # 只给日期时把 to 当作「包含这一天」；给完整时间时用 <=。
        date_only = len(to_text) == 10 and to_text[4] == "-" and to_text[7] == "-"
        if date_only:
            to_day = date.fromisoformat(to_text)
            to_bound = datetime.combine(to_day + timedelta(days=1), time.min)
            to_exclusive = True
        else:
            to_bound = parse_local(to_text, "to")

    if from_dt is not None:
        where.append("start_at >= %s")
        args.append(from_dt)
    if to_bound is not None:
        where.append("start_at < %s" if to_exclusive else "start_at <= %s")
        args.append(to_bound)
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
            items = [schedule_json(row) for row in cur.fetchall()]
    finally:
        conn.close()

    # 周期任务只返回下一次；用它自己的规则过滤 from / to / status。
    for item in refresh_recurring():
        item_dt = parse_local(item["start_at"], "start_at")
        if from_dt is not None and item_dt < from_dt:
            continue
        if to_bound is not None:
            if to_exclusive and item_dt >= to_bound:
                continue
            if not to_exclusive and item_dt > to_bound:
                continue
        if status and item["status"] != status:
            continue
        items.append(item)

    items.sort(key=lambda item: (item["start_at"] or "", str(item["id"])))
    return items


def get_schedule(sid: int) -> dict | None:
    conn = connect()
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT * FROM schedules WHERE id=%s", (sid,))
            row = cur.fetchone()
            return schedule_json(row) if row else None
    finally:
        conn.close()


def create_recurring(payload: dict) -> dict:
    if not isinstance(payload, dict):
        raise ValueError("请求体必须是对象")
    title = validate_title(payload.get("title"))
    notes = validate_notes(payload.get("notes"))
    start_text = payload.get("repeat_start") or payload.get("start_at")
    start_date = parse_day(start_text, "开始日期")
    end_text = payload.get("repeat_until")
    if not end_text:
        raise ValueError("周期任务需要填写结束日期 repeat_until")
    end_date = parse_day(end_text, "重复结束日期")
    frequency = validate_frequency(payload.get("repeat_freq"))
    start_time = parse_time_value(payload.get("start_time"), "start_time")
    end_time = parse_time_value(payload.get("end_time"), "end_time")
    check_recurring_times(start_time, end_time)
    weekdays = parse_weekdays(payload.get("repeat_weekdays"))
    if frequency != "weekly":
        weekdays = []
    if end_date < start_date:
        raise ValueError("结束日期不能早于开始日期")
    next_date = next_occurrence(start_date, end_date, frequency, today_local(), weekdays)
    if next_date is None:
        raise ValueError("这个周期范围内没有下一次任务")

    conn = connect()
    try:
        with conn.cursor() as cur:
            cur.execute(
                "INSERT INTO recurring_tasks "
                "(title, notes, start_date, end_date, start_time, end_time, "
                "frequency, weekdays, status, occurrence_date) "
                "VALUES (%s, %s, %s, %s, %s, %s, %s, %s, 'todo', %s)",
                (title, notes, start_date, end_date, start_time, end_time,
                 frequency, ",".join(str(d) for d in weekdays) if weekdays else None,
                 next_date),
            )
            rid = int(cur.lastrowid)
            cur.execute("SELECT * FROM recurring_tasks WHERE id=%s", (rid,))
            return recurring_json(cur.fetchone(), next_date)
    finally:
        conn.close()


def create_schedule(payload: dict) -> dict:
    if not isinstance(payload, dict):
        raise ValueError("请求体必须是对象")
    repeat = str(payload.get("repeat_freq") or "").strip().lower()
    if repeat not in ("", "none"):
        return create_recurring(payload)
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


def update_recurring(rid: int, payload: dict) -> dict | None:
    if not isinstance(payload, dict):
        raise ValueError("请求体必须是对象")

    conn = connect()
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT * FROM recurring_tasks WHERE id=%s", (rid,))
            row = cur.fetchone()
            if row is None:
                return None

            title = row["title"]
            notes = row["notes"] or ""
            start_date = row["start_date"]
            end_date = row["end_date"]
            start_time = time_from_row(row.get("start_time"))
            end_time = time_from_row(row.get("end_time"))
            frequency = row["frequency"]
            weekdays = weekdays_from_row(row.get("weekdays"))
            status = row["status"]

            if "title" in payload:
                title = validate_title(payload["title"])
            if "notes" in payload:
                notes = validate_notes(payload["notes"])
            if "repeat_freq" in payload:
                freq = str(payload.get("repeat_freq") or "").strip().lower()
                if freq in ("", "none"):
                    raise ValueError("周期任务不能改成不重复，请删除后新建")
                frequency = validate_frequency(freq)
            if "repeat_start" in payload:
                start_date = parse_day(payload["repeat_start"], "开始日期")
            elif "start_at" in payload:
                start_date = parse_day(payload["start_at"], "开始日期")
            if "repeat_weekdays" in payload:
                weekdays = parse_weekdays(payload.get("repeat_weekdays"))
                if frequency != "weekly":
                    weekdays = []
            if "repeat_until" in payload:
                if not payload.get("repeat_until"):
                    raise ValueError("周期任务需要填写结束日期 repeat_until")
                end_date = parse_day(payload["repeat_until"], "重复结束日期")
            if "start_time" in payload:
                start_time = parse_time_value(payload.get("start_time"), "start_time")
            if "end_time" in payload:
                end_time = parse_time_value(payload.get("end_time"), "end_time")
            check_recurring_times(start_time, end_time)
            if end_date < start_date:
                raise ValueError("结束日期不能早于开始日期")

            next_date = next_occurrence(start_date, end_date, frequency, today_local(), weekdays)
            if next_date is None:
                raise ValueError("这个周期范围内没有下一次任务")

            # 日期推进时清掉上一次的 done/doing；显式带 status 的请求再覆盖它。
            if row["occurrence_date"] != next_date:
                status = "todo"
            if "status" in payload:
                requested = str(payload.get("status") or "")
                if requested not in VALID_STATUS:
                    raise ValueError("status 只能是 todo / doing / done")
                status = requested

            cur.execute(
                "UPDATE recurring_tasks "
                "SET title=%s, notes=%s, start_date=%s, end_date=%s, "
                "start_time=%s, end_time=%s, frequency=%s, weekdays=%s, "
                "status=%s, occurrence_date=%s WHERE id=%s",
                (title, notes, start_date, end_date, start_time, end_time,
                 frequency, ",".join(str(d) for d in weekdays) if weekdays else None,
                 status, next_date, rid),
            )
            cur.execute("SELECT * FROM recurring_tasks WHERE id=%s", (rid,))
            return recurring_json(cur.fetchone(), next_date)
    finally:
        conn.close()


def delete_recurring(rid: int) -> bool:
    conn = connect()
    try:
        with conn.cursor() as cur:
            rowcount = cur.execute("DELETE FROM recurring_tasks WHERE id=%s", (rid,))
            return rowcount > 0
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


def parse_schedule_ref(raw: str) -> tuple[str, int]:
    if raw.startswith("r:"):
        try:
            return "recurring", int(raw[2:])
        except ValueError:
            raise ValueError("周期任务 id 不合法") from None
    try:
        return "schedule", int(raw)
    except ValueError:
        raise ValueError("日程 id 不合法") from None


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
            kind, ref_id = parse_schedule_ref(parts[2])
            row = get_recurring(ref_id) if kind == "recurring" else get_schedule(ref_id)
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
        kind, ref_id = parse_schedule_ref(parts[2])
        payload = self._read_json()
        row = (update_recurring(ref_id, payload) if kind == "recurring"
               else update_schedule(ref_id, payload))
        if row is None:
            self._send_json(404, {"ok": False, "error": "日程不存在"})
        else:
            self._send_json(200, {"ok": True, "schedule": row})

    def _handle_delete(self) -> None:
        _, parts = self._parts()
        if len(parts) != 3 or parts[:2] != ["api", "schedules"]:
            self._send_json(404, {"ok": False, "error": "not found"})
            return
        kind, ref_id = parse_schedule_ref(parts[2])
        deleted = (delete_recurring(ref_id) if kind == "recurring"
                   else delete_schedule(ref_id))
        if deleted:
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
