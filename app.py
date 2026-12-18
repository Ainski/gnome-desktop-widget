#!/usr/bin/env python3
"""desktop-widget —— 本地桌面挂件配置服务。

  - 管理天气城市（config.json）与天气预览（weather.sh）；
  - 管理快捷访问条目（shortcuts.json）；
  - 管理桌面布局（layout.json）和组件开关（gnome-extensions enable/disable）；
  - 单页前端，只监听 127.0.0.1，不对外暴露。

不依赖任何第三方库，只用标准库。
"""

from __future__ import annotations

import ast
import json
import os
import re
import subprocess
import sys
import threading
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import urlparse, parse_qs

ROOT = os.path.dirname(os.path.abspath(__file__))
CONFIG = os.path.join(ROOT, "config.json")
CITY_JS = os.path.join(ROOT, "city.js")
INDEX = os.path.join(ROOT, "static", "index.html")
WEATHER_SH = os.path.join(ROOT, "weather.sh")
SHORTCUTS = os.path.join(ROOT, "shortcuts.json")

LAYOUT = os.path.expanduser("~/.config/desktop-widget/layout.json")
SCREEN = os.path.expanduser("~/.config/desktop-widget/screen.json")
WEATHER_POS = os.path.expanduser("~/.config/desktop-widget/pos.json")
QUICK_POS = os.path.expanduser("~/.config/quick-access/pos.json")

# 网页布局编辑器管理的组件。新增组件类型时在这里登记即可。
# 天气 / 快捷访问默认使用相同的 336×380；日程挂件单独用更大的 420×560。
COMPONENT_DEFAULT_W = 336
COMPONENT_DEFAULT_H = 380
COMPONENTS = {
    "desktop-widget": {
        "name": "时钟 + 天气",
        "description": "Cairo 表盘 + 天气表格",
        "uuid": "desktop-widget@local",
        "default_w": COMPONENT_DEFAULT_W,
        "default_h": COMPONENT_DEFAULT_H,
        "min_w": 260,
        "min_h": 380,
    },
    "quick-access": {
        "name": "快捷访问",
        "description": "常用网址 / 文件 / 应用",
        "uuid": "quick-access@local",
        "default_w": COMPONENT_DEFAULT_W,
        "default_h": COMPONENT_DEFAULT_H,
        "min_w": 220,
        "min_h": 160,
    },
    "schedule": {
        "name": "日程",
        "description": "日程表 / 看板，带桌面添加",
        "uuid": "schedule@local",
        "default_w": 420,
        "default_h": 560,
        "min_w": 300,
        "min_h": 360,
    },
}

# 组件的窗口外观默认值。网页端可以按组件覆盖；扩展优先读 layout.json 里的 style。
STYLE_DEFAULTS = {
    "desktop-widget": {
        "bg": "#080c14",
        "bgAlpha": 0.34,
        "border": "#78c8ff",
        "borderAlpha": 0.28,
        "borderWidth": 1,
        "radius": 28,
        "opacity": 1.0,
        "text": "#e8f4ff",
        "clockFace": "#060e1a",
        "clockRing": "#78c8ff",
        "clockTick": "#8fd6ff",
        "clockHand": "#eaf6ff",
        "clockSecond": "#ff4d6d",
    },
    "quick-access": {
        "bg": "#0a0e16",
        "bgAlpha": 0.58,
        "border": "#78c8ff",
        "borderAlpha": 0.26,
        "borderWidth": 1,
        "radius": 16,
        "opacity": 1.0,
        "text": "#e8f4ff",
        "accent": "#7fd4ff",
    },
    "schedule": {
        "bg": "#0a0e16",
        "bgAlpha": 0.58,
        "border": "#78c8ff",
        "borderAlpha": 0.26,
        "borderWidth": 1,
        "radius": 16,
        "opacity": 1.0,
        "text": "#e8f4ff",
        "accent": "#7fd4ff",
    },
}
STYLE_COLOR_KEYS = {
    "bg", "border", "text", "accent",
    "clockFace", "clockRing", "clockTick", "clockHand", "clockSecond",
}
STYLE_ALPHA_KEYS = {"bgAlpha", "borderAlpha", "opacity"}
STYLE_RANGE_KEYS = {"borderWidth": (0, 6), "radius": (0, 48)}
_COLOR_RE = re.compile(r"^#[0-9a-fA-F]{6}$")

