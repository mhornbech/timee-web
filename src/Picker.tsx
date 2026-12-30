import {useEffect, useRef} from 'react';
import {startOfDay} from './model';

function Column({items, index, onChange, label, className}: {items: string[]; index: number; onChange: (i: number) => void; label: string; className?: string}) {
  const el = useRef<HTMLDivElement>(null);
  const timer = useRef(0);
  const current = useRef(index);
  current.current = index;
  const itemHeight = () => (el.current!.firstElementChild as HTMLElement).getBoundingClientRect().height;
  useEffect(() => {
    const top = index * itemHeight();
    if (Math.abs(el.current!.scrollTop - top) > 1) el.current!.scrollTop = top;
  }, [index, items.length]);
  useEffect(() => () => clearTimeout(timer.current), []);
  const settle = () => {
    clearTimeout(timer.current);
    timer.current = window.setTimeout(() => {
      const i = Math.min(items.length - 1, Math.max(0, Math.round(el.current!.scrollTop / itemHeight())));
      if (i === current.current) return;
      onChange(i);
      // The parent may clamp the value, in which case the column must snap back.
      timer.current = window.setTimeout(() => { el.current!.scrollTop = current.current * itemHeight(); }, 50);
    }, 90);
  };
  return (
    <div className={`picker-col ${className ?? ''}`} ref={el} onScroll={settle} role="listbox" aria-label={label} tabIndex={0}>
      {items.map((t, i) => <div key={i} role="option" aria-selected={i === index} onClick={() => el.current!.scrollTo({top: i * itemHeight(), behavior: 'smooth'})}>{t}</div>)}
    </div>
  );
}

const range = (from: number, to: number) => Array.from({length: to - from + 1}, (_, i) => from + i);
const pad = (n: number) => String(n).padStart(2, '0');
const HOURS = range(0, 23).map(pad);
const MINUTES = range(0, 59).map(pad);
const REACH = 180;

export function DateTimePicker({value, onChange}: {value: number; onChange: (ts: number) => void}) {
  const base = useRef(new Date(value)).current;
  const days = useRef(range(-REACH, REACH).map(i => new Date(base.getFullYear(), base.getMonth(), base.getDate() + i).getTime())).current;
  const today = startOfDay(Date.now());
  const labels = useRef(days.map(d => d === today ? 'Today' : new Date(d).toLocaleDateString('en-GB', {weekday: 'short', day: 'numeric', month: 'short'}))).current;
  const date = new Date(value);
  const set = (day: number, h: number, m: number) => onChange(new Date(day).setHours(h, m, 0, 0));
  const day = startOfDay(value);
  return (
    <div className="picker">
      <Column className="wide" label="Day" items={labels} index={days.indexOf(day)} onChange={i => set(days[i], date.getHours(), date.getMinutes())} />
      <Column label="Hour" items={HOURS} index={date.getHours()} onChange={i => set(day, i, date.getMinutes())} />
      <Column label="Minute" items={MINUTES} index={date.getMinutes()} onChange={i => set(day, date.getHours(), i)} />
    </div>
  );
}

export function DatePicker({value, min, max, onChange}: {value: number; min: number; max: number; onChange: (ts: number) => void}) {
  const date = new Date(value);
  const [y, m, d] = [date.getFullYear(), date.getMonth(), date.getDate()];
  const years = range(new Date(min).getFullYear(), new Date(max).getFullYear());
  const monthLength = (year: number, month: number) => new Date(year, month + 1, 0).getDate();
  const set = (year: number, month: number, day: number) =>
    onChange(Math.min(max, Math.max(min, new Date(year, month, Math.min(day, monthLength(year, month))).getTime())));
  return (
    <div className="picker">
      <Column label="Day" items={range(1, monthLength(y, m)).map(String)} index={d - 1} onChange={i => set(y, m, i + 1)} />
      <Column className="wide" label="Month" items={range(0, 11).map(i => new Date(2000, i, 1).toLocaleDateString('en-GB', {month: 'long'}))} index={m} onChange={i => set(y, i, d)} />
      <Column label="Year" items={years.map(String)} index={years.indexOf(y)} onChange={i => set(years[i], m, d)} />
    </div>
  );
}
