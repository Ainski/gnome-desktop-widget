/**
 * 公共调试输出。
 *
 * 用法：
 *   import {createDebug} from './lib/shared/debug.js';
 *   const debug = createDebug('[desktop-widget]');
 *   debug('enable', {x: 1});
 *
 * 也可以同时写文件（quick-access 的 debug.log）：
 *   const debug = createDebug('[quick-access]', {filePath, maxLines: 80});
 */

import {readTextFile, writeTextFile} from './storage.js';

export const DEBUG = true;

function formatArg(value) {
    if (typeof value === 'string')
        return value;
    try {
        return JSON.stringify(value);
    } catch (e) {
        return String(value);
    }
}

export function createDebug(prefix, options = {}) {
    const {filePath = null, maxLines = 80} = options;

    return (...args) => {
        if (!DEBUG)
            return;

        const text = args.map(formatArg).join(' ');
        console.log(prefix, text);

        if (!filePath)
            return;

        const prev = readTextFile(filePath) ?? '';
        const lines = (prev + `${new Date().toISOString()} ${text}\n`).split('\n');
        writeTextFile(filePath, lines.slice(-maxLines).join('\n'));
    };
}
