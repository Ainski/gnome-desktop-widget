#!/usr/bin/env gjs -m
/**
 * 不启动 GNOME Shell，用样例数据检查 weatherRows() 的输出。
 *
 * 用法：
 *   gjs -m extension/tools/inspect-weather.js
 *
 * 期望看到四行（用 | 分隔的 2 列）：
 *   城市：嘉定 | 天气：霾
 *   温度：7.2° | 湿度：47%
 *   风力：西风2级 | AQI：75
 *   今日最低：2° | 今日最高：7°
 */

import {weatherRows} from '../desktop-widget@local/lib/weather.js';

const sample = {
    ok: true,
    name: '嘉定',
    weather: '霾',
    temp: '7.2',
    humidity: '47%',
    wind: '西风2级',
    aqi: '75',
    quality: '',
    low: '2',
    high: '7',
};

for (const row of weatherRows(sample))
    print(row.join(' | '));
