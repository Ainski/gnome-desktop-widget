/**
 * 天气数据 → 带属性名的表格单元格（纯 JS，不依赖 St / Clutter，可单独用 gjs 测试）。
 *
 * weather.sh --json 的字段：
 *   { ok, name, weather, temp, humidity, wind, aqi, quality, low, high }
 *
 * 目标表格（4 行 2 列，每格都是“属性名：内容”）：
 *   城市：嘉定      | 天气：霾
 *   温度：7.2°      | 湿度：47%
 *   风力：西风2级   | AQI：75
 *   今日最低：2°    | 今日最高：7°
 */

/** 空值统一显示成 '—'。 */
function valueOrDash(value) {
    if (value === undefined || value === null)
        return '—';
    const text = String(value).trim();
    return text === '' ? '—' : text;
}

/** 温度这类带 ° 的值：空值显示 '—'，不显示 '—°'。 */
function degrees(value) {
    const text = valueOrDash(value);
    return text === '—' ? text : `${text}°`;
}

/**
 * 把 weather.sh --json 的结果整理成表格。
 *
 * @param {object} data weather.sh --json 的输出
 * @returns {string[][]} 4 行，每行 2 个单元格的字符串
 */
export function weatherRows(data) {
    const aqi = valueOrDash(data.aqi);
    const air = aqi !== '—'
        ? `AQI：${aqi}`
        : `空气：${valueOrDash(data.quality)}`;

    return [
        [`城市：${valueOrDash(data.name)}`, `天气：${valueOrDash(data.weather)}`],
        [`温度：${degrees(data.temp)}`, `湿度：${valueOrDash(data.humidity)}`],
        [`风力：${valueOrDash(data.wind)}`, air],
        [`今日最低：${degrees(data.low)}`, `今日最高：${degrees(data.high)}`],
    ];
}
