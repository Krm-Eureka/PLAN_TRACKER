/**
 * date.ts
 * Standard date utility functions for Project Tracker
 */
import { isTaskOverdue, isTaskNearOverdue } from './status';

/**
 * Safely parses a date string or Date object into a valid Date object.
 * Supports multiple formats including ISO, DD/MM/YYYY, MM/DD/YYYY, YYYY-MM-DD.
 * @param dateStr The date to parse
 * @returns Date object if valid, or null if invalid
 */
export const parseSafeDate = (dateStr: string | Date | undefined | null): Date | null => {
  if (!dateStr) return null;
  if (dateStr instanceof Date) return isNaN(dateStr.getTime()) ? null : dateStr;

  const str = String(dateStr).trim();

  // Try DD/MM/YYYY or DD-MM-YYYY (Thai standard)
  const dmyMatch = str.match(/^(\d{1,2})[\/\-](\d{1,2})[\/\-](\d{4})$/);
  if (dmyMatch) {
    const part1 = parseInt(dmyMatch[1], 10);
    const part2 = parseInt(dmyMatch[2], 10);
    const year = parseInt(dmyMatch[3], 10);

    let day = part1;
    let month = part2 - 1; // 0-indexed

    // If part2 > 12, it's impossible to be DD/MM/YYYY, it must be MM/DD/YYYY
    if (part2 > 12) {
      month = part1 - 1;
      day = part2;
    }

    const d = new Date(year, month, day);
    if (!isNaN(d.getTime())) return d;
  }

  // Fallback to standard JS parsing (handles YYYY-MM-DD from input type="date")
  const parsed = new Date(str);
  if (!isNaN(parsed.getTime())) return parsed;

  return null;
};

// ---------------------------------------------------------------------------
// วันที่ตามเวลาไทย (Asia/Bangkok, UTC+7 ไม่มี DST) — ใช้ได้ทั้ง server (Vercel = UTC) และเบราว์เซอร์
// ผลลัพธ์ไม่ขึ้นกับ timezone ของเครื่องที่รัน
// ---------------------------------------------------------------------------
const BANGKOK_OFFSET_MS = 7 * 60 * 60 * 1000;
const YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

/** วันที่ (YYYY-MM-DD) ตามเวลาไทยของช่วงเวลานั้น */
export const ymdInBangkok = (d: Date): string => new Date(d.getTime() + BANGKOK_OFFSET_MS).toISOString().slice(0, 10);

/** วันนี้ตามเวลาไทย "YYYY-MM-DD" */
export const todayBangkok = (now: Date = new Date()): string => ymdInBangkok(now);

/**
 * แปลงค่าวันที่ที่เก็บใน DB เป็น "YYYY-MM-DD" (ไม่ได้ = "")
 *  - "YYYY-MM-DD" → คืนตามเดิม
 *  - "DD/MM/YYYY" (ข้อมูลเก่าจาก Google Sheets) → อ่านเป็นวัน/เดือน/ปี (ไม่ใช่ MM/DD แบบ new Date())
 *  - ISO ที่มีเวลา / Date → วันที่ตามเวลาไทยของช่วงเวลานั้น
 */
export const toYMD = (value: string | Date | null | undefined): string => {
  if (value === null || value === undefined || value === "") return "";
  if (value instanceof Date) return isNaN(value.getTime()) ? "" : ymdInBangkok(value);
  const s = String(value).trim();
  const ymd = s.match(YMD_RE);
  if (ymd) return validYMD(+ymd[1], +ymd[2], +ymd[3]);
  const dmy = s.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{4})$/);
  if (dmy) {
    let day = +dmy[1];
    let month = +dmy[2];
    if (month > 12 && day <= 12) [day, month] = [month, day]; // MM/DD/YYYY ที่หลงมา
    return validYMD(+dmy[3], month, day);
  }
  const d = new Date(s);
  return isNaN(d.getTime()) ? "" : ymdInBangkok(d);
};

function validYMD(y: number, m: number, d: number): string {
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== m - 1 || dt.getUTCDate() !== d) return "";
  return dt.toISOString().slice(0, 10);
}

