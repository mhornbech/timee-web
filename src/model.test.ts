import {describe, expect, it} from 'vitest';
import {buildCsv, countReplaced, groupByDay, resetTimer, saveRegistration, searchRegs, sortTimers, startTimer, stopTimer, sumTime, timerTime, type Registration, type State, type Timer} from './model';

const MIN = 60000;
const at = (h: number, m = 0, day = 10) => new Date(2026, 2, day, h, m).getTime();
const timer = (id: string, lastUseTime = 0): Timer => ({id, info: [id, 'sub'], lastResetTime: null, summaryType: 'current', lastUseTime, createdAt: 0});
const reg = (id: string, timerId: string, startTime: number, endTime: number | null, note = ''): Registration => ({id, timerId, startTime, endTime, note});
const state = (...regs: Registration[]): State => ({timers: [timer('a', 1), timer('b', 2)], regs});
const spans = (s: State) => s.regs.map(r => [r.timerId, r.startTime, r.endTime]).sort((x, y) => (x[1] as number) - (y[1] as number));

describe('start and stop', () => {
  it('switching stops the previous timer', () => {
    const s = startTimer(startTimer(state(), 'a', at(9)), 'b', at(10));
    expect(spans(s)).toEqual([['a', at(9), at(10)], ['b', at(10), null]]);
    expect(sortTimers(s)[0].id).toBe('b');
  });
  it('keeps the running timer first when another was used later', () => {
    const s = startTimer(state(), 'a', at(9));
    s.timers.push(timer('new', at(10)));
    expect(sortTimers(s).map(t => t.id)).toEqual(['a', 'new', 'b']);
  });
  it('counts registrations under a minute and absorbs them into the next one', () => {
    let s = stopTimer(startTimer(state(), 'a', at(9)), at(9) + 30000);
    expect(timerTime(s.timers[0], s.regs, 'total', at(10))).toBe(30000);
    expect(groupByDay(s.regs, at(10))).toEqual([]);
    s = stopTimer(startTimer(s, 'a', at(9, 5)), at(9, 10));
    expect(spans(s)).toEqual([['a', at(9, 5) - 30000, at(9, 10)]]);
  });
  it('splits at midnight', () => {
    const s = stopTimer(startTimer(state(), 'a', at(23)), at(2, 0, 11));
    expect(spans(s)).toEqual([['a', at(23), at(0, 0, 11)], ['a', at(0, 0, 11), at(2, 0, 11)]]);
  });
});

describe('overlaps', () => {
  it('splits a surrounding registration', () => {
    const s = saveRegistration(state(reg('1', 'a', at(9), at(12), 'n')), reg('2', 'b', at(10), at(11)), at(13));
    expect(spans(s)).toEqual([['a', at(9), at(10)], ['b', at(10), at(11)], ['a', at(11), at(12)]]);
    expect(s.regs.filter(r => r.timerId === 'a').every(r => r.note === 'n')).toBe(true);
  });
  it('trims partial overlaps and removes covered registrations', () => {
    const before = state(reg('1', 'a', at(9), at(10, 30)), reg('2', 'a', at(10, 40), at(10, 50)), reg('3', 'a', at(10, 55), at(12)));
    const added = reg('4', 'b', at(10), at(11));
    expect(countReplaced(before.regs, added, at(13))).toBe(1);
    expect(spans(saveRegistration(before, added, at(13)))).toEqual([['a', at(9), at(10)], ['b', at(10), at(11)], ['a', at(11), at(12)]]);
  });
  it('cuts a hole in the running registration', () => {
    const s = saveRegistration(state(reg('1', 'a', at(9), null)), reg('2', 'b', at(10), at(11)), at(12));
    expect(spans(s)).toEqual([['a', at(9), at(10)], ['b', at(10), at(11)], ['a', at(11), null]]);
  });
  it('trims others when the running registration is moved back', () => {
    const s = saveRegistration(state(reg('1', 'b', at(9), at(10)), reg('2', 'a', at(10), null)), reg('2', 'a', at(9, 30), null), at(12));
    expect(spans(s)).toEqual([['b', at(9), at(9, 30)], ['a', at(9, 30), null]]);
  });
});

it('reset only affects current time', () => {
  const s = resetTimer(state(reg('1', 'a', at(9), at(10)), reg('2', 'a', at(10), null)), 'a', at(11));
  expect(timerTime(s.timers[0], s.regs, 'current', at(11, 30))).toBe(30 * MIN);
  expect(timerTime(s.timers[0], s.regs, 'total', at(11, 30))).toBe(150 * MIN);
});

it('does not count overlap with the running registration twice', () => {
  expect(sumTime([reg('1', 'a', at(9), null), reg('2', 'a', at(10), at(11))], at(12))).toBe(180 * MIN);
});

it('search matches every term across info and note', () => {
  const s = state(reg('1', 'a', at(9), at(10), 'Fix login'), reg('2', 'b', at(10), at(11), 'login'));
  expect(searchRegs(s, 'SUB login').length).toBe(2);
  expect(searchRegs(s, 'fix sub').map(r => r.id)).toEqual(['1']);
  expect(searchRegs(s, 'zzz')).toEqual([]);
});

it('escapes csv', () => {
  const csv = buildCsv(state().timers, [reg('1', 'a', at(9), at(10, 30), 'x; "y"')]);
  expect(csv.split('\n')[1]).toBe('2026-03-10 09:00;2026-03-10 10:30;90;a,sub;"x; ""y"""');
});
