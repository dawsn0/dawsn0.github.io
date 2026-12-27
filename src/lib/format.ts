const TZ = 'Asia/Shanghai';

function partsInTz(date: Date) {
  const dtf = new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  });
  const map: Record<string, string> = {};
  for (const p of dtf.formatToParts(date)) {
    map[p.type] = p.value;
  }
  const hour = map.hour === '24' ? '00' : map.hour;
  return {
    year: map.year,
    month: map.month,
    day: map.day,
    hour,
    minute: map.minute,
  };
}

export function formatDate(input: Date | string): string {
  const d = typeof input === 'string' ? new Date(input) : input;
  const { year, month, day } = partsInTz(d);
  return `${year}-${month}-${day}`;
}

export function formatMonthDay(input: Date | string): string {
  const d = typeof input === 'string' ? new Date(input) : input;
  const { month, day } = partsInTz(d);
  return `${month}-${day}`;
}

export function formatYearMonth(input: Date | string): string {
  const d = typeof input === 'string' ? new Date(input) : input;
  const { year, month } = partsInTz(d);
  return `${year}.${month}`;
}

export function formatDateTime(input: Date | string): string {
  const d = typeof input === 'string' ? new Date(input) : input;
  const { year, month, day, hour, minute } = partsInTz(d);
  return `${year}-${month}-${day} ${hour}:${minute}`;
}

export function getYear(input: Date | string): string {
  const d = typeof input === 'string' ? new Date(input) : input;
  return partsInTz(d).year;
}

export function estimateReadingStats(markdown = ''): { words: number; minutes: number } {
  const cleaned = markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[[^\]]*]\([^)]*\)/g, ' ')
    .replace(/\[([^\]]*)]\([^)]*\)/g, '$1')
    .replace(/[#>*_`~-]/g, ' ');

  const cjk = (cleaned.match(/[\u4e00-\u9fff\u3040-\u30ff]/g) || []).length;
  const latinWords = (cleaned.replace(/[\u4e00-\u9fff\u3040-\u30ff]/g, ' ').match(/[A-Za-z0-9_]+/g) || []).length;
  const words = cjk + latinWords;
  const minutes = Math.max(1, Math.round(words / 320));
  return { words, minutes };
}
