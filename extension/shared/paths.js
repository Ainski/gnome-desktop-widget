/**
 * 项目目录定位。
 *
 * install.sh 会写 ~/.config/desktop-widget/paths.json：
 *   {"project_root": "/path/to/desktop-widget"}
 * 两个扩展用它定位 weather.sh / shortcuts.json 等项目文件，不把个人路径写死。
 */

import GLib from 'gi://GLib';

import {readJsonFile} from './storage.js';

export const PATHS_PATH = GLib.build_filenamev([
    GLib.get_user_config_dir(), 'desktop-widget', 'paths.json',
]);

/** 项目根目录；没安装过时退回默认克隆目录 ~/desktop-widget。 */
export function projectRoot() {
    const data = readJsonFile(PATHS_PATH);
    if (data && typeof data.project_root === 'string' && data.project_root)
        return data.project_root;
    return GLib.build_filenamev([
        GLib.get_home_dir(), 'desktop-widget',
    ]);
}

/** 拼出项目内的文件路径：projectPath('weather.sh')。 */
export function projectPath(...parts) {
    return GLib.build_filenamev([projectRoot(), ...parts]);
}
