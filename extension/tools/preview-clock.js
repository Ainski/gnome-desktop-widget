#!/usr/bin/env gjs -m
/**
 * 不启动 GNOME Shell，直接把时钟画成 PNG —— 调表盘时用它看效果。
 *
 * 用法：
 *   gjs -m extension/tools/preview-clock.js
 *   gjs -m extension/tools/preview-clock.js ~/tmp_files/clock.png
 *
 * 默认输出 ~/tmp_files/clock-preview.png（临时文件统一放 tmp_files）。
 */

import Cairo from 'cairo';
import GLib from 'gi://GLib';
import System from 'system';

import {CLOCK_SIZE, drawClock} from '../desktop-widget@local/lib/clock.js';

const out = System.programArgs[0] ??
    GLib.build_filenamev([GLib.get_home_dir(), 'tmp_files', 'clock-preview.png']);
GLib.mkdir_with_parents(GLib.path_get_dirname(out), 0o755);

const scale = 2; // 放大两倍，方便看清刻度
const size = CLOCK_SIZE * scale;
const surface = new Cairo.ImageSurface(Cairo.Format.ARGB32, size, size);
const ctx = new Cairo.Context(surface);

// 垫一层深色底，避免透明 PNG 在一些看图器里看不清
ctx.setSourceRGBA(0.043, 0.071, 0.125, 1);
ctx.paint();
ctx.scale(scale, scale);

drawClock(ctx, CLOCK_SIZE, new Date());
surface.writeToPNG(out);
print(`wrote ${out}`);
