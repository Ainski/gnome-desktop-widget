/**
 * 从任意文本里识别日期，用于剪贴板监视器。
 *
 * 灵感：微信手机版对聊天里“明天（12.19周六）”“下周三下午3点”“12月19日”这类
 * 中文时间表达的处理。尽量覆盖常见格式，不追求语言学意义上的穷尽。
 *
 * 至少精确到日；时、分可空。支持：
 *   数字：2026-12-19 / 2026/12/19 / 2026.12.19 / 26-12-19 / 20261219
 *         12.19 / 12-19 / 12/19 / 19.12.2026 / 12/19/2026
 *   中文：2026年12月19日 / 十二月十九日 / 二〇二六年十二月十九日 / 12月19号
 *   相对：今天、明天、后天、大后天、昨天、前天、今晚、明早、明晚、
 *         周三、星期三、礼拜天、下周三、本周五、下个月5号、年底、月底、3天后、两周后
 *   英文：Dec 19, 2026 / 19 Dec 2026 / December 19 / 2026 Dec 19 / next Monday
 *   时间：14:30、14时30分、下午3点、下午3点半、三点一刻、15:30:00、3:30 PM
 *   区间：15:00-16:00 / 下午3点-5点 / 3:30-4:30 PM
 *
 * 纯 JS，不依赖 St / Clutter，可用 node / gjs 测试。
 */

