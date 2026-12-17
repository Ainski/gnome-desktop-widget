#!/usr/bin/env python3
"""把 shared/theme.css 内联进扩展的 stylesheet.css。

用法：
    build_css.py <源 stylesheet.css> <shared/theme.css> <输出 stylesheet.css>

源文件里必须有一行 `/* @include theme.css */`，它会被替换成 theme.css 的内容。
"""

import sys
from pathlib import Path

MARKER = "/* @include theme.css */"


def main() -> int:
    if len(sys.argv) != 4:
        print(__doc__, file=sys.stderr)
        return 2

    src = Path(sys.argv[1])
    theme = Path(sys.argv[2])
    out = Path(sys.argv[3])

    text = src.read_text(encoding="utf-8")
    theme_text = theme.read_text(encoding="utf-8")

    if MARKER not in text:
        print(f"{src}: 找不到标记 {MARKER}", file=sys.stderr)
        return 1

    out.write_text(text.replace(MARKER, theme_text, 1), encoding="utf-8")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
