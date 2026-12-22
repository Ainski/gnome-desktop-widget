const LUNAR_FORMAT = new Intl.DateTimeFormat('zh-CN-u-ca-chinese', {
    month: 'long',
    day: 'numeric',
});

const DIGITS = ['', '一', '二', '三', '四', '五', '六', '七', '八', '九', '十'];
const MONTH_NUMBERS = {
    '正月': 1,
    '二月': 2,
    '三月': 3,
    '四月': 4,
    '五月': 5,
    '六月': 6,
    '七月': 7,
    '八月': 8,
    '九月': 9,
    '十月': 10,
    '十一月': 11,
    '冬月': 11,
    '十二月': 12,
    '腊月': 12,
};

const SOLAR_FESTIVALS = {
    '1-1': '元旦',
    '3-8': '妇女节',
    '5-1': '劳动节',
    '5-4': '青年节',
    '6-1': '儿童节',
    '7-1': '建党节',
    '8-1': '建军节',
    '9-10': '教师节',
    '10-1': '国庆节',
};

const LUNAR_FESTIVALS = {
    '1-1': '春节',
    '1-15': '元宵',
    '5-5': '端午',
    '7-7': '七夕',
    '8-15': '中秋',
    '9-9': '重阳',
    '12-8': '腊八',
    '12-23': '小年',
};

/** 清明、冬至的常用日期公式，覆盖 1900–2099。 */
function qingmingDay(year) {
    if (year < 1900 || year > 2099)
        return 0;
    const y = year % 100;
    const c = year >= 2000 ? 4.81 : 5.59;
    return Math.floor(y * 0.2422 + c) - Math.floor(y / 4);
}

function dongzhiDay(year) {
    if (year < 1900 || year > 2099)
        return 0;
    if (year === 2021)
        return 21; // 21 日 23:59 交节，按 21 日标
    const y = year % 100;
    const c = year >= 2000 ? 21.94 : 22.60;
    return Math.floor(y * 0.2422 + c) - Math.floor(y / 4);
}

/** 1 → 初一，14 → 十四，21 → 廿一，30 → 三十。 */
function lunarDayName(day) {
    if (day === 10)
        return '初十';
    if (day === 20)
        return '二十';
    if (day === 30)
        return '三十';
    if (day < 10)
        return `初${DIGITS[day]}`;
    if (day < 20)
        return `十${DIGITS[day - 10]}`;
    return `廿${DIGITS[day - 20]}`;
}

function readParts(date) {
    let month = '';
    let day = 0;

    for (const part of LUNAR_FORMAT.formatToParts(date)) {
        if (part.type === 'month')
            month = part.value;
        else if (part.type === 'day')
            day = Number(part.value);
    }

    return { month, day };
}

export function lunarParts(date) {
    const { month, day } = readParts(date);
    const leap = month.startsWith('闰');
    const base = leap ? month.slice(1) : month;
    return {
        month,
        day,
        leap,
        monthNumber: MONTH_NUMBERS[base] ?? 0,
        dayLabel: day >= 1 && day <= 30 ? lunarDayName(day) : '',
    };
}

/** 日历格子里的短标签：农历初一显示月份，其他显示“初五/廿一”。 */
export function lunarCellLabel(date) {
    const parts = lunarParts(date);
    if (parts.day === 1)
        return parts.month;
    return parts.dayLabel;
}

/** 选中日期标题里的完整农历：如“十一月十四”。 */
export function lunarFullLabel(date) {
    const parts = lunarParts(date);
    if (!parts.month)
        return parts.dayLabel;
    if (!parts.dayLabel)
        return parts.month;
    return `${parts.month}${parts.dayLabel}`;
}

function festivalNames(date) {
    const names = [];
    const solar = SOLAR_FESTIVALS[`${date.getMonth() + 1}-${date.getDate()}`];
    if (solar)
        names.push(solar);

    const year = date.getFullYear();
    if (date.getMonth() === 3 && date.getDate() === qingmingDay(year))
        names.push('清明');
    if (date.getMonth() === 11 && date.getDate() === dongzhiDay(year))
        names.push('冬至');

    const parts = lunarParts(date);
    if (!parts.leap) {
        const lunar = LUNAR_FESTIVALS[`${parts.monthNumber}-${parts.day}`];
        if (lunar)
            names.push(lunar);

        const next = new Date(year, date.getMonth(), date.getDate() + 1);
        const nextParts = lunarParts(next);
        if (parts.monthNumber === 12 && !nextParts.leap
            && nextParts.monthNumber === 1 && nextParts.day === 1)
            names.push('除夕');
    }

    return names;
}

/** 节日标签；同一天多个节日时用“·”连接。 */
export function festivalLabel(date) {
    const names = festivalNames(date);
    return names.length ? names.join('·') : '';
}

/** 日历格子的文本：有关键节日时替换农历日期，否则仍用农历。 */
export function calendarCellLabel(date) {
    return festivalLabel(date) || lunarCellLabel(date);
}