const CN_DIGIT = {
    '零': 0, '〇': 0, '○': 0, '一': 1, '二': 2, '两': 2, '三': 3,
    '四': 4, '五': 5, '六': 6, '七': 7, '八': 8, '九': 9,
};
const NUM_CHARS = '0-9零〇○一二两三四五六七八九十廿卅';
const YEAR_CHARS = '0-9零〇○一二三四五六七八九';
const NUM = `[${NUM_CHARS}]`;
const YEAR4 = `[${YEAR_CHARS}]{4}`;
const YEAR_WORD = '(?:今年|明年|去年|后年|前年)';
const MONTH_WORD = '(?:下下个月|上上个月|下下月|上上月|这个月|本月|下个月|下月|上个月|上月)';
const MONTH_SRC = 'January|February|March|April|May|June|July|August|September|October|November|December|Jan|Feb|Mar|Apr|Jun|Jul|Aug|Sep|Sept|Oct|Nov|Dec';
const DAY_WORDS = [
    ['大后天', {offset: 3}],
    ['大前天', {offset: -3}],
    ['今晚上', {offset: 0, period: '晚上'}],
    ['明晚上', {offset: 1, period: '晚上'}],
    ['昨晚上', {offset: -1, period: '晚上'}],
    ['今天', {offset: 0}],
    ['今日', {offset: 0}],
    ['今晚', {offset: 0, period: '晚上'}],
    ['今夜', {offset: 0, period: '晚上'}],
    ['今早', {offset: 0, period: '早上'}],
    ['今晨', {offset: 0, period: '早上'}],
    ['明天', {offset: 1}],
    ['明日', {offset: 1}],
    ['明早', {offset: 1, period: '早上'}],
    ['明晨', {offset: 1, period: '早上'}],
    ['明晚', {offset: 1, period: '晚上'}],
    ['后天', {offset: 2}],
    ['后日', {offset: 2}],
    ['昨晚', {offset: -1, period: '晚上'}],
    ['昨夜', {offset: -1, period: '晚上'}],
    ['昨天', {offset: -1}],
    ['昨日', {offset: -1}],
    ['前天', {offset: -2}],
    ['大前日', {offset: -3}],
];
const DAY_WORD_MAP = Object.fromEntries(DAY_WORDS);
const DAY_WORD_RE_SRC = DAY_WORDS.map(([k]) => k).sort((a, b) => b.length - a.length).join('|');
const YEAR_WORD_OFFSET = {'今年': 0, '明年': 1, '去年': -1, '后年': 2, '前年': -2};
const MONTH_WORD_OFFSET = {
    '这个月': 0, '本月': 0, '下个月': 1, '下月': 1, '上个月': -1, '上月': -1,
    '下下个月': 2, '下下月': 2, '上上个月': -2, '上上月': -2,
};
const WEEKDAY_INDEX = {'一': 0, '二': 1, '三': 2, '四': 3, '五': 4, '六': 5, '日': 6, '天': 6};
const EN_WEEKDAY_INDEX = {mon: 0, tue: 1, wed: 2, thu: 3, fri: 4, sat: 5, sun: 6};
const MONTH_INDEX = {
    jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6,
    jul: 7, aug: 8, sep: 9, oct: 10, nov: 11, dec: 12,
};
const PERIOD_RE = /^(?:(上午|早上|早晨|凌晨|中午|下午|傍晚|晚上|夜间|夜里)\s*)?/;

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
function startOfDay(d) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate());
}
function addDays(d, n) {
    return new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);
}
function addMonthsClamped(d, n) {
    const first = new Date(d.getFullYear(), d.getMonth() + n, 1);
    const last = new Date(first.getFullYear(), first.getMonth() + 1, 0).getDate();
    return new Date(first.getFullYear(), first.getMonth(), Math.min(d.getDate(), last));
}
function validDate(year, month, day) {
    if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day))
        return false;
    if (year < 1900 || year > 2200 || month < 1 || month > 12 || day < 1 || day > 31)
        return false;
    const d = new Date(year, month - 1, day);
    return d.getFullYear() === year && d.getMonth() === month - 1 && d.getDate() === day;
}
function parseYear(value) {
    const s = String(value ?? '').trim();
    if (/^\d+$/.test(s))
        return Number(s);
    if (s.length !== 4)
        return null;
    let year = 0;
    for (const ch of s) {
        if (/[0-9]/.test(ch))
            year = year * 10 + Number(ch);
        else if (CN_DIGIT[ch] !== undefined)
            year = year * 10 + CN_DIGIT[ch];
        else
            return null;
    }
    return year;
}
function expandYear(text) {
    const n = Number(text);
    if (text.length === 4)
        return n;
    if (text.length === 2)
        return n >= 70 ? 1900 + n : 2000 + n;
    return null;
}
function parseNumber(value) {
    const s = String(value ?? '').trim();
    if (!s)
        return null;
    if (/^\d+$/.test(s))
        return Number(s);
    let total = 0;
    let current = 0;
    let seen = false;
    for (const ch of s) {
        if (/[0-9]/.test(ch)) {
            current = Number(ch);
            seen = true;
        } else if (CN_DIGIT[ch] !== undefined) {
            current = CN_DIGIT[ch];
            seen = true;
        } else if (ch === '十') {
            current = current || 1;
            total += current * 10;
            current = 0;
            seen = true;
        } else if (ch === '廿') {
            current = 20;
            seen = true;
        } else if (ch === '卅') {
            current = 30;
            seen = true;
        } else {
            return null;
        }
    }
    return seen ? total + current : null;
}
function maskUrls(text) {
    return text.replace(/\b(?:https?:\/\/|www\.)[^\s]+/gi, (m) => ' '.repeat(m.length));
}
function dateFromParts(year, month, day, index, end, opts = {}) {
    if (!validDate(year, month, day))
        return null;
    return {
        index, end, year, month, day,
        explicit: !!opts.explicit,
        implicitPeriod: opts.period ?? null,
        priority: opts.priority ?? 0,
    };
}
function collect(re, text, fn) {
    re.lastIndex = 0;
    let m;
    while ((m = re.exec(text)) !== null) {
        fn(m);
        if (m[0].length === 0)
            re.lastIndex++;
    }
}
function isInsideDottedSequence(text, start, end) {
    if (start >= 2 && text[start - 1] === '.' && /[0-9]/.test(text[start - 2]))
        return true;
    if (/^\.\d/.test(text.slice(end, end + 2)))
        return true;
    return false;
}

