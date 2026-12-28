#!/bin/bash
# 输出当前所选城市的实时天气。
#   默认   ：Pango markup（3 行），供本地前端 /api/preview 用
#   --json ：机器可读 JSON，供 GNOME 扩展把天气排成表格
#
# 城市来自同目录的 config.json（由本地前端写入）：
#   {"code": "101020500", "name": "嘉定", "path": "上海市/嘉定区"}
#
# 数据源：中国天气网（weather.com.cn）
#   d1.weather.com.cn/sk_2d/<AREAID>.html  实时观测（温度/天气现象/湿度/风向风力/AQI）
#   t.weather.itboy.net/api/weather/city/<AREAID>  今日高低温 + 未来 3 天预报（该站镜像中国天气网数据）
#
# 约定：只往 stdout 输出；stderr 必须保持为空（扩展按 stdout 解析）

export LC_ALL=C.UTF-8
ROOT="$(cd "$(dirname "$0")" && pwd)"
CONFIG="$ROOT/config.json"
UA='Mozilla/5.0 (X11; Linux x86_64)'
CURL="$(command -v curl || echo /usr/bin/curl)"
JQ="$(command -v jq || echo /usr/bin/jq)"

CODE=101020500
NAME=嘉定
if [ -f "$CONFIG" ]; then
    c=$(sed -n 's/.*"code"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$CONFIG" | head -1)
    n=$(sed -n 's/.*"name"[[:space:]]*:[[:space:]]*"\([^"]*\)".*/\1/p' "$CONFIG" | head -1)
    [ -n "$c" ] && CODE=$c
    [ -n "$n" ] && NAME=$n
fi

sk=$($CURL -sS -m 8 --noproxy '*' -A "$UA" -e 'http://www.weather.com.cn/' \
     "http://d1.weather.com.cn/sk_2d/${CODE}.html" 2>/dev/null)

fc=$($CURL -sS -m 8 --noproxy '*' -A "$UA" \
     "http://t.weather.itboy.net/api/weather/city/${CODE}" 2>/dev/null)

skfield() { printf '%s' "$sk" | grep -o "\"$1\":\"[^\"]*\"" | head -1 | cut -d'"' -f4; }
fcfield() { printf '%s' "$fc" | grep -o "\"$1\":\"[^\"]*\"" | head -1 | cut -d'"' -f4; }

temp=$(skfield temp)
weather=$(skfield weather)
hum=$(skfield SD)
wd=$(skfield WD)
ws=$(skfield WS)
aqi=$(skfield aqi)
quality=''

if [ -z "$temp" ]; then
    temp=$(fcfield wendu)
    hum=$(fcfield shidu)
    quality=$(fcfield quality)
fi

high=$(fcfield high)
low=$(fcfield low)
high=$(printf '%s' "$high" | sed -e 's/高温 *//' -e 's/℃//' -e 's/[[:space:]]*$//')
low=$(printf '%s' "$low" | sed -e 's/低温 *//' -e 's/℃//' -e 's/[[:space:]]*$//')

esc() { printf '%s' "$1" | sed -e 's/&/\&amp;/g' -e 's/</\&lt;/g' -e 's/>/\&gt;/g'; }

# ---- 机器可读输出：weather.sh --json ----
# GNOME 扩展用这个模式；不带参数时保持原来的 Pango markup，前端预览不用改。
forecast=$("$JQ" -c '(.data.forecast // [])[:3] | map({ymd, week, type, high, low})' <<< "$fc" 2>/dev/null)
[ -n "$forecast" ] || forecast='[]'
if [ "${1:-}" = "--json" ]; then
    if [ -z "$temp" ] && [ -z "$weather" ]; then
        "$JQ" -nc --arg name "$NAME" --arg error "天气获取失败" \
            '{ok:false, name:$name, error:$error}'
    else
        "$JQ" -nc \
            --arg name "$NAME" \
            --arg weather "$weather" \
            --arg temp "$temp" \
            --arg humidity "$hum" \
            --arg wind "${wd}${ws}" \
            --arg aqi "$aqi" \
            --arg quality "$quality" \
            --arg low "$low" \
            --arg high "$high" \
            --argjson forecast "$forecast" \
            '{ok:true, name:$name, weather:$weather, temp:$temp,
              humidity:$humidity, wind:$wind, aqi:$aqi, quality:$quality,
              low:$low, high:$high, forecast:$forecast}'
    fi
    exit 0
fi

if [ -z "$temp" ] && [ -z "$weather" ]; then
    printf '<span foreground="#ff8a7a">%s · 天气获取失败</span>\n' "$(esc "$NAME")"
    exit 0
fi

line1="<span foreground=\"#ffb45c\" weight=\"bold\">$(esc "$NAME")</span>"
[ -n "$weather" ] && line1="$line1 <span foreground=\"#ffe9cf\">· $(esc "$weather")</span>"
[ -n "$temp" ] && line1="$line1  <span size=\"xx-large\" weight=\"bold\" foreground=\"#ffffff\">$(esc "$temp")°</span>"

parts=()
[ -n "$hum" ] && parts+=("湿度 $(esc "$hum")")
[ -n "$wd" ] && parts+=("$(esc "$wd")$(esc "$ws")")
[ -n "$aqi" ] && parts+=("AQI $(esc "$aqi")")
[ -n "$quality" ] && [ -z "$aqi" ] && parts+=("空气 $(esc "$quality")")

line2=''
if [ ${#parts[@]} -gt 0 ]; then
    line2=$(printf '%s · ' "${parts[@]}")
    line2=${line2% · }
fi

line3=''
if [ -n "$high" ] && [ -n "$low" ]; then
    line3="今日 ${low}° ~ ${high}°"
fi

printf '%s\n' "$line1"
[ -n "$line2" ] && printf '<span foreground="#e6c8a8">%s</span>\n' "$line2"
[ -n "$line3" ] && printf '<span foreground="#c9a98c">%s</span>\n' "$line3"
exit 0