APP_DIRS = [
    os.path.expanduser("~/.local/share/applications"),
    "/usr/local/share/applications",
    "/usr/share/applications",
]


PORT = int(os.environ.get("WW_PORT", "8770"))
HOST = "127.0.0.1"

_cities: list[dict] | None = None
_cities_lock = threading.Lock()


# ---------------------------------------------------------------- 城市表

def _walk(node: dict, path: list[str], out: list[dict]) -> None:
    if not isinstance(node, dict):
        return
    if "AREAID" in node:
        out.append({
            "code": str(node["AREAID"]),
            "name": node.get("NAMECN") or (path[-1] if path else ""),
            "path": "/".join(path),
        })
        return
    for key, child in node.items():
        _walk(child, path + [key], out)


def load_cities() -> list[dict]:
    global _cities
    with _cities_lock:
        if _cities is not None:
            return _cities
        with open(CITY_JS, encoding="utf-8") as fh:
            raw = fh.read()
        raw = re.sub(r"^\s*var\s+city_data\s*=\s*", "", raw).strip().rstrip(";")
        data = json.loads(raw)
        out: list[dict] = []
        for province, children in data.items():
            _walk(children, [province], out)
        _cities = out
        return _cities


def search_cities(query: str, limit: int = 40) -> list[dict]:
    q = (query or "").strip()
    cities = load_cities()
    if not q:
        # 空查询给几个常用城市，方便直接点
        preferred = ["嘉定", "北京", "上海", "杭州", "广州", "深圳", "成都", "西安"]
        hits = []
        for name in preferred:
            for c in cities:
                if c["name"] == name:
                    hits.append(c)
                    break
        return hits

    hits = []
    for c in cities:
        if q in c["name"] or q in c["path"]:
            # 名字完全匹配、名字前缀匹配的排前面
            score = 0 if c["name"] == q else (1 if c["name"].startswith(q) else 2)
            hits.append((score, len(c["path"]), c))
    hits.sort(key=lambda t: (t[0], t[1], t[2]["name"]))
    return [c for _, _, c in hits[:limit]]


# ---------------------------------------------------------------- 配置

def read_config() -> dict:
    try:
        with open(CONFIG, encoding="utf-8") as fh:
            return json.load(fh)
    except (FileNotFoundError, json.JSONDecodeError):
        return {}