function collectCandidates(text, now) {
    const candidates = [];
    const today = startOfDay(now);
    const todayIndex = (today.getDay() + 6) % 7;
    const weekStart = addDays(today, -todayIndex);
    const nowYear = today.getFullYear();

    const add = (y, m, d, index, end, opts) => {
        const c = dateFromParts(y, m, d, index, end, opts);
        if (c)
            candidates.push(c);
    };

    // ---- 中文数字 / 中文年月日 ----
    collect(new RegExp(`(?<!\\d)(${YEAR4})\\s*年\\s*(${NUM}{1,3})\\s*月\\s*(${NUM}{1,3})\\s*[日号]?`, 'g'),
        text, (m) => {
            add(parseYear(m[1]), parseNumber(m[2]), parseNumber(m[3]),
                m.index, m.index + m[0].length, {explicit: true, priority: 100});
        });
    collect(new RegExp(`(?<!\\d)(\\d{2})\\s*年\\s*(${NUM}{1,3})\\s*月\\s*(${NUM}{1,3})\\s*[日号]?`, 'g'),
        text, (m) => {
            add(expandYear(m[1]), parseNumber(m[2]), parseNumber(m[3]),
                m.index, m.index + m[0].length, {explicit: true, priority: 99});
        });
    collect(new RegExp(`(?<!\\d)(${NUM}{1,3})\\s*月\\s*(${NUM}{1,3})\\s*[日号]?`, 'g'),
        text, (m) => {
            add(nowYear, parseNumber(m[1]), parseNumber(m[2]),
                m.index, m.index + m[0].length, {explicit: true, priority: 88});
        });
    collect(new RegExp(`(${YEAR_WORD})\\s*(${NUM}{1,3})\\s*月\\s*(${NUM}{1,3})\\s*[日号]?`, 'g'),
        text, (m) => {
            add(nowYear + YEAR_WORD_OFFSET[m[1]], parseNumber(m[2]), parseNumber(m[3]),
                m.index, m.index + m[0].length, {explicit: true, priority: 100});
        });
    collect(new RegExp(`(${YEAR_WORD})\\s*(\\d{1,2})\\s*([./-])\\s*(\\d{1,2})(?!\\d)`, 'g'),
        text, (m) => {
            add(nowYear + YEAR_WORD_OFFSET[m[1]], Number(m[2]), Number(m[4]),
                m.index, m.index + m[0].length, {explicit: true, priority: 100});
        });
    collect(new RegExp(`(?<!\\d)(\\d{4})\\s*年\\s*(\\d{1,2})\\s*[./-]\\s*(\\d{1,2})(?!\\d)`, 'g'),
        text, (m) => {
            add(Number(m[1]), Number(m[2]), Number(m[3]),
                m.index, m.index + m[0].length, {explicit: true, priority: 100});
        });
    collect(/(?<!\d)(\d{4})\s+(\d{1,2})\s+(\d{1,2})(?!\d)/g,
        text, (m) => {
            add(Number(m[1]), Number(m[2]), Number(m[3]),
                m.index, m.index + m[0].length, {explicit: true, priority: 94});
        });
    collect(new RegExp(`(${MONTH_WORD})\\s*(${NUM}{1,3})\\s*[日号]`, 'g'),
        text, (m) => {
            const base = new Date(nowYear, today.getMonth() + MONTH_WORD_OFFSET[m[1]], 1);
            add(base.getFullYear(), base.getMonth() + 1, parseNumber(m[2]),
                m.index, m.index + m[0].length, {explicit: true, priority: 90});
        });

    // ---- 数字日期 ----
    collect(/(?<!\d)(\d{4})\s*([-/.])\s*(\d{1,2})\s*\2\s*(\d{1,2})(?!\d)/g,
        text, (m) => {
            add(Number(m[1]), Number(m[3]), Number(m[4]),
                m.index, m.index + m[0].length, {explicit: true, priority: 100});
        });
    collect(/(?<!\d)(\d{1,2})\s*([-/.])\s*(\d{1,2})\s*\2\s*(\d{2,4})(?!\d)/g,
        text, (m) => {
            const a = Number(m[1]);
            const b = Number(m[3]);
            const year = expandYear(m[4]);
            if (!year)
                return;
            let month = a;
            let day = b;
            if (a > 12 && b <= 12) {
                month = b;
                day = a;
            } else if (b > 12 && a <= 12) {
                month = a;
                day = b;
            }
            // 像 26/12/19 这种两位年，可能是 YY/MM/DD，也可能是 DD/MM/YY；
            // 两种都合法时选离今天更近的那个。
            let picked = null;
            if (validDate(year, month, day))
                picked = {year, month, day};
            if (m[4].length === 2 && m[1].length === 2) {
                const altYear = expandYear(m[1]);
                const altMonth = b;
                const altDay = Number(m[4]);
                if (altYear && validDate(altYear, altMonth, altDay)) {
                    const alt = {year: altYear, month: altMonth, day: altDay};
                    if (!picked) {
                        picked = alt;
                    } else {
                        const pickedDelta = Math.abs(new Date(picked.year, picked.month - 1, picked.day) - today);
                        const altDelta = Math.abs(new Date(alt.year, alt.month - 1, alt.day) - today);
                        if (altDelta < pickedDelta)
                            picked = alt;
                    }
                }
            }
            if (picked) {
                add(picked.year, picked.month, picked.day, m.index, m.index + m[0].length,
                    {explicit: true, priority: 96});
            }
        });
    collect(/(?<!\d)(\d{4})(\d{2})(\d{2})(?!\d)/g,
        text, (m) => {
            add(Number(m[1]), Number(m[2]), Number(m[3]),
                m.index, m.index + m[0].length, {explicit: true, priority: 95});
        });
    collect(/(?<!\d)(\d{1,2})\s*([-/.])\s*(\d{1,2})(?!\d)/g,
        text, (m) => {
            if (m[2] === '.' && isInsideDottedSequence(text, m.index, m.index + m[0].length))
                return;
            const a = Number(m[1]);
            const b = Number(m[3]);
            let month = a;
            let day = b;
            if (a > 12 && b <= 12) {
                month = b;
                day = a;
            } else if (b > 12 && a <= 12) {
                month = a;
                day = b;
            }
            add(nowYear, month, day,
                m.index, m.index + m[0].length, {explicit: true, priority: 86});
        });

    // ---- 英文月份 ----
    collect(new RegExp(`\\b(${MONTH_SRC})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?(?:,?\\s*(\\d{4}))?\\b`, 'gi'),
        text, (m) => {
            const year = m[3] ? Number(m[3]) : nowYear;
            add(year, MONTH_INDEX[m[1].slice(0, 3).toLowerCase()], Number(m[2]),
                m.index, m.index + m[0].length, {explicit: true, priority: m[3] ? 100 : 90});
        });
    collect(new RegExp(`\\b(\\d{1,2})(?:st|nd|rd|th)?\\s+(${MONTH_SRC})\\.?\\s*(?:,?\\s*(\\d{4}))?\\b`, 'gi'),
        text, (m) => {
            const year = m[3] ? Number(m[3]) : nowYear;
            add(year, MONTH_INDEX[m[2].slice(0, 3).toLowerCase()], Number(m[1]),
                m.index, m.index + m[0].length, {explicit: true, priority: m[3] ? 100 : 90});
        });
    collect(new RegExp(`\\b(\\d{4})\\s+(${MONTH_SRC})\\.?\\s+(\\d{1,2})(?:st|nd|rd|th)?\\b`, 'gi'),
        text, (m) => {
            add(Number(m[1]), MONTH_INDEX[m[2].slice(0, 3).toLowerCase()], Number(m[3]),
                m.index, m.index + m[0].length, {explicit: true, priority: 100});
        });

    // ---- 相对日期 ----
    collect(new RegExp(`(${DAY_WORD_RE_SRC})`, 'g'),
        text, (m) => {
            const info = DAY_WORD_MAP[m[1]];
            const d = addDays(today, info.offset);
            add(d.getFullYear(), d.getMonth() + 1, d.getDate(),
                m.index, m.index + m[0].length,
                {explicit: false, period: info.period, priority: 50});
        });
    collect(/(下下|上上|下|上|这|本)?\s*(?:个)?\s*(周|星期|礼拜)\s*([一二三四五六日天])(?![一二三四五六日天])/g,
        text, (m) => {
            const modifier = m[1] || null;
            const target = WEEKDAY_INDEX[m[3]];
            let d;
            if (!modifier) {
                let diff = target - todayIndex;
                if (diff < 0)
                    diff += 7;
                d = addDays(today, diff);
            } else if (modifier === '本' || modifier === '这') {
                d = addDays(weekStart, target);
            } else if (modifier === '下') {
                d = addDays(weekStart, 7 + target);
            } else if (modifier === '下下') {
                d = addDays(weekStart, 14 + target);
            } else if (modifier === '上') {
                d = addDays(weekStart, -7 + target);
            } else {
                d = addDays(weekStart, -14 + target);
            }
            add(d.getFullYear(), d.getMonth() + 1, d.getDate(),
                m.index, m.index + m[0].length, {explicit: false, priority: 55});
        });
    collect(/\b(today|tomorrow|yesterday|tonight)\b/gi,
        text, (m) => {
            const word = m[1].toLowerCase();
            const offsets = {today: 0, tomorrow: 1, yesterday: -1, tonight: 0};
            const d = addDays(today, offsets[word]);
            add(d.getFullYear(), d.getMonth() + 1, d.getDate(),
                m.index, m.index + m[0].length,
                {explicit: false, period: word === 'tonight' ? '晚上' : null, priority: 48});
        });
    collect(/\b(?:(next|this|last)\s+)?(mon(?:day)?|tue(?:s(?:day)?)?|wed(?:nesday)?|thu(?:rs(?:day)?)?|fri(?:day)?|sat(?:urday)?|sun(?:day)?)\b/gi,
        text, (m) => {
            const modifier = m[1] ? m[1].toLowerCase() : null;
            const target = EN_WEEKDAY_INDEX[m[2].slice(0, 3).toLowerCase()];
            if (target === undefined)
                return;
            let d;
            if (modifier === 'next') {
                d = addDays(weekStart, 7 + target);
            } else if (modifier === 'this') {
                d = addDays(weekStart, target);
            } else if (modifier === 'last') {
                d = addDays(weekStart, -7 + target);
            } else {
                let diff = target - todayIndex;
                if (diff < 0)
                    diff += 7;
                d = addDays(today, diff);
            }
            add(d.getFullYear(), d.getMonth() + 1, d.getDate(),
                m.index, m.index + m[0].length, {explicit: false, priority: 52});
        });

    // ---- 相对偏移：3天后 / 两周后 / 一个月后 / 过两天 ----
    collect(new RegExp(`(?<!\\d)(${NUM}{1,3})\\s*(天|日|周|星期|礼拜|个月)\\s*(后|以后|之后|前|以前|之前)`, 'g'),
        text, (m) => {
            const n = parseNumber(m[1]);
            if (n === null)
                return;
            const dir = /前/.test(m[3]) ? -1 : 1;
            let d;
            if (m[2] === '天' || m[2] === '日')
                d = addDays(today, n * dir);
            else if (m[2] === '个月')
                d = addMonthsClamped(today, n * dir);
            else
                d = addDays(today, n * 7 * dir);
            add(d.getFullYear(), d.getMonth() + 1, d.getDate(),
                m.index, m.index + m[0].length, {explicit: false, priority: 44});
        });
    collect(new RegExp(`过\\s*(${NUM}{1,3})\\s*(天|周|星期|个月)`, 'g'),
        text, (m) => {
            const n = parseNumber(m[1]);
            if (n === null)
                return;
            let d;
            if (m[2] === '天')
                d = addDays(today, n);
            else if (m[2] === '个月')
                d = addMonthsClamped(today, n);
            else
                d = addDays(today, n * 7);
            add(d.getFullYear(), d.getMonth() + 1, d.getDate(),
                m.index, m.index + m[0].length, {explicit: false, priority: 44});
        });

    // ---- 月底 / 月初 / 年底 / 年初 ----
    collect(new RegExp(`(?:(?:${MONTH_WORD})\\s*月?|月)(底|末|初)`, 'g'),
        text, (m) => {
            const word = new RegExp(`(${MONTH_WORD})`).exec(m[0].replace(/[底末初]$/, ''));
            const offset = word ? MONTH_WORD_OFFSET[word[1]] : 0;
            const base = new Date(nowYear, today.getMonth() + offset, 1);
            const day = m[1] === '初' ? 1 : new Date(base.getFullYear(), base.getMonth() + 1, 0).getDate();
            add(base.getFullYear(), base.getMonth() + 1, day,
                m.index, m.index + m[0].length, {explicit: false, priority: 40});
        });
    collect(new RegExp(`(?:(${YEAR_WORD})\\s*)?(年底|年末|年初)`, 'g'),
        text, (m) => {
            const year = nowYear + (m[1] ? YEAR_WORD_OFFSET[m[1]] : 0);
            const month = m[2] === '年初' ? 1 : 12;
            const day = m[2] === '年初' ? 1 : 31;
            add(year, month, day,
                m.index, m.index + m[0].length, {explicit: false, priority: 40});
        });

    return candidates;
}

