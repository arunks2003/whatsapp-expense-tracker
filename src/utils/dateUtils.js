export const IST_TIMEZONE = 'Asia/Kolkata';

export const ALLOWED_PERIODS = [
  'today',
  'yesterday',
  'this_week',
  'last_week',
  'this_month',
  'last_month',
  'last_7_days',
  'last_30_days',
  'custom',
];

/**
 * Formats a JavaScript Date object as YYYY-MM-DD in the Asia/Kolkata timezone.
 */
export function formatKolkataDate(date) {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: IST_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(date);
}

/**
 * Checks whether a string is a valid YYYY-MM-DD date.
 */
export function isValidDateString(dateStr) {
  if (typeof dateStr !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) {
    return false;
  }
  const parsed = new Date(`${dateStr}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(dateStr);
}

/**
 * Checks whether a string is a valid YYYY-MM month.
 */
export function isValidMonthString(monthStr) {
  return typeof monthStr === 'string' && /^\d{4}-(0[1-9]|1[0-2])$/.test(monthStr);
}

/**
 * Adds (or subtracts) calendar days from a YYYY-MM-DD string using UTC to avoid DST shifts.
 */
export function addDaysToDateString(dateStr, deltaDays) {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m - 1, d + deltaDays));
  const year = dt.getUTCFullYear();
  const month = String(dt.getUTCMonth() + 1).padStart(2, '0');
  const day = String(dt.getUTCDate()).padStart(2, '0');
  return `${year}-${month}-${day}`;
}

/**
 * Returns day of week (0 = Sunday .. 6 = Saturday) for a YYYY-MM-DD string.
 */
export function getDayOfWeek(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/**
 * Returns true if the given YYYY-MM-DD date falls on Saturday or Sunday.
 */
export function isWeekendDate(dateStr) {
  const day = getDayOfWeek(dateStr);
  return day === 0 || day === 6;
}

/**
 * Returns inclusive number of calendar days between two YYYY-MM-DD strings.
 */
export function diffDaysInclusive(startDate, endDate) {
  const [sy, sm, sd] = startDate.split('-').map(Number);
  const [ey, em, ed] = endDate.split('-').map(Number);
  const startMs = Date.UTC(sy, sm - 1, sd);
  const endMs = Date.UTC(ey, em - 1, ed);
  return Math.max(Math.round((endMs - startMs) / (24 * 60 * 60 * 1000)) + 1, 1);
}

/**
 * Enumerates every YYYY-MM-DD string from startDate to endDate (inclusive).
 */
export function enumerateDateRange(startDate, endDate) {
  const days = diffDaysInclusive(startDate, endDate);
  const dates = [];
  for (let i = 0; i < days; i += 1) {
    dates.push(addDaysToDateString(startDate, i));
  }
  return dates;
}

/**
 * Returns start/end YYYY-MM-DD bounds for a given YYYY-MM month string.
 */
export function getBoundsForMonth(monthStr) {
  const [yearStr, monthPart] = monthStr.split('-');
  const year = Number(yearStr);
  const monthNum = Number(monthPart);
  const lastDay = new Date(Date.UTC(year, monthNum, 0)).getUTCDate();

  return {
    startDate: `${monthStr}-01`,
    endDate: `${monthStr}-${String(lastDay).padStart(2, '0')}`,
  };
}

/**
 * Returns the previous YYYY-MM month string for a given YYYY-MM string.
 */
export function getPreviousMonthString(monthStr) {
  const [yearStr, monthPart] = monthStr.split('-');
  const year = Number(yearStr);
  const monthNum = Number(monthPart);
  const prevYear = monthNum === 1 ? year - 1 : year;
  const prevMonth = monthNum === 1 ? 12 : monthNum - 1;
  return `${prevYear}-${String(prevMonth).padStart(2, '0')}`;
}

/**
 * Returns today, yesterday, current month, last week, and last month ranges (YYYY-MM-DD in Asia/Kolkata).
 */
export function getKolkataDates(now = new Date()) {
  const today = formatKolkataDate(now);
  const yesterday = addDaysToDateString(today, -1);
  const lastWeekStart = addDaysToDateString(today, -6);

  const [yearStr, monthStr, dayStr] = today.split('-');
  const dayOfMonth = Number(dayStr);

  const month = `${yearStr}-${monthStr}`;
  const { startDate: currentMonthStart, endDate: currentMonthEnd } = getBoundsForMonth(month);
  const prevMonthStr = getPreviousMonthString(month);
  const { startDate: lastMonthStart, endDate: lastMonthEnd } = getBoundsForMonth(prevMonthStr);

  // Calendar week bounds (Monday-Sunday)
  const dayOfWeek = getDayOfWeek(today); // 0 = Sun, 1 = Mon .. 6 = Sat
  const daysSinceMonday = dayOfWeek === 0 ? 6 : dayOfWeek - 1;
  const thisWeekStart = addDaysToDateString(today, -daysSinceMonday);
  const prevWeekStart = addDaysToDateString(thisWeekStart, -7);
  const prevWeekEnd = addDaysToDateString(thisWeekStart, -1);

  const daysInMonth = Number(currentMonthEnd.split('-')[2]);
  const daysElapsed = Math.max(dayOfMonth, 1);
  const daysRemaining = Math.max(daysInMonth - dayOfMonth + 1, 1);

  return {
    today,
    yesterday,
    lastWeekStart,
    thisWeekStart,
    prevWeekStart,
    prevWeekEnd,
    last30DaysStart: addDaysToDateString(today, -29),
    month,
    currentMonthStart,
    currentMonthEnd,
    lastMonthStart,
    lastMonthEnd,
    daysInMonth,
    daysElapsed,
    daysRemaining,
  };
}

/**
 * Resolves a named period or custom start/end dates into a concrete IST range.
 */
export function resolvePeriodRange({ period = null, startDate = null, endDate = null } = {}, now = new Date()) {
  const dates = getKolkataDates(now);

  // Explicit custom range takes precedence when both valid dates are provided
  if (isValidDateString(startDate) && isValidDateString(endDate)) {
    const orderedStart = startDate <= endDate ? startDate : endDate;
    const orderedEnd = startDate <= endDate ? endDate : startDate;
    const isCurrentMonthPrefix =
      orderedStart === dates.currentMonthStart && orderedEnd === dates.today;

    return {
      period: isCurrentMonthPrefix ? 'this_month' : 'custom',
      label: orderedStart === orderedEnd ? orderedStart : `${orderedStart} to ${orderedEnd}`,
      startDate: orderedStart,
      endDate: orderedEnd,
      daysInRange: diffDaysInclusive(orderedStart, orderedEnd),
    };
  }

  switch (period) {
    case 'today':
      return {
        period: 'today',
        label: 'Today',
        startDate: dates.today,
        endDate: dates.today,
        daysInRange: 1,
      };
    case 'yesterday':
      return {
        period: 'yesterday',
        label: 'Yesterday',
        startDate: dates.yesterday,
        endDate: dates.yesterday,
        daysInRange: 1,
      };
    case 'this_week':
      return {
        period: 'this_week',
        label: 'This Week',
        startDate: dates.thisWeekStart,
        endDate: dates.today,
        daysInRange: diffDaysInclusive(dates.thisWeekStart, dates.today),
      };
    case 'last_week':
      return {
        period: 'last_week',
        label: 'Last Week',
        startDate: dates.prevWeekStart,
        endDate: dates.prevWeekEnd,
        daysInRange: diffDaysInclusive(dates.prevWeekStart, dates.prevWeekEnd),
      };
    case 'last_7_days':
      return {
        period: 'last_7_days',
        label: 'Last 7 Days',
        startDate: dates.lastWeekStart,
        endDate: dates.today,
        daysInRange: 7,
      };
    case 'last_30_days':
      return {
        period: 'last_30_days',
        label: 'Last 30 Days',
        startDate: dates.last30DaysStart,
        endDate: dates.today,
        daysInRange: 30,
      };
    case 'last_month':
      return {
        period: 'last_month',
        label: 'Last Month',
        startDate: dates.lastMonthStart,
        endDate: dates.lastMonthEnd,
        daysInRange: diffDaysInclusive(dates.lastMonthStart, dates.lastMonthEnd),
      };
    case 'this_month':
    default:
      return {
        period: 'this_month',
        label: 'This Month (so far)',
        startDate: dates.currentMonthStart,
        endDate: dates.today,
        daysInRange: diffDaysInclusive(dates.currentMonthStart, dates.today),
      };
  }
}

/**
 * Returns a fair equivalent previous period for comparison.
 * For partial current month (e.g. Dec 1-22), compares against Nov 1-22 (clamped to prev month end).
 */
export function getEquivalentPreviousPeriod(range, now = new Date()) {
  const dates = getKolkataDates(now);

  if (range.period === 'this_month') {
    const prevMonth = getPreviousMonthString(range.startDate.slice(0, 7));
    const { startDate: prevStart, endDate: prevFullEnd } = getBoundsForMonth(prevMonth);
    const prevLastDay = Number(prevFullEnd.split('-')[2]);
    const elapsedDays = range.daysInRange;
    const clampedDay = Math.min(elapsedDays, prevLastDay);
    const prevEnd = `${prevMonth}-${String(clampedDay).padStart(2, '0')}`;
    const isPartialMonth = elapsedDays < dates.daysInMonth;

    return {
      startDate: prevStart,
      endDate: prevEnd,
      daysInRange: clampedDay,
      elapsedDays,
      isPartialMonth,
      label: isPartialMonth
        ? `Previous month equivalent (${prevStart} to ${prevEnd})`
        : `Previous month (${prevStart} to ${prevEnd})`,
    };
  }

  if (range.period === 'last_month') {
    const twoMonthsAgo = getPreviousMonthString(range.startDate.slice(0, 7));
    const { startDate: prevStart, endDate: prevEnd } = getBoundsForMonth(twoMonthsAgo);
    return {
      startDate: prevStart,
      endDate: prevEnd,
      daysInRange: diffDaysInclusive(prevStart, prevEnd),
      elapsedDays: range.daysInRange,
      isPartialMonth: false,
      label: `Previous month (${prevStart} to ${prevEnd})`,
    };
  }

  const prevEnd = addDaysToDateString(range.startDate, -1);
  const prevStart = addDaysToDateString(prevEnd, -(range.daysInRange - 1));

  return {
    startDate: prevStart,
    endDate: prevEnd,
    daysInRange: range.daysInRange,
    elapsedDays: range.daysInRange,
    isPartialMonth: false,
    label: `Previous period (${prevStart} to ${prevEnd})`,
  };
}
