/**
 * 公共文件读写：JSON / 文本；写入时自动创建父目录。
 */

import GLib from 'gi://GLib';

/** 读文本；失败返回 null。 */
export function readTextFile(path) {
    try {
        const [ok, bytes] = GLib.file_get_contents(path);
        if (!ok)
            return null;
        return new TextDecoder().decode(bytes);
    } catch (e) {
        return null;
    }
}

/** 写文本；返回是否成功。 */
export function writeTextFile(path, text) {
    try {
        GLib.mkdir_with_parents(GLib.path_get_dirname(path), 0o755);
        return GLib.file_set_contents(path, text);
    } catch (e) {
        logError(e, `存储失败：${path}`);
        return false;
    }
}

/** 读 JSON；失败 / 格式不对返回 null。 */
export function readJsonFile(path) {
    const text = readTextFile(path);
    if (text === null)
        return null;

    try {
        return JSON.parse(text);
    } catch (e) {
        return null;
    }
}

/** 写 JSON；返回是否成功。 */
export function writeJsonFile(path, value) {
    return writeTextFile(path, JSON.stringify(value));
}