function pruneCandidates(candidates) {
    candidates.sort((a, b) =>
        a.index - b.index || b.end - a.end || b.priority - a.priority);
    const kept = [];
    for (const c of candidates) {
        if (kept.some((k) => k.index <= c.index && k.end >= c.end
            && (k.index < c.index || k.end > c.end)))
            continue;
        kept.push(c);
    }
    return kept;
}

function parseTimeAt(text, start, defaultPeriod) {
    const tail = text.slice(start, start + 80);
    const prefixRe = /^(?:\s*T\s*|\s*[,，、]\s*|\s*at\s*|\s+)?(?:[）)]\s*)?(?:\s+at\s+)?(?:[（(]?\s*(?:周|星期|礼拜)[一二三四五六日天]\s*[）)]?\s*)?/i;
    const prefix = prefixRe.exec(tail);
    let pos = prefix ? prefix[0].length : 0;

    const periodMatch = PERIOD_RE.exec(tail.slice(pos));
    const period = periodMatch && periodMatch[1] ? periodMatch[1] : null;
    pos += periodMatch ? periodMatch[0].length : 0;

    const rest = tail.slice(pos);
    let rawHour = null;
    let minute = 0;
    let coreLen = 0;
    let suffix = null;
    let suffixLen = 0;
    let m;

    if ((m = /^(\d{1,2})\s*[:：]\s*(\d{2})(?:\s*[:：]\s*\d{2})?/.exec(rest))) {
        rawHour = Number(m[1]);
        minute = Number(m[2]);
        coreLen = m[0].length;
    } else if ((m = new RegExp(`^(${NUM}{1,3})\\s*[点时]钟?\\s*(?:(半|一刻|三刻)|(${NUM}{1,3})\\s*分?)?`).exec(rest))) {
        rawHour = parseNumber(m[1]);
        if (m[2] === '半')
            minute = 30;
        else if (m[2] === '一刻')
            minute = 15;
        else if (m[2] === '三刻')
            minute = 45;
        else if (m[3])
            minute = parseNumber(m[3]) ?? 0;
        coreLen = m[0].length;
    } else if ((m = /^(\d{1,2})\s*(am|pm)\b/i.exec(rest))) {
        rawHour = Number(m[1]);
        minute = 0;
        suffix = m[2].toLowerCase();
        coreLen = m[0].length;
    } else {
        return null;
    }

    if (rawHour === null || !Number.isFinite(rawHour))
        return null;

    if (!suffix) {
        const suffixMatch = /^\s*(am|pm)\b/i.exec(tail.slice(pos + coreLen));
        if (suffixMatch) {
            suffix = suffixMatch[1].toLowerCase();
            suffixLen = suffixMatch[0].length;
        }
    }

    // 只吞掉 Z / 正时区偏移（+08:00），避免把时间区间里的 "-15:00" 当成负时区。
    let tzLen = 0;
    const tzMatch = /^\s*(?:Z|\+\d{2}:?\d{2})(?!\d)/i.exec(tail.slice(pos + coreLen + suffixLen));
    if (tzMatch)
        tzLen = tzMatch[0].length;

    let hour = rawHour;
    let dayOffset = 0;
    if (suffix) {
        if (suffix === 'pm' && hour < 12)
            hour += 12;
        else if (suffix === 'am' && hour === 12)
            hour = 0;
    } else {
        const p = period || defaultPeriod;
        if (p === '下午' || p === '傍晚')
            hour = hour < 12 ? hour + 12 : hour;
        else if (p === '晚上') {
            if (hour === 12) {
                hour = 0;
                dayOffset = 1;
            } else if (hour >= 5 && hour < 12) {
                hour += 12;
            } else if (hour < 5) {
                dayOffset = 1;
            }
        } else if (p === '夜间' || p === '夜里') {
            if (hour === 12) {
                hour = 0;
                dayOffset = 1;
            } else if (hour >= 6 && hour < 12) {
                hour += 12;
            } else if (hour < 6) {
                dayOffset = 1;
            }
        } else if (p === '中午') {
            if (hour < 6)
                hour += 12;
        } else if (p === '上午' || p === '早上' || p === '早晨' || p === '凌晨') {
            if (hour === 12)
                hour = 0;
        }
    }

    if (!Number.isInteger(hour) || hour < 0 || hour > 23
        || !Number.isInteger(minute) || minute < 0 || minute > 59)
        return null;

    return {
        hour, minute, dayOffset,
        length: pos + coreLen + suffixLen + tzLen,
        period: period || suffix,
    };
}

