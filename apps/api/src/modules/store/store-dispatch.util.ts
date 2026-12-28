const HERMOSILLO_TZ = 'America/Hermosillo';

/** Weekday in America/Hermosillo: 0=Sun … 6=Sat */
export function hermosilloParts(date: Date) {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: HERMOSILLO_TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    hour12: false,
    weekday: 'short',
  });
  const parts = Object.fromEntries(
    fmt.formatToParts(date).map((p) => [p.type, p.value]),
  );
  const weekdayMap: Record<string, number> = {
    Sun: 0,
    Mon: 1,
    Tue: 2,
    Wed: 3,
    Thu: 4,
    Fri: 5,
    Sat: 6,
  };
  return {
    year: Number(parts.year),
    month: Number(parts.month),
    day: Number(parts.day),
    hour: Number(parts.hour),
    weekday: weekdayMap[parts.weekday] ?? 0,
  };
}

function addCalendarDays(
  y: number,
  m: number,
  d: number,
  days: number,
): { year: number; month: number; day: number } {
  const dt = new Date(Date.UTC(y, m - 1, d + days));
  return {
    year: dt.getUTCFullYear(),
    month: dt.getUTCMonth() + 1,
    day: dt.getUTCDate(),
  };
}

function ymdKey(y: number, m: number, d: number) {
  return `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;
}

function nextBusinessDay(
  y: number,
  m: number,
  d: number,
  holidays: Set<string>,
): { year: number; month: number; day: number } {
  let cur = { year: y, month: m, day: d };
  for (let i = 0; i < 30; i++) {
    const dt = new Date(Date.UTC(cur.year, cur.month - 1, cur.day, 12));
    const weekday = dt.getUTCDay(); // 0 Sun … 6 Sat (UTC date == calendar date)
    const key = ymdKey(cur.year, cur.month, cur.day);
    if (weekday >= 1 && weekday <= 5 && !holidays.has(key)) return cur;
    cur = addCalendarDays(cur.year, cur.month, cur.day, 1);
  }
  return cur;
}

/**
 * Cutoff dispatch date (America/Hermosillo, cutoff default 13:00 Mon–Fri).
 * Optional holidays (YYYY-MM-DD) skip to the next business day.
 */
export function computeDispatchDate(
  paidAt: Date,
  cutoffHour = 13,
  holidays: string[] = [],
): Date {
  const holidaySet = new Set(
    holidays.map((h) => String(h).trim()).filter(Boolean),
  );
  const p = hermosilloParts(paidAt);
  let target: { year: number; month: number; day: number };

  if (p.weekday >= 1 && p.weekday <= 4) {
    target =
      p.hour < cutoffHour
        ? { year: p.year, month: p.month, day: p.day }
        : addCalendarDays(p.year, p.month, p.day, 1);
  } else if (p.weekday === 5) {
    target =
      p.hour < cutoffHour
        ? { year: p.year, month: p.month, day: p.day }
        : addCalendarDays(p.year, p.month, p.day, 3);
  } else if (p.weekday === 6) {
    target = addCalendarDays(p.year, p.month, p.day, 2);
  } else {
    target = addCalendarDays(p.year, p.month, p.day, 1);
  }

  target = nextBusinessDay(target.year, target.month, target.day, holidaySet);

  return new Date(Date.UTC(target.year, target.month - 1, target.day));
}

export { HERMOSILLO_TZ };