/** บวก/ลบจำนวนวันจาก "YYYY-MM-DD" (ค่าที่อ่านไม่ได้ = "") */
export const addDaysYMD = (value: string | Date | null | undefined, days: number): string => {
  const ymd = toYMD(value);
  if (!ymd) return "";
  const [y, m, d] = ymd.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10);
};

/** จำนวนวันระหว่างสองวันที่ (b - a); อ่านไม่ได้ = null */
export const diffDaysYMD = (a: string | Date | null | undefined, b: string | Date | null | undefined): number | null => {
  const x = toYMD(a);
  const y = toYMD(b);
  if (!x || !y) return null;
  return Math.round((Date.parse(`${y}T00:00:00Z`) - Date.parse(`${x}T00:00:00Z`)) / 86_400_000);
};

/**
 * เส้นตายของงาน: 09:00 น. เวลาไทย ของวันถัดจาก due date
 * (09:00 BKK = 02:00 UTC) — null ถ้าอ่านวันที่ไม่ได้
 */
export const overdueDeadline = (dueDate: string | Date | null | undefined): Date | null => {
  const next = addDaysYMD(dueDate, 1);
  return next ? new Date(`${next}T02:00:00.000Z`) : null;
};

/**
 * Formats a Date object or date string into DD/MM/YYYY
 */
export const formatDateDDMMYYYY = (dateVal: string | Date | undefined | null): string => {
  const parsedDate = parseSafeDate(dateVal);
  if (!parsedDate) return '';
  const day = String(parsedDate.getDate()).padStart(2, '0');
  const month = String(parsedDate.getMonth() + 1).padStart(2, '0');
  const year = parsedDate.getFullYear();
  return `${day}/${month}/${year}`;
};

/**
 * วันที่+เวลาแบบเดียวกันทั้งระบบ: "DD/MM/YYYY HH:mm" (ค.ศ., เวลาไทย)
 * ใช้แทน toLocaleString("th-TH") ที่ให้ปี พ.ศ. และรูปแบบไม่ตรงกับส่วนอื่น
 */
export const formatDateTime = (
  dateVal: string | number | Date | undefined | null,
  opts: { seconds?: boolean; timeOnly?: boolean } = {}
): string => {
  if (dateVal === null || dateVal === undefined || dateVal === "") return "";
  const d = dateVal instanceof Date ? dateVal : new Date(dateVal);
  if (Number.isNaN(d.getTime())) return "";
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-GB", {
      timeZone: "Asia/Bangkok",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
      hourCycle: "h23",
    })
      .formatToParts(d)
      .map((x) => [x.type, x.value])
  );
  const time = `${parts.hour}:${parts.minute}${opts.seconds ? `:${parts.second}` : ""}`;
  if (opts.timeOnly) return time;
  return `${parts.day}/${parts.month}/${parts.year} ${time}`;
};

/**
 * Formats a Date object or date string into YYYY-MM-DD (Standard for HTML inputs)
 */
export const formatDateYYYYMMDD = (dateVal: string | Date | undefined | null): string => {
  const parsedDate = parseSafeDate(dateVal);
  if (!parsedDate) return '';
  const day = String(parsedDate.getDate()).padStart(2, '0');
  const month = String(parsedDate.getMonth() + 1).padStart(2, '0');
  const year = parsedDate.getFullYear();
  return `${year}-${month}-${day}`;
};

/**
 * Check if a date is overdue compared to today
 */
export const isDateOverdue = (dateVal: string | Date | undefined | null, now: Date = new Date()): boolean => {
  const deadline = overdueDeadline(dateVal);
  return Boolean(deadline) && now > deadline!;
};

/**
 * Helper to get an effective start date from any object with a start_date
 */
export const getEffectiveStartDate = (item: { start_date?: string | null }): Date | null => {
  return parseSafeDate(item.start_date);
};

/**
 * Helper to get an effective end date from any object with update_date or due_date
 * Prioritizes update_date (actual update), then falls back to due_date (planned deadline)
 */
export const getEffectiveEndDate = (item: { update_date?: string | null; due_date?: string | null }): Date | null => {
  return parseSafeDate(item.update_date || item.due_date);
};