def write_config(cfg: dict) -> None:
    tmp = CONFIG + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(cfg, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    os.replace(tmp, CONFIG)


# ---------------------------------------------------------------- 天气预览

def run_weather() -> dict:
    try:
        proc = subprocess.run(
            [WEATHER_SH], capture_output=True, text=True, timeout=25,
            env={**os.environ, "LC_ALL": "C.UTF-8"},
        )
    except (subprocess.TimeoutExpired, OSError) as exc:
        return {"ok": False, "error": str(exc), "markup": "", "plain": ""}

    markup = proc.stdout.strip()
    if proc.returncode != 0 or not markup:
        return {
            "ok": False,
            "error": (proc.stderr or "no output").strip(),
            "markup": markup,
            "plain": strip_markup(markup),
        }
    return {"ok": True, "markup": markup, "plain": strip_markup(markup)}


def strip_markup(text: str) -> str:
    return re.sub(r"<[^>]+>", "", text)



# ---------------------------------------------------------------- 桌面布局 / 组件

def _is_num(value) -> bool:
    return isinstance(value, (int, float)) and not isinstance(value, bool)


def _sanitize_style(cid: str, incoming, base: dict | None = None) -> dict:
    """只保留该组件允许的 style 字段，并夹紧 / 校验颜色。"""
    defaults = STYLE_DEFAULTS.get(cid, {})
    out = dict(base) if isinstance(base, dict) else {}
    if not isinstance(incoming, dict):
        return out

    for key, value in incoming.items():
        if key not in defaults:
            continue
        if key in STYLE_COLOR_KEYS:
            if isinstance(value, str) and _COLOR_RE.match(value):
                out[key] = value.lower()
        elif key in STYLE_ALPHA_KEYS:
            if _is_num(value):
                out[key] = round(max(0.0, min(1.0, float(value))), 3)
        elif key in STYLE_RANGE_KEYS:
            if _is_num(value):
                lo, hi = STYLE_RANGE_KEYS[key]
                out[key] = max(lo, min(hi, int(round(value))))
    return out


def _effective_style(cid: str, stored) -> dict:
    out = dict(STYLE_DEFAULTS.get(cid, {}))
    out.update(_sanitize_style(cid, stored))
    return out


def _preserve_extra(entry, rect: dict) -> dict:
    merged = dict(entry) if isinstance(entry, dict) else {}
    merged.update(rect)
    return merged


def _read_json_file(path: str):
    try:
        with open(path, encoding="utf-8") as fh:
            return json.load(fh)
    except (FileNotFoundError, json.JSONDecodeError):
        return None


def _write_json_file(path: str, data) -> None:
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = f"{path}.{os.getpid()}.tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump(data, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    os.replace(tmp, path)


def _run(argv: list[str], timeout: int = 10) -> subprocess.CompletedProcess:
    env = session_env()
    env.setdefault("DBUS_SESSION_BUS_ADDRESS",
                   f"unix:path=/run/user/{os.getuid()}/bus")
    return subprocess.run(argv, capture_output=True, text=True,
                          timeout=timeout, env=env)


def _enabled_uuids() -> set[str]:
    try:
        proc = _run(["gsettings", "get", "org.gnome.shell", "enabled-extensions"])
        raw = proc.stdout.strip()
        value = ast.literal_eval(raw)
        if isinstance(value, list):
            return {str(v) for v in value}
    except Exception:  # noqa: BLE001 - 读不到就当没有，页面不会崩
        pass
    return set()


def _read_screen_size() -> dict | None:
    data = _read_json_file(SCREEN)
    if isinstance(data, dict) and _is_num(data.get("w")) and _is_num(data.get("h")):
        return {"w": int(data["w"]), "h": int(data["h"])}
    return None


def _clamp_rect(rect: dict, screen: dict, meta: dict) -> dict:
    w = min(max(meta["min_w"], int(round(rect["w"]))), int(screen["w"]))
    h = min(max(meta["min_h"], int(round(rect["h"]))), int(screen["h"]))
    x = min(max(int(round(rect["x"])), 0), int(screen["w"]) - w)
    y = min(max(int(round(rect["y"])), 0), int(screen["h"]) - h)
    return {"x": x, "y": y, "w": w, "h": h}


def _screen_from_query(qs) -> dict | None:
    def one(name: str) -> int | None:
        raw = (qs.get(name) or [""])[0]
        try:
            value = int(raw)
        except (TypeError, ValueError):
            return None
        return value if value > 0 else None

    w, h = one("w"), one("h")
    return {"w": w, "h": h} if w and h else None


def ensure_layout(screen_hint: dict | None = None) -> dict:
    """读 layout.json，补齐缺失的组件坐标；返回完整布局。"""
    raw = _read_json_file(LAYOUT)
    # 必须在修改前序列化；layout 可能和 raw 是同一个对象
    before = json.dumps(raw, sort_keys=True, ensure_ascii=False) if raw is not None else None
    layout = raw if isinstance(raw, dict) else {}
    if not isinstance(layout.get("components"), dict):
        layout["components"] = {}
    layout.setdefault("version", 1)

    live = _read_screen_size()
    stored = layout.get("screen")
    screen = None
    if isinstance(stored, dict) and _is_num(stored.get("w")) and _is_num(stored.get("h")):
        screen = {"w": int(stored["w"]), "h": int(stored["h"])}
    # 优先级：天气扩展写的真实主屏尺寸 > 网页传来的浏览器屏幕 > 已保存的 screen > 默认
    if live:
        screen = live
    elif screen_hint:
        screen = screen_hint
    elif screen is None:
        screen = {"w": 1920, "h": 1200}
    layout["screen"] = screen

    legacy_weather = _read_json_file(WEATHER_POS)
    legacy_quick = _read_json_file(QUICK_POS)
    legacy_weather = legacy_weather if isinstance(legacy_weather, dict) else {}
    legacy_quick = legacy_quick if isinstance(legacy_quick, dict) else {}

    def pick(entry, legacy, key, fallback):
        if isinstance(entry, dict) and _is_num(entry.get(key)):
            return entry[key]
        if isinstance(legacy, dict) and _is_num(legacy.get(key)):
            return legacy[key]
        return fallback

    wmeta = COMPONENTS["desktop-widget"]
    w_entry = layout["components"].get("desktop-widget")
    w_entry = w_entry if isinstance(w_entry, dict) else {}
    w = pick(w_entry, legacy_weather, "w", wmeta["default_w"])
    h = pick(w_entry, legacy_weather, "h", wmeta["default_h"])
    x = pick(w_entry, legacy_weather, "x", round(screen["w"] * 0.985) - w)
    y = pick(w_entry, legacy_weather, "y", round(screen["h"] * 0.045))
    w_rect = _clamp_rect({"x": x, "y": y, "w": w, "h": h}, screen, wmeta)
    layout["components"]["desktop-widget"] = _preserve_extra(w_entry, w_rect)

    qmeta = COMPONENTS["quick-access"]
    q_entry = layout["components"].get("quick-access")
    q_entry = q_entry if isinstance(q_entry, dict) else {}
    qw = pick(q_entry, legacy_quick, "w", qmeta["default_w"])
    qh = pick(q_entry, legacy_quick, "h", qmeta["default_h"])
    qx = pick(q_entry, legacy_quick, "x", w_rect["x"])
    qy = pick(q_entry, legacy_quick, "y", w_rect["y"] + w_rect["h"] + 12)
    q_rect = _clamp_rect({"x": qx, "y": qy, "w": qw, "h": qh}, screen, qmeta)
    layout["components"]["quick-access"] = _preserve_extra(q_entry, q_rect)

    smeta = COMPONENTS["schedule"]
    s_entry = layout["components"].get("schedule")
    s_entry = s_entry if isinstance(s_entry, dict) else {}
    sw = pick(s_entry, {}, "w", smeta["default_w"])
    sh = pick(s_entry, {}, "h", smeta["default_h"])
    sx = pick(s_entry, {}, "x", q_rect["x"])
    sy = pick(s_entry, {}, "y", q_rect["y"] + q_rect["h"] + 12)
    s_rect = _clamp_rect({"x": sx, "y": sy, "w": sw, "h": sh}, screen, smeta)
    layout["components"]["schedule"] = _preserve_extra(s_entry, s_rect)

    # 把完整 style 落盘：扩展据此覆盖 theme.css 的默认外观；网页初始也能显示当前值
    for cid in COMPONENTS:
        entry = layout["components"].get(cid)
        if isinstance(entry, dict):
            entry["style"] = _effective_style(cid, entry.get("style"))

    after = json.dumps(layout, sort_keys=True, ensure_ascii=False)
    if before != after:
        _write_json_file(LAYOUT, layout)
    return layout


def layout_payload(screen_hint: dict | None = None) -> dict:
    layout = ensure_layout(screen_hint)
    enabled = _enabled_uuids()
    comps = []
    for cid, meta in COMPONENTS.items():
        entry = layout["components"].get(cid, {})
        comps.append({
            "id": cid,
            "name": meta["name"],
            "description": meta["description"],
            "uuid": meta["uuid"],
            "enabled": meta["uuid"] in enabled,
            "x": entry.get("x", 0),
            "y": entry.get("y", 0),
            "w": entry.get("w", meta["default_w"]),
            "h": entry.get("h", meta["default_h"]),
            "minW": meta["min_w"],
            "minH": meta["min_h"],
            "locked": bool(entry.get("locked", False)),
            "style": _effective_style(cid, entry.get("style")),
            "defaultStyle": dict(STYLE_DEFAULTS[cid]),
        })
    return {"ok": True, "screen": layout["screen"], "components": comps}


def update_layout(payload: dict) -> tuple[bool, str]:
    layout = ensure_layout()
    screen = layout["screen"]
    comps = payload.get("components")
    if not isinstance(comps, dict):
        return False, "components 必须是对象"

    for cid, meta in COMPONENTS.items():
        item = comps.get(cid)
        if not isinstance(item, dict):
            continue

        entry = layout["components"].get(cid)
        entry = entry if isinstance(entry, dict) else {}

        geom_keys = ("x", "y", "w", "h")
        present = [k for k in geom_keys if k in item]
        if present:
            if len(present) != 4 or not all(_is_num(item.get(k)) for k in geom_keys):
                return False, f"{cid} 的 x/y/w/h 必须同时提供且为数字"
            try:
                entry.update(_clamp_rect(item, screen, meta))
            except (TypeError, ValueError):
                return False, f"{cid} 的 x/y/w/h 必须是数字"

        if "locked" in item:
            if not isinstance(item["locked"], bool):
                return False, f"{cid} 的 locked 必须是布尔值"
            entry["locked"] = item["locked"]

        if "style" in item:
            if item["style"] is None:
                entry.pop("style", None)
            elif isinstance(item["style"], dict):
                entry["style"] = _sanitize_style(cid, item["style"], {})
            else:
                return False, f"{cid} 的 style 必须是对象"

        layout["components"][cid] = entry

    _write_json_file(LAYOUT, layout)
    return True, ""


def toggle_component(cid: str, enabled: bool) -> tuple[bool, str]:
    meta = COMPONENTS.get(cid)
    if not meta:
        return False, f"未知组件：{cid}"
    ensure_layout()
    cmd = ["gnome-extensions", "enable" if enabled else "disable", meta["uuid"]]
    try:
        proc = _run(cmd, timeout=20)
    except (OSError, subprocess.SubprocessError) as exc:
        return False, str(exc)
    if proc.returncode != 0:
        return False, (proc.stderr or proc.stdout or "命令执行失败").strip()
    return True, ""


def run_weather_json() -> dict:
    try:
        proc = subprocess.run(
            [WEATHER_SH, "--json"], capture_output=True, text=True, timeout=25,
            env={**os.environ, "LC_ALL": "C.UTF-8"},
        )
    except (subprocess.TimeoutExpired, OSError) as exc:
        return {"ok": False, "error": str(exc)}
    if proc.returncode != 0:
        return {"ok": False, "error": (proc.stderr or "weather.sh 失败").strip()}
    try:
        data = json.loads(proc.stdout.strip())
    except json.JSONDecodeError as exc:
        return {"ok": False, "error": f"JSON 解析失败：{exc}"}
    return data if isinstance(data, dict) else {"ok": False, "error": "bad json"}



# ---------------------------------------------------------------- 快捷访问

def session_env() -> dict:
    """补全图形会话环境变量。

    从终端启动时 DISPLAY / WAYLAND_DISPLAY 本来就有；如果服务是被非图形上下文
    拉起来的（例如 systemd 单元），就从图形会话的进程里捞一份，否则
    xdg-open / gtk-launch 会报 "no display"。

    来源优先级：gnome-shell 的 environ → Xwayland 的 environ → socket 探测。
    （实测 GNOME 50 的 gnome-shell 自己不导出 DISPLAY / WAYLAND_DISPLAY，
      但 Xwayland 进程里两个都有，所以必须两条都看。）
    """
    env = dict(os.environ)
    wanted = ("WAYLAND_DISPLAY", "DISPLAY", "XDG_SESSION_TYPE",
              "XDG_CURRENT_DESKTOP", "XAUTHORITY")

    if all(env.get(k) for k in ("WAYLAND_DISPLAY", "DISPLAY")):
        return env

    def harvest(comm_name: str) -> None:
        try:
            pids = [p for p in os.listdir("/proc") if p.isdigit()]
        except OSError:
            return
        for pid in pids:
            try:
                with open(f"/proc/{pid}/comm", encoding="utf-8") as fh:
                    if fh.read().strip() != comm_name:
                        continue
                with open(f"/proc/{pid}/environ", "rb") as fh:
                    raw = fh.read()
            except OSError:
                continue
            for kv in raw.split(b"\0"):
                if b"=" not in kv:
                    continue
                key, val = kv.split(b"=", 1)
                key = key.decode("utf-8", "replace")
                if key in wanted and not env.get(key):
                    env[key] = val.decode("utf-8", "replace")

    harvest("gnome-shell")
    if not (env.get("WAYLAND_DISPLAY") and env.get("DISPLAY")):
        harvest("Xwayland")

    # 最后兜底：直接看 socket 在不在
    runtime = env.get("XDG_RUNTIME_DIR") or f"/run/user/{os.getuid()}"
    if not env.get("WAYLAND_DISPLAY") and os.path.exists(f"{runtime}/wayland-0"):
        env["WAYLAND_DISPLAY"] = "wayland-0"
    if not env.get("DISPLAY"):
        for n in range(4):
            if os.path.exists(f"/tmp/.X11-unix/X{n}"):
                env["DISPLAY"] = f":{n}"
                break

    return env


def _spawn(argv: list[str]) -> None:
    subprocess.Popen(
        argv,
        env=session_env(),
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        start_new_session=True,
    )


def read_shortcuts() -> list[dict]:
    try:
        with open(SHORTCUTS, encoding="utf-8") as fh:
            data = json.load(fh)
        items = data.get("items", [])
        return items if isinstance(items, list) else []
    except (FileNotFoundError, json.JSONDecodeError):
        return []


def write_shortcuts(items: list[dict]) -> None:
    tmp = SHORTCUTS + ".tmp"
    with open(tmp, "w", encoding="utf-8") as fh:
        json.dump({"items": items}, fh, ensure_ascii=False, indent=2)
        fh.write("\n")
    os.replace(tmp, SHORTCUTS)


_apps_cache: list[dict] | None = None


def scan_apps() -> list[dict]:
    """扫 .desktop 条目，给「应用」类型做下拉候选。"""
    global _apps_cache
    if _apps_cache is not None:
        return _apps_cache

    seen: dict[str, dict] = {}
    for directory in APP_DIRS:
        if not os.path.isdir(directory):
            continue
        for fn in sorted(os.listdir(directory)):
            if not fn.endswith(".desktop"):
                continue
            path = os.path.join(directory, fn)
            try:
                with open(path, encoding="utf-8", errors="replace") as fh:
                    text = fh.read()
            except OSError:
                continue
            if "\nNoDisplay=true" in text or "\nHidden=true" in text:
                continue
            name = None
            for line in text.splitlines():
                if line.startswith("Name="):
                    name = line[5:].strip()
                    break
            if not name:
                continue
            seen.setdefault(fn, {"id": fn, "name": name, "path": path})

    _apps_cache = sorted(seen.values(), key=lambda a: a["name"].lower())
    return _apps_cache


def validate_target(kind: str, target: str) -> tuple[bool, str]:
    """只做校验，**不产生任何副作用**。

    添加条目时调这个，不要调 launch()——否则「点添加」会顺手把网址/应用真的打开，
    这正是第一版的 bug。
    """
    target = (target or "").strip()
    if not target:
        return False, "目标为空"

    if kind == "url":
        if not re.match(r"^https?://", target, re.I):
            return False, "网址必须以 http:// 或 https:// 开头"
        return True, ""

    if kind == "file":
        path = os.path.expanduser(os.path.expandvars(target))
        if not os.path.exists(path):
            return False, f"文件不存在：{path}"
        return True, ""

    if kind == "app":
        if target.startswith("desktop:"):
            app_id = target[len("desktop:"):]
            if not any(a["id"] == app_id for a in scan_apps()):
                return False, f"没找到这个应用：{app_id}"
        return True, ""

    return False, f"未知类型 {kind}"


def launch(kind: str, target: str) -> tuple[bool, str]:
    """真正把东西拉起来。返回 (成功?, 说明)。"""
    ok, msg = validate_target(kind, target)
    if not ok:
        return False, msg

    target = target.strip()

    if kind == "url":
        _spawn(["xdg-open", target])
        return True, f"已在默认浏览器打开 {target}"

    if kind == "file":
        path = os.path.expanduser(os.path.expandvars(target))
        _spawn(["xdg-open", path])
        return True, f"已用默认程序打开 {path}"

    if kind == "app":
        if target.startswith("desktop:"):
            app_id = target[len("desktop:"):]
            _spawn(["gtk-launch", app_id])
            return True, f"已启动 {app_id}"
        if target.startswith("cmd:"):
            _spawn(["bash", "-lc", target[len("cmd:"):]])
            return True, "已执行命令"
        if target.endswith(".desktop"):
            _spawn(["gtk-launch", target])
            return True, f"已启动 {target}"
        _spawn(["bash", "-lc", target])
        return True, f"已执行：{target}"

    return False, f"未知类型 {kind}"


def browse_dir(path: str) -> dict:
    """给「文件」类型用的服务端目录浏览。"""
    path = os.path.expanduser(path or "~")
    path = os.path.abspath(path)
    if not os.path.isdir(path):
        return {"ok": False, "error": f"不是目录：{path}"}

    entries = []
    try:
        names = sorted(os.listdir(path), key=lambda n: (not os.path.isdir(os.path.join(path, n)), n.lower()))
    except PermissionError:
        return {"ok": False, "error": f"没有权限读取：{path}"}

    for name in names[:800]:
        if name.startswith("."):
            continue
        full = os.path.join(path, name)
        try:
            is_dir = os.path.isdir(full)
        except OSError:
            is_dir = False
        entries.append({"name": name, "path": full, "is_dir": is_dir})

    parent = os.path.dirname(path.rstrip("/")) or "/"
    return {"ok": True, "path": path, "parent": parent, "entries": entries}


# ---------------------------------------------------------------- HTTP

class Handler(BaseHTTPRequestHandler):
    server_version = "desktop-widget/1.0"

    def log_message(self, fmt: str, *args) -> None:  # 静音访问日志
        pass

    # ---- helpers
    def _send(self, code: int, body: bytes, ctype: str) -> None:
        self.send_response(code)
        self.send_header("Content-Type", ctype)
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)

    def _json(self, payload: dict, code: int = 200) -> None:
        self._send(code, json.dumps(payload, ensure_ascii=False).encode("utf-8"),
                   "application/json; charset=utf-8")

    # ---- routes
    def do_GET(self) -> None:
        parsed = urlparse(self.path)
        route = parsed.path
        qs = parse_qs(parsed.query)

        if route in ("/", "/index.html"):
            try:
                with open(INDEX, "rb") as fh:
                    self._send(200, fh.read(), "text/html; charset=utf-8")
            except FileNotFoundError:
                self._send(404, b"index.html missing", "text/plain; charset=utf-8")
            return

        if route == "/api/search":
            q = (qs.get("q") or [""])[0]
            self._json({"ok": True, "query": q, "results": search_cities(q)})
            return

        if route == "/api/config":
            self._json({"ok": True, "config": read_config()})
            return

        if route == "/api/preview":
            self._json({"ok": True, **run_weather()})
            return

        if route == "/api/count":
            self._json({"ok": True, "count": len(load_cities())})
            return

        if route == "/api/layout":
            self._json(layout_payload(_screen_from_query(qs)))
            return

        if route == "/api/weather":
            self._json(run_weather_json())
            return

        if route == "/api/shortcuts":
            self._json({"ok": True, "items": read_shortcuts()})
            return

        if route == "/api/apps":
            self._json({"ok": True, "apps": scan_apps()})
            return

        if route == "/api/browse":
            path = (qs.get("path") or ["~"])[0]
            self._json({"ok": True, **browse_dir(path)})
            return

        self._send(404, b"not found", "text/plain; charset=utf-8")

    def do_POST(self) -> None:
        parsed = urlparse(self.path)
        route = parsed.path

        length = int(self.headers.get("Content-Length") or 0)
        try:
            payload = json.loads(self.rfile.read(length) or b"{}")
        except json.JSONDecodeError:
            self._json({"ok": False, "error": "bad json"}, 400)
            return

        if route == "/api/shortcuts/add":
            self._add_shortcut(payload)
            return

        if route == "/api/shortcuts/remove":
            sid = str(payload.get("id") or "")
            items = [i for i in read_shortcuts() if i.get("id") != sid]
            write_shortcuts(items)
            self._json({"ok": True, "items": items})
            return

        if route == "/api/open":
            ok, msg = launch(str(payload.get("type") or ""), str(payload.get("target") or ""))
            self._json({"ok": ok, "message": msg}, 200 if ok else 400)
            return

        if route == "/api/layout":
            ok, msg = update_layout(payload)
            if not ok:
                self._json({"ok": False, "error": msg}, 400)
                return
            self._json(layout_payload())
            return

        if route == "/api/components/toggle":
            cid = str(payload.get("id") or "")
            enabled = bool(payload.get("enabled"))
            ok, msg = toggle_component(cid, enabled)
            if not ok:
                self._json({"ok": False, "error": msg}, 400)
                return
            self._json(layout_payload())
            return

        if route != "/api/config":
            self._send(404, b"not found", "text/plain; charset=utf-8")
            return

        code = str(payload.get("code") or "").strip()
        name = str(payload.get("name") or "").strip()
        path = str(payload.get("path") or "").strip()

        if not re.fullmatch(r"\d{9}", code):
            self._json({"ok": False, "error": "城市代码必须是 9 位数字"}, 400)
            return
        if not any(c["code"] == code for c in load_cities()):
            self._json({"ok": False, "error": f"城市表里没有代码 {code}"}, 400)
            return

        cfg = read_config()
        cfg.update({"code": code, "name": name, "path": path})
        write_config(cfg)

        preview = run_weather()
        self._json({"ok": True, "config": cfg, "refresh": "挂件 10 分钟内自动刷新", **preview})

    # ---- 快捷访问：新增一条
    def _add_shortcut(self, payload: dict) -> None:
        kind = str(payload.get("type") or "").strip()
        name = str(payload.get("name") or "").strip()
        target = str(payload.get("target") or "").strip()

        if kind not in ("url", "file", "app"):
            self._json({"ok": False, "error": "类型只能是 url / file / app"}, 400)
            return
        if not target:
            self._json({"ok": False, "error": "目标不能为空"}, 400)
            return

        # 只校验，不启动 —— 添加动作不应该真的把东西打开
        ok, msg = validate_target(kind, target)
        if not ok:
            self._json({"ok": False, "error": msg}, 400)
            return

        if not name:
            if kind == "url":
                name = re.sub(r"^https?://(www\.)?", "", target).split("/")[0]
            elif kind == "file":
                name = os.path.basename(target.rstrip("/")) or target
            elif target.startswith("desktop:"):
                app_id = target[len("desktop:"):]
                name = next((a["name"] for a in scan_apps() if a["id"] == app_id), app_id)
            else:
                name = target.split(":")[-1] if ":" in target else target

        items = read_shortcuts()
        items.append({
            "id": f"{kind}-{len(items)}-{abs(hash(target)) % 10**6}",
            "type": kind,
            "name": name,
            "target": target,
        })
        write_shortcuts(items)
        self._json({"ok": True, "items": items, "message": f"已添加「{name}」"})


def main() -> int:
    try:
        cities = load_cities()
    except Exception as exc:  # noqa: BLE001
        print(f"城市表解析失败：{exc}", file=sys.stderr)
        return 1

    if not os.path.exists(CONFIG):
        write_config({"code": "101020500", "name": "嘉定", "path": "上海市/嘉定区"})

    ensure_layout()  # 首次启动时迁移旧 pos.json 并生成 layout.json

    server = ThreadingHTTPServer((HOST, PORT), Handler)
    print(f"desktop-widget: {len(cities)} 个城市已载入")
    print(f"  打开 http://{HOST}:{PORT}  （Ctrl-C 停止）")
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        print("\n已停止")
    finally:
        server.server_close()
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
