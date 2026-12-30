/** Formats milliseconds as H:MM, or only hours from 1000 hours and up. */
export function fmtDuration(ms: number): string {
  const minutes = Math.floor(ms / 60000);
  const hours = Math.floor(minutes / 60);
  return hours < 1000 ? `${hours}:${String(minutes % 60).padStart(2, '0')}` : String(hours);
}

export const fmtTime = (ts: number) => new Date(ts).toLocaleTimeString('en-GB', {hour: '2-digit', minute: '2-digit'});

export const fmtDate = (ts: number) => new Date(ts).toLocaleDateString('en-GB', {day: 'numeric', month: 'long', year: 'numeric'});

/** Local time as YYYY-MM-DD HH:MM, which spreadsheets parse regardless of locale. */
export const fmtIso = (ts: number) => `${new Date(ts).toLocaleDateString('sv-SE')} ${fmtTime(ts)}`;
