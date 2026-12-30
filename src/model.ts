import {fmtIso} from './time';

export type SummaryType = 'current' | 'total';

export interface Timer {
  id: string;
  info: string[];
  lastResetTime: number | null;
  summaryType: SummaryType;
  lastUseTime: number;
  createdAt: number;
}

export interface Registration {
  id: string;
  timerId: string;
  startTime: number;
  endTime: number | null;
  note: string;
}

export interface InfoCacheEntry {
  title: string;
  lastUse: number;
}

export interface State {
  timers: Timer[];
  regs: Registration[];
}

// Registrations below this length count towards timer totals but are not listed.
export const MIN_LENGTH = 59900;

// crypto.randomUUID only exists on HTTPS/localhost, not when testing over plain LAN http.
export function newId(): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
}

export const isShort = (r: Registration) => r.endTime !== null && r.endTime - r.startTime < MIN_LENGTH;

export const runningReg = (regs: Registration[]) => regs.find(r => r.endTime === null);

export function sortTimers({timers, regs}: State): Timer[] {
  const active = runningReg(regs)?.timerId;
  return [...timers].sort((a, b) => Number(b.id === active) - Number(a.id === active) || b.lastUseTime - a.lastUseTime);
}

export function startOfDay(ts: number): number {
  return new Date(ts).setHours(0, 0, 0, 0);
}

function nextMidnight(ts: number): number {
  const d = new Date(ts);
  return new Date(d.getFullYear(), d.getMonth(), d.getDate() + 1).getTime();
}

/** Total milliseconds. The part of a running registration already covered by a finished one is not counted twice. */
export function sumTime(regs: Registration[], now: number, since = -Infinity): number {
  let total = 0;
  for (const r of regs) {
    const start = Math.max(r.startTime, since);
    const end = r.endTime ?? now;
    if (end <= start) continue;
    total += end - start;
    if (r.endTime !== null) continue;
    for (const o of regs) {
      if (o.endTime === null) continue;
      total -= Math.max(0, Math.min(o.endTime, now) - Math.max(o.startTime, start));
    }
  }
  return Math.max(0, total);
}

export function timerTime(timer: Timer, regs: Registration[], type: SummaryType, now: number): number {
  const own = regs.filter(r => r.timerId === timer.id);
  return sumTime(own, now, type === 'current' ? timer.lastResetTime ?? undefined : undefined);
}

function adapt(regs: Registration[], reg: Registration, now: number): Registration[] {
  const start = reg.startTime;
  const end = reg.endTime ?? now;
  return regs.flatMap(o => {
    const oEnd = o.endTime ?? now;
    if (o.id === reg.id || oEnd <= start || o.startTime >= end) return [o];
    if (oEnd < end || (oEnd === end && o.endTime !== null)) {
      if (o.startTime < start) {
        const before = {...o, endTime: start};
        return o.endTime === null ? [{...before, id: newId()}, {...o, startTime: now}] : [before];
      }
      return o.endTime === null ? [{...o, startTime: now}] : [];
    }
    const after = {...o, startTime: end};
    return start - o.startTime >= MIN_LENGTH ? [{...o, id: newId(), endTime: start}, after] : [after];
  });
}

function splitDays(reg: Registration, now: number): Registration[] {
  const end = reg.endTime ?? now;
  const parts: Registration[] = [];
  let start = reg.startTime;
  for (let m = nextMidnight(start); m < end; m = nextMidnight(start)) {
    parts.push({...reg, id: parts.length ? newId() : reg.id, startTime: start, endTime: m});
    start = m;
  }
  const last = {...reg, id: parts.length ? newId() : reg.id, startTime: start};
  return parts.length && last.endTime !== null && isShort(last) ? parts : [...parts, last];
}

export function saveRegistration(state: State, reg: Registration, now: number): State {
  const others = state.regs.filter(r => r.id !== reg.id);
  if (isShort(reg)) return {...state, regs: [...others, reg]};
  return {...state, regs: [...adapt(others, reg, now), ...splitDays(reg, now)]};
}

