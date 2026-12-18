/**
 * 从任意文本里找“像日期”的部分，用于剪贴板监视器。
 *
 * 至少精确到日；时、分可选。支持：
 *   2026-12-18 / 2026/12/18 / 2026.12.18 / 2026年12月18日
 *   12月18日 / 12-18 / 12/18（缺年份时用当前年）
 *   日期后可跟 T、空格、逗号，再接 14:30 / 14时30分 / 下午2点30分 / 下午2:30
 * 返回 null 表示没找到可用日期。
 *
 * 纯 JS，不依赖 St / Clutter，可用 node 测试。
 */

function pad2(n) {
    return String(n).padStart(2, '0');
}

function normalizeText(raw) {
    return String(raw ?? '')
        .replace(/[\uFF10-\uFF19]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xFEE0))
        .replace(/\uFF1A/g, ':')
        .replace(/\uFF0D/g, '-')
        .replace(/\u00A0/g, ' ')
        .replace(/\r\n?/g, '\n');
}

function validDate(year, month, day) {
    if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day))
        return false;
    if (year < 1900 || year > 2200 || month < 1 || month > 12 || day < 1 || day > 31)
        return false;
    const d = new Date(year, month - 1, day);
    return d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day;
}

function collectCandidates(text, nowYear) {
    const candidates = [];
    let m;

    const ymdCN = /(?<!\d)(\d{4})\s*年\s*(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]?/g;
    while ((m = ymdCN.exec(text)) !== null) {
        candidates.push({
            index: m.index, end: m.index + m[0].length,
            year: Number(m[1]), month: Number(m[2]), day: Number(m[3]), priority: 2,
        });
    }

    const ymdNum = /(?<!\d)(\d{4})\s*([-/.])\s*(\d{1,2})\s*\2\s*(\d{1,2})(?!\d)/g;
    while ((m = ymdNum.exec(text)) !== null) {
        candidates.push({
            index: m.index, end: m.index + m[0].length,
            year: Number(m[1]), month: Number(m[3]), day: Number(m[4]), priority: 2,
        });
    }

    const mdCN = /(?<!\d)(\d{1,2})\s*月\s*(\d{1,2})\s*[日号]?/g;
    while ((m = mdCN.exec(text)) !== null) {
        candidates.push({
            index: m.index, end: m.index + m[0].length,
            year: nowYear, month: Number(m[1]), day: Number(m[2]), priority: 1,
        });
    }

    const mdNum = /(?<!\d)(\d{1,2})\s*([-/])\s*(\d{1,2})(?!\d)/g;
    while ((m = mdNum.exec(text)) !== null) {
        candidates.push({
            index: m.index, end: m.index + m[0].length,
            year: nowYear, month: Number(m[1]), day: Number(m[3]), priority: 1,
        });
    }

    return candidates.filter((c) => validDate(c.year, c.month, c.day))
        .sort((a, b) => a.index - b.index || b.priority - a.priority);
}

function applyPeriod(hour, period) {
    if (!period)
        return hour;
    if (period === '下午' || period === '晚上' || period === '中午')
        return hour < 12 ? hour + 12 : hour;
    if (period === '上午' || period === '早上' || period === '凌晨')
        return hour === 12 ? 0 : hour;
    return hour;
}

function extractTime(text, fromIndex) {
    const tail = text.slice(fromIndex, fromIndex + 40);
    const timeRe = /^(?:\s*T\s*|\s*[,，、]\s*|\s+)?(?:\s*[（(][^）)]{1,6}[）)]\s*)?(?:(上午|下午|中午|晚上|凌晨|早上)\s*)?(?:(\d{1,2})\s*[:：]\s*(\d{2})(?:\s*[:：]\s*\d{2})?|(\d{1,2})\s*[点时](?:\s*(\d{1,2})\s*分?)?)(?:\s*(?:Z|[+-]\d{2}:?\d{2}))?/;
    const m = timeRe.exec(tail);
    if (!m)
        return null;

    const period = m[1] || '';
    const hourRaw = Number(m[2] ?? m[4]);
    const minuteRaw = Number(m[3] ?? m[5] ?? 0);
    const hour = applyPeriod(hourRaw, period);
    if (!Number.isInteger(hour) || hour < 0 || hour > 23 || minuteRaw < 0 || minuteRaw > 59)
        return null;
    return {hour, minute: minuteRaw, length: m[0].length};
}

/**
 * @param {string} raw
 * @param {Date} [now]
 * @returns {{title:string, notes:string, start:string, date:string,
 *            time:{hour:number,minute:number}|null, hasTime:boolean,
 *            matchText:string, matchIndex:number, matchEnd:number}|null}
 */
export function detectSchedule(raw, now = new Date()) {
    const text = normalizeText(raw);
    if (!text.trim())
        return null;

    const candidates = collectCandidates(text, now.getFullYear());
    if (!candidates.length)
        return null;

    const date = candidates[0];
    const timeInfo = extractTime(text, date.end);
    const time = timeInfo ? {hour: timeInfo.hour, minute: timeInfo.minute} : null;
    const end = date.end + (timeInfo ? timeInfo.length : 0);
    const dateStr = `${date.year}-${pad2(date.month)}-${pad2(date.day)}`;
    const start = time ? `${dateStr} ${pad2(time.hour)}:${pad2(time.minute)}` : dateStr;

    let rest = (text.slice(0, date.index) + ' ' + text.slice(end))
        .replace(/\s+/g, ' ')
        .trim();
    rest = rest.replace(/^[\s,，。；;:：\-—/|、]+|[\s,，。；;:：\-—/|、]+$/g, '')
        .trim();
    if (rest.length > 120)
        rest = rest.slice(0, 119) + '…';
    const title = rest || '新日程';
    const notes = text.replace(/\s+/g, ' ').trim().slice(0, 20000);

    return {
        title,
        notes,
        start,
        date: dateStr,
        time,
        hasTime: !!time,
        matchText: text.slice(date.index, end),
        matchIndex: date.index,
        matchEnd: end,
    };
}
