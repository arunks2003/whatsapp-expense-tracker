export const IST_TIMEZONE = 'Asia/Kolkata';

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
 * Returns today, yesterday, current month, last week, and last month ranges (YYYY-MM-DD in Asia/Kolkata).
 */
export function getKolkataDates(now = new Date()) {
  const today = formatKolkataDate(now);
  const yesterday = formatKolkataDate(new Date(now.getTime() - 24 * 60 * 60 * 1000));
  const lastWeekStart = formatKolkataDate(new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000));

  const [yearStr, monthStr, dayStr] = today.split('-');
  const year = Number(yearStr);
  const monthNum = Number(monthStr);
  const dayOfMonth = Number(dayStr);

  const month = `${yearStr}-${monthStr}`;
  const { startDate: currentMonthStart, endDate: currentMonthEnd } = getBoundsForMonth(month);

  const prevYear = monthNum === 1 ? year - 1 : year;
  const prevMonth = monthNum === 1 ? 12 : monthNum - 1;
  const prevMonthStr = `${prevYear}-${String(prevMonth).padStart(2, '0')}`;
  const { startDate: lastMonthStart, endDate: lastMonthEnd } = getBoundsForMonth(prevMonthStr);

  const daysInMonth = Number(currentMonthEnd.split('-')[2]);
  const daysElapsed = Math.max(dayOfMonth, 1);
  const daysRemaining = Math.max(daysInMonth - dayOfMonth + 1, 1);

  return {
    today,
    yesterday,
    lastWeekStart,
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