function cleanupTitle(text) {
    let out = text
        .replace(/(?:周|星期|礼拜)[一二三四五六日天]/g, ' ')
        .replace(/[（(]\s*[）)]/g, ' ')
        .replace(/[【\[]\s*[】\]]/g, ' ')
        .replace(/\s+/g, ' ')
        .trim();
    out = out.replace(/^[\s\p{P}\p{S}]+|[\s\p{P}\p{S}]+$/gu, '').trim();
    if (out.length > 120)
        out = out.slice(0, 119) + '…';
    return out;
}

/**
 * @param {string} raw
 * @param {Date} [now]
 * @returns {{title:string, notes:string, start:string, end:string|null, date:string,
 *            time:{hour:number,minute:number}|null, hasTime:boolean,
 *            matchText:string, matchIndex:number, matchEnd:number}|null}
 */
export function detectSchedule(raw, now = new Date()) {
    const original = normalizeText(raw);
    if (!original.trim())
        return null;
    const text = maskUrls(original);
    let candidates = collectCandidates(text, now);
    if (!candidates.length)
        return null;
    candidates = pruneCandidates(candidates);

    const explicit = candidates.filter((c) => c.explicit);
    const pool = explicit.length ? explicit : candidates;
    pool.sort((a, b) => a.index - b.index || b.priority - a.priority);
    const chosen = pool[0];

    const sameDate = candidates
        .filter((c) => c.year === chosen.year && c.month === chosen.month && c.day === chosen.day)
        .sort((a, b) => a.index - b.index);
    const fallbackPeriod = sameDate.find((c) => c.implicitPeriod)?.implicitPeriod ?? null;

    let time = null;
    let timeCandidate = null;
    let timeStart = 0;
    let timeEnd = 0;
    for (const c of sameDate) {
        const t = parseTimeAt(text, c.end, c.implicitPeriod ?? fallbackPeriod);
        if (t) {
            time = t;
            timeCandidate = c;
            timeStart = c.end;
            timeEnd = c.end + t.length;
            break;
        }
    }

    // 时间区间：15:00-16:00 / 下午3点-5点 / 3:30-4:30 PM
    let endTime = null;
    let rangeEnd = timeEnd;
    if (time) {
        const sep = /^\s*(?:-|–|—|~|～|至|到|to)\s*/i.exec(text.slice(timeEnd));
        if (sep) {
            const endStart = timeEnd + sep[0].length;
            let defaultForEnd = timeCandidate.implicitPeriod || fallbackPeriod || null;
            if (time.period === 'pm')
                defaultForEnd = '下午';
            else if (time.period === 'am')
                defaultForEnd = '上午';
            else if (time.period)
                defaultForEnd = time.period;
            const et = parseTimeAt(text, endStart, defaultForEnd);
            if (et) {
                endTime = et;
                rangeEnd = endStart + et.length;
            }
        }
    }

    // “3:30-4:30 PM”：开始时间没写 PM，但结束时间带 PM；若把开始也按 PM 更合理，则修正。
    if (endTime && endTime.period === 'pm' && !time.period && time.hour < 12
        && time.hour + 12 < endTime.hour)
        time.hour += 12;

    let selected = new Date(chosen.year, chosen.month - 1, chosen.day);
    if (time)
        selected = addDays(selected, time.dayOffset);
    const dateStr = `${selected.getFullYear()}-${pad2(selected.getMonth() + 1)}-${pad2(selected.getDate())}`;
    const start = time
        ? `${dateStr} ${pad2(time.hour)}:${pad2(time.minute)}`
        : dateStr;

    let end = null;
    if (time && endTime) {
        let endDate = addDays(selected, endTime.dayOffset);
        const startAt = new Date(selected.getFullYear(), selected.getMonth(), selected.getDate(),
            time.hour, time.minute, 0, 0);
        let endAt = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate(),
            endTime.hour, endTime.minute, 0, 0);
        if (endAt <= startAt) {
            endDate = addDays(endDate, 1);
            endAt = new Date(endDate.getFullYear(), endDate.getMonth(), endDate.getDate(),
                endTime.hour, endTime.minute, 0, 0);
        }
        end = `${endDate.getFullYear()}-${pad2(endDate.getMonth() + 1)}-${pad2(endDate.getDate())} ` +
            `${pad2(endTime.hour)}:${pad2(endTime.minute)}`;
    }

    const removed = new Array(text.length).fill(false);
    const mark = (from, to) => {
        for (let i = Math.max(0, from); i < Math.min(text.length, to); i++)
            removed[i] = true;
    };
    for (const c of sameDate)
        mark(c.index, c.end);
    if (time)
        mark(timeStart, rangeEnd || timeEnd);

    const clean = text.split('');
    for (let i = 0; i < clean.length; i++) {
        if (removed[i])
            clean[i] = ' ';
    }
    const prevNl = text.lastIndexOf('\n', chosen.index - 1);
    const lineStart = prevNl < 0 ? 0 : prevNl + 1;
    const nextNl = text.indexOf('\n', chosen.index);
    const lineEnd = nextNl < 0 ? text.length : nextNl;

    let title = cleanupTitle(clean.slice(lineStart, lineEnd).join(''));
    if (!title)
        title = cleanupTitle(clean.join(''));
    if (!title)
        title = '新日程';

    const notes = text.replace(/\s+/g, ' ').trim().slice(0, 20000);
    return {
        title,
        notes,
        start,
        end,
        date: dateStr,
        time: time ? {hour: time.hour, minute: time.minute} : null,
        hasTime: !!time,
        matchText: text.slice(chosen.index, time ? (rangeEnd || timeEnd) : chosen.end),
        matchIndex: chosen.index,
        matchEnd: time ? (rangeEnd || timeEnd) : chosen.end,
    };
}