export function stopTimer(state: State, now: number): State {
  const running = runningReg(state.regs);
  if (!running) return state;
  // Short registrations are absorbed into the next one of the same timer.
  const shorts = state.regs.filter(r => r.timerId === running.timerId && isShort(r));
  const absorbed = shorts.reduce((sum, r) => sum + r.endTime! - r.startTime, 0);
  const stopped = {...running, startTime: running.startTime - absorbed, endTime: now};
  const timers = state.timers.map(t => t.id === running.timerId ? {...t, lastUseTime: now} : t);
  return saveRegistration({timers, regs: state.regs.filter(r => !shorts.includes(r))}, stopped, now);
}

export function startTimer(state: State, timerId: string, now: number): State {
  const {timers, regs} = stopTimer(state, now);
  return {
    timers: timers.map(t => t.id === timerId ? {...t, lastUseTime: now} : t),
    regs: [...regs, {id: newId(), timerId, startTime: now, endTime: null, note: ''}],
  };
}

export function resetTimer(state: State, timerId: string, now: number): State {
  return {
    timers: state.timers.map(t => t.id === timerId ? {...t, lastResetTime: now} : t),
    regs: state.regs.filter(r => r.timerId !== timerId || !isShort(r)),
  };
}

export function deleteTimers(state: State, ids: string[]): State {
  return {timers: state.timers.filter(t => !ids.includes(t.id)), regs: state.regs.filter(r => !ids.includes(r.timerId))};
}

/** How many other registrations would disappear entirely if `reg` were saved. */
export function countReplaced(regs: Registration[], reg: Registration, now: number): number {
  const end = reg.endTime ?? now;
  return regs.filter(o => o.id !== reg.id && o.endTime !== null && !isShort(o)
    && o.endTime > reg.startTime && o.startTime < end
    && reg.startTime - o.startTime < MIN_LENGTH && o.endTime - end < MIN_LENGTH).length;
}

export function isInfoUnique(timers: Timer[], id: string, info: string[]): boolean {
  const key = (lines: string[]) => JSON.stringify([...lines].sort());
  return !timers.some(t => t.id !== id && key(t.info) === key(info));
}

/** Every search term must occur in the timer info or in the registration's note. */
export function searchRegs({timers, regs}: State, query: string): Registration[] {
  const terms = query.toLowerCase().split(/\s+/).filter(Boolean);
  const info = new Map(timers.map(t => [t.id, t.info.join('\n').toLowerCase()]));
  return regs.filter(r => !isShort(r) && terms.every(t => info.get(r.timerId)?.includes(t) || r.note.toLowerCase().includes(t)));
}

export interface TimerGroup { timerId: string; regs: Registration[]; total: number }
export interface DayGroup { day: number; total: number; regs: Registration[]; timers: TimerGroup[] }

export function groupByDay(regs: Registration[], now: number): DayGroup[] {
  const byDay = new Map<number, Registration[]>();
  for (const r of regs) {
    if (isShort(r)) continue;
    const day = startOfDay(r.startTime);
    byDay.set(day, [...(byDay.get(day) ?? []), r]);
  }
  return [...byDay].sort((a, b) => b[0] - a[0]).map(([day, list]) => {
    list.sort((a, b) => b.startTime - a.startTime);
    const timers = [...new Set(list.map(r => r.timerId))].map(timerId => {
      const own = list.filter(r => r.timerId === timerId);
      return {timerId, regs: own, total: sumTime(own, now)};
    }).sort((a, b) => b.total - a.total);
    return {day, regs: list, timers, total: timers.reduce((s, t) => s + t.total, 0)};
  });
}

export function buildCsv(timers: Timer[], regs: Registration[]): string {
  const info = new Map(timers.map(t => [t.id, t.info.join(',')]));
  const esc = (s: string) => /[;"\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  const rows = [...regs].sort((a, b) => b.startTime - a.startTime).map(r => [
    fmtIso(r.startTime),
    r.endTime === null ? '' : fmtIso(r.endTime),
    r.endTime === null ? '' : String(Math.floor((r.endTime - r.startTime) / 60000)),
    info.get(r.timerId) ?? '',
    r.note,
  ].map(esc).join(';'));
  return ['Starts;Ends;Duration;Info;Note', ...rows].join('\n');
}