/**
 * Generates a human-readable due date label and danger flag
 */
export const getDueLabel = (dateStr: string, status: string): { label: string; danger: boolean } => {
  const s = (status || '').toLowerCase();
  if (s.includes('cancel') || s.includes('done') || s.includes('complete')) {
    return { label: formatDateDDMMYYYY(dateStr) || '-', danger: false };
  }

  const parsedDate = parseSafeDate(dateStr);
  if (!parsedDate) return { label: '-', danger: false };

  const today = new Date();
  const tomorrow = new Date(today);
  tomorrow.setDate(today.getDate() + 1);
  const diff = Math.ceil((parsedDate.getTime() - today.getTime()) / 86400000);

  // For exact 'Today' and 'Tomorrow' matches, we only care if they are on the same calendar day
  const isSameDay = (d1: Date, d2: Date) => d1.getDate() === d2.getDate() && d1.getMonth() === d2.getMonth() && d1.getFullYear() === d2.getFullYear();

  const isActuallyOverdue = isTaskOverdue(status, dateStr);
  const isNearOverdue = isTaskNearOverdue(status, dateStr, 60); // 60 minutes = 1 hour before deadline

  const isDanger = isActuallyOverdue || isNearOverdue;

  if (isSameDay(parsedDate, today)) {
    return { label: isActuallyOverdue ? 'Overdue' : 'Today', danger: isDanger };
  }
  if (isSameDay(parsedDate, tomorrow)) return { label: 'Tomorrow', danger: isDanger };
  if (isActuallyOverdue) return { label: 'Overdue', danger: true };
  if (diff <= 7) return { label: `${diff}d left`, danger: isDanger };

  return { label: formatDateDDMMYYYY(dateStr), danger: isDanger };
};

/**
 * Normalizes start and end dates for the Gantt chart.
 * Ensures dates are valid, end >= start, and sets proper hours (00:00:00 to 23:59:59).
 */
export const normalizeGanttDates = (item: { start_date?: string | null, due_date?: string | null, update_date?: string | null }): { startDate: Date, endDate: Date } => {
  let startDate = new Date();
  let endDate = new Date();
  endDate.setDate(endDate.getDate() + 7);
  const parsedStart = getEffectiveStartDate(item);
  if (parsedStart) startDate = parsedStart;
  const parsedEnd = getEffectiveEndDate(item);
  if (parsedEnd) endDate = parsedEnd;
  if (startDate >= endDate) {
    endDate = new Date(startDate);
    endDate.setDate(endDate.getDate() + 1);
  }
  // We must set hours to ensure the visual Gantt bar spans the full day blocks.
  // Otherwise, tasks starting and ending on the same day have 0 width and disappear.
  startDate.setHours(0, 0, 0, 0);
  endDate.setHours(23, 59, 59, 999);

  return { startDate, endDate };
};

/**
 * Generates a UDT string for file exports, e.g. _ UDTYYYYMMDD_HHMM
 */
export const getUDTString = (): string => {
  const now = new Date();
  const d = now.getFullYear().toString() +
    String(now.getMonth() + 1).padStart(2, '0') +
    String(now.getDate()).padStart(2, '0');
  const t = String(now.getHours()).padStart(2, '0') +
    String(now.getMinutes()).padStart(2, '0');
  return `_ UDT${d}_${t}`;
};

/**
 * Helper to build start_date month filter prefixes (previous, current, next month).
 * Helps catch multi-day items across month boundaries in calendar grid.
 */
export const getMonthPrefixFilter = (year: number, month: number): string[] => {
  const prevMonth = month === 1 ? 12 : month - 1;
  const prevYear = month === 1 ? year - 1 : year;
  const nextMonth = month === 12 ? 1 : month + 1;
  const nextYear = month === 12 ? year + 1 : year;

  const pmStr = String(prevMonth).padStart(2, '0');
  const cmStr = String(month).padStart(2, '0');
  const nmStr = String(nextMonth).padStart(2, '0');

  return [
    `${prevYear}-${pmStr}`,
    `${year}-${cmStr}`,
    `${nextYear}-${nmStr}`
  ];
};

