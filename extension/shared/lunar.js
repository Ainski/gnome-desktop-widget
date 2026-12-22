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