/**
 * Helper to build Prisma date query for Plans.
 * Handles plans that start in earlier months but extend into current month,
 * plans starting in current month, plans starting in next month (padding days),
 * or plans created in the current month (created_at).
 */
export const getPlanMonthWhereClause = (year: number, month: number) => {
  const startOfMonth = new Date(year, month - 1, 1);
  const endOfMonth = new Date(year, month, 0, 23, 59, 59);

  const lookbackDate = new Date(year, month - 4, 1);
  const lookaheadDate = new Date(year, month + 1, 0, 23, 59, 59);

  const startStr = formatDateYYYYMMDD(lookbackDate);
  const endStr = formatDateYYYYMMDD(lookaheadDate);

  return {
    OR: [
      {
        start_date: {
          gte: startStr,
          lte: endStr
        }
      },
      {
        created_at: {
          gte: startOfMonth,
          lte: endOfMonth
        }
      }
    ]
  };
};

/**
 * Formats plan date and duration into a human-readable date range.
 * e.g., 1 day starting 2026-07-25 -> "Sat, Jul 25, 2026 (1 day)"
 * e.g., 2 days starting 2026-07-25 -> "Sat, Jul 25 - Sun, Jul 26, 2026 (2 days)"
 * e.g., 4 days starting 2026-07-25 -> "Sat, Jul 25 - Tue, Jul 28, 2026 (4 days)"
 */
export const formatPlanDateDisplay = (startDateVal: string | Date | undefined | null, durationStr: string | number | undefined | null): string => {
  const start = parseSafeDate(startDateVal);
  if (!start) return '';

  const duration = typeof durationStr === 'number' ? durationStr : parseInt(String(durationStr || '1'), 10);
  const durCount = isNaN(duration) || duration < 1 ? 1 : duration;

  const MONTHS_SHORT = ['Jul', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const DAYS_SHORT = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

  // Correct month index lookup
  const monthNames = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

  const startDayName = DAYS_SHORT[start.getDay()];
  const startMonthName = monthNames[start.getMonth()];
  const startNum = start.getDate();
  const startYear = start.getFullYear();

  if (durCount <= 1) {
    return `${startDayName}, ${startMonthName} ${startNum}, ${startYear} (1 day)`;
  }

  const end = new Date(start);
  end.setDate(start.getDate() + durCount - 1);

  const endDayName = DAYS_SHORT[end.getDay()];
  const endMonthName = monthNames[end.getMonth()];
  const endNum = end.getDate();
  const endYear = end.getFullYear();

  if (startYear === endYear) {
    if (start.getMonth() === end.getMonth()) {
      return `${startDayName}, ${startMonthName} ${startNum} - ${endDayName}, ${endMonthName} ${endNum}, ${startYear} (${durCount} days)`;
    }
    return `${startDayName}, ${startMonthName} ${startNum} - ${endDayName}, ${endMonthName} ${endNum}, ${startYear} (${durCount} days)`;
  }

  return `${startDayName}, ${startMonthName} ${startNum}, ${startYear} - ${endDayName}, ${endMonthName} ${endNum}, ${endYear} (${durCount} days)`;
};




/**
 * Returns a Date object representing X days ago.
 * @param days Number of days ago
 */
export const getDaysAgo = (days: number): Date => {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
};


/** วัน "YYYY-MM-DD" ตามเวลาไทย → เวลา UTC ของต้นวัน (หรือท้ายวันเมื่อ end = true); รูปแบบผิด → null */
export const bangkokDayBoundary = (day: string, end = false): Date | null => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day)) return null;
  const d = new Date(`${day}T${end ? "23:59:59.999" : "00:00:00.000"}+07:00`);
  return Number.isNaN(d.getTime()) ? null : d;
};

/** เวลาไทยแบบ "YYYY-MM-DD HH:mm:ss" (ใช้ในไฟล์ export) */
export const bangkokDateTime = (d: Date | string): string =>
  new Date(new Date(d).getTime() + BANGKOK_OFFSET_MS).toISOString().replace("T", " ").slice(0, 19);
