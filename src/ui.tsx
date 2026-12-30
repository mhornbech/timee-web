import {useCallback, useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type MouseEvent, type PointerEvent, type ReactNode, type RefObject} from 'react';
import {useLiveQuery} from 'dexie-react-hooks';
import {commit, db, loadState, rememberInfo, update} from './db';
import {buildCsv, countReplaced, deleteTimers, groupByDay, isInfoUnique, isShort, MIN_LENGTH, newId, resetTimer, runningReg, saveRegistration, searchRegs, sortTimers, startOfDay, startTimer, stopTimer, timerTime} from './model';
import type {Registration, State, SummaryType, Timer} from './model';
import {fmtDate, fmtDuration, fmtIso, fmtTime} from './time';
import {DatePicker, DateTimePicker} from './Picker';
import {Tutorial} from './Tutorial';

const TUTORIAL_KEY = 'timee_tutorial_v2';
const ROW = 63;
const PULL_TO_ADD = 42;

/* ---------- Shared pieces ---------- */

/** All sizes are in the original's 320-point-wide coordinates; 1rem is 10 points. */
const pt = (n: number) => `${n / 10}rem`;

interface Viewport { height: number; width: number; top: number; bottom: number; landscape: boolean }

function useViewport(): Viewport {
  const read = () => {
    const root = getComputedStyle(document.documentElement);
    const unit = parseFloat(root.fontSize) / 10;
    return {
      height: innerHeight / unit,
      width: innerWidth / unit,
      top: (parseFloat(root.paddingTop) || 0) / unit,
      bottom: (parseFloat(root.paddingBottom) || 0) / unit,
      landscape: matchMedia('(min-aspect-ratio: 13/10) and (max-height: 500px)').matches,
    };
  };
  const [viewport, setViewport] = useState(read);
  useEffect(() => {
    const onResize = () => setViewport(read());
    addEventListener('resize', onResize);
    onResize();
    return () => removeEventListener('resize', onResize);
  }, []);
  return viewport;
}

/** Focuses a field without letting the browser scroll the page to where its sheet is sliding in from. */
function useAutoFocus(ref: RefObject<HTMLInputElement>, enabled: boolean) {
  useLayoutEffect(() => { if (enabled) ref.current?.focus({preventScroll: true}); }, []);
}

/** iOS moves the whole page when the keyboard opens and may leave it there; move it back unless a field needs it. */
function useKeyboardFix() {
  useEffect(() => {
    const vv = window.visualViewport;
    const fix = () => {
      if (!scrollY && !vv?.offsetTop) return;
      const field = document.activeElement instanceof HTMLInputElement ? document.activeElement : null;
      if (!field || field.getBoundingClientRect().bottom < (vv?.height ?? innerHeight)) scrollTo(0, 0);
    };
    const later = () => { fix(); setTimeout(fix, 100); setTimeout(fix, 400); };
    vv?.addEventListener('resize', later);
    vv?.addEventListener('scroll', fix);
    document.addEventListener('focusin', later);
    document.addEventListener('focusout', later);
    return () => {
      vv?.removeEventListener('resize', later);
      vv?.removeEventListener('scroll', fix);
      document.removeEventListener('focusin', later);
      document.removeEventListener('focusout', later);
    };
  }, []);
}

/** Full-screen view that slides up (or flips) in, and out again when `close` is called. */
function Sheet({onClosed, flip, onClosing, children}: {onClosed: () => void; flip?: boolean; onClosing?: () => void; children: (close: () => void) => ReactNode}) {
  const [closing, setClosing] = useState(false);
  const close = useCallback(() => { setClosing(true); onClosing?.(); }, [onClosing]);
  return (
    <div className={`sheet${flip ? ' flip' : ''}${closing ? ' closing' : ''}`} onAnimationEnd={e => { if (closing && e.target === e.currentTarget) onClosed(); }}>
      {children(close)}
    </div>
  );
}

function IconButton({name, label, onClick, disabled, className, style}: {name: string; label: string; onClick: () => void; disabled?: boolean; className?: string; style?: CSSProperties}) {
  return (
    <button className={`icon ${className ?? ''}`} aria-label={label} disabled={disabled} style={style} onClick={e => { e.stopPropagation(); onClick(); }}>
      <i className={`i-${name}`} />
    </button>
  );
}

function TopBar({title, left, onLeft, onOk, okDisabled}: {title: string; left: 'back' | 'cancel'; onLeft: () => void; onOk?: () => void; okDisabled?: boolean}) {
  return (
    <header className="topbar">
      <IconButton name={left} label={left === 'back' ? 'Back' : 'Cancel'} onClick={onLeft} />
      <h1>{title}</h1>
      {onOk ? <IconButton name="ok" label="Done" onClick={onOk} disabled={okDisabled} /> : <span />}
    </header>
  );
}

function SectionHeader({text, value, onAdd, addLabel}: {text: string; value?: string; onAdd?: () => void; addLabel?: string}) {
  return (
    <div className="section">
      <em>{text}</em>
      {value !== undefined && <span>{value}</span>}
      {onAdd && <IconButton name="plus" label={addLabel!} onClick={onAdd} />}
    </div>
  );
}

function Alert({title, message, ok = 'OK', cancel, onOk, onCancel}: {title?: string; message: string; ok?: string; cancel?: string; onOk: () => void; onCancel?: () => void}) {
  return (
    <div className="alert-wrap" onClick={e => e.stopPropagation()}>
      <div className="alert" role="alertdialog" aria-label={title ?? message}>
        {title && <b>{title}</b>}
        <p>{message}</p>
        <div>
          {cancel && <button onClick={onCancel}>{cancel}</button>}
          <button className="blue" onClick={onOk} autoFocus>{ok}</button>
        </div>
      </div>
    </div>
  );
}

/** Swipe a row sideways to reveal its Delete button; the next tap elsewhere hides it again. */
function useSwipeDelete() {
  const [open, setOpen] = useState<string | null>(null);
  const start = useRef<{x: number; y: number} | null>(null);
  const swiping = useRef(false);
  const swipedAt = useRef(0);
  const swipe = (id: string) => ({
    onPointerDown: (e: PointerEvent) => { start.current = {x: e.clientX, y: e.clientY}; },
    onPointerMove: (e: PointerEvent) => {
      if (!start.current) return;
      const dx = Math.abs(e.clientX - start.current.x);
      if (dx > 30 && dx > 2 * Math.abs(e.clientY - start.current.y)) {
        start.current = null;
        swiping.current = true;
        setOpen(id);
      }
    },
    onPointerUp: () => { start.current = null; if (swiping.current) swipedAt.current = Date.now(); swiping.current = false; },
    onPointerCancel: () => { start.current = null; swiping.current = false; },
  });
  const onClickCapture = (e: MouseEvent) => {
    if ((e.target as Element).closest('.delete, .alert-wrap')) return;
    if (Date.now() - swipedAt.current < 100) { e.stopPropagation(); return; }
    if (open) { e.stopPropagation(); setOpen(null); }
  };
  return {open, swipe, onClickCapture, reset: () => setOpen(null)};
}

function DeleteButton({shown, current, onClick}: {shown: boolean; current?: boolean; onClick: () => void}) {
  return <IconButton name={current ? 'delete_current' : 'delete'} label="Delete" className={`delete${shown ? ' shown' : ''}`} disabled={!shown} onClick={onClick} />;
}

function TimerRow({timer, time, marked, deleting, className, onClick, onDetails, onDelete, ...pointer}: {timer: Timer; time: string; marked?: boolean; deleting?: boolean; className?: string; onClick: () => void; onDetails: () => void; onDelete?: () => void} & Partial<ReturnType<ReturnType<typeof useSwipeDelete>['swipe']>>) {
  return (
    <div className={`cell${deleting ? ' deleting' : ''} ${className ?? ''}`} onClick={onClick} {...pointer}>
      {marked && <i className="marker i-selection_marker" />}
      <b>{timer.info[0]}</b>
      <span className="subtitle">{timer.info[1]}</span>
      <span className="time">{time}</span>
      <IconButton name="details_black" label={`Details for ${timer.info[0]}`} className="details" onClick={onDetails} />
      {onDelete && <DeleteButton shown={!!deleting} onClick={onDelete} />}
    </div>
  );
}

/* ---------- App ---------- */

type Screen = {name: 'info' | 'options' | 'tutorial'} | {name: 'timer'; id: string | null};

export default function App() {
  const viewport = useViewport();
  useKeyboardFix();
  const state = useLiveQuery(loadState);
  const [now, setNow] = useState(Date.now);
  // The key gives each opening its own sheet, so one can be opened while the last is still closing.
  const [key, setKey] = useState(0);
  const [screen, showScreen] = useState<Screen | null>(() => localStorage.getItem(TUTORIAL_KEY) ? null : {name: 'tutorial'});
  const [flipped, setFlipped] = useState(false);
  const running = !!state && !!runningReg(state.regs);

  useEffect(() => { void navigator.storage?.persist?.(); }, []);
  useLayoutEffect(() => {
    setNow(Date.now());
    if (!running) return;
    const tick = () => setNow(Date.now());
    const id = setInterval(tick, 1000);
    document.addEventListener('visibilitychange', tick);
    return () => { clearInterval(id); document.removeEventListener('visibilitychange', tick); };
  }, [running, state]);

  if (!state) return null;
  const setScreen = (s: Screen) => { setKey(k => k + 1); showScreen(s); };
  const closed = () => showScreen(null);
  const closeTutorial = (close: () => void) => { localStorage.setItem(TUTORIAL_KEY, '1'); close(); };
  if (viewport.landscape && !screen && state.timers.length) return <LandscapeView state={state} now={now} viewport={viewport} />;
  return (
    <div className="phone">
      <div className={`main-wrap${flipped ? ' flipped' : ''}`}>
        <MainView state={state} now={now} viewport={viewport}
          onInfo={() => { setFlipped(true); setScreen({name: 'info'}); }}
          onOptions={() => setScreen({name: 'options'})}
          onTimer={id => setScreen({name: 'timer', id})} />
      </div>
      {screen?.name === 'info' && <Sheet key={key} flip onClosing={() => setFlipped(false)} onClosed={closed}>{close => <InfoView viewport={viewport} onClose={close} />}</Sheet>}
      {screen?.name === 'options' && <Sheet key={key} onClosed={closed}>{close => <OptionsView state={state} now={now} viewport={viewport} onClose={close} />}</Sheet>}
      {screen?.name === 'timer' && <Sheet key={key} onClosed={closed}>{close => <TimerView state={state} id={screen.id} now={now} onClose={close} />}</Sheet>}
      {screen?.name === 'tutorial' && <Sheet key={key} onClosed={closed}>{close => <Tutorial height={viewport.height} inset={viewport.top} onClose={() => closeTutorial(close)} />}</Sheet>}
    </div>
  );
}

/* ---------- Main screen ---------- */

function Wheel({ms, running, idle}: {ms: number; running: boolean; idle?: boolean}) {
  const target = idle ? 0 : (Math.floor(ms / 1000) % 60 + (running ? 1 : 0)) * 6;
  const angle = useRef(target);
  // Take the shortest way round so 354° → 0° keeps moving forward.
  const delta = ((target - angle.current) % 360 + 540) % 360 - 180;
  angle.current += delta;
  return <img className="wheel" src="/img/wheel.png" alt="" draggable={false} style={{transform: `rotate(${angle.current}deg)`}} />;
}

const toggle = (timer: Timer, running: boolean) => update(s => running ? stopTimer(s, Date.now()) : startTimer(s, timer.id, Date.now()));

function MainView({state, now, viewport, onInfo, onOptions, onTimer}: {state: State; now: number; viewport: Viewport; onInfo: () => void; onOptions: () => void; onTimer: (id: string | null) => void}) {
  const [active, ...others] = sortTimers(state);
  const running = !!runningReg(state.regs);
  const del = useSwipeDelete();
  const [confirm, setConfirm] = useState<Timer | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const [pull, setPull] = useState(0);
  const touch = useRef<{x: number; y: number} | null>(null);
  const touching = useRef(false);

  // The original showed 3 rows on a 480pt screen and 4 on 568pt; taller screens fit more.
  const {top, bottom, height} = viewport;
  const maxRows = Math.max(1, Math.floor((height - top - bottom - 291) / ROW));
  const listTop = height - bottom - maxRows * ROW;
  const art = Math.min(top - 13 + (listTop - top - 291) * 13 / 25, listTop - 285);
  const full = others.length >= maxRows;
  const at = (y: number) => pt(art + y);

  const ms = active ? timerTime(active, state.regs, active.summaryType, now) : 0;
  const pulled = pull > PULL_TO_ADD;
  const pulledAt = useRef(0);
  const main = useRef<HTMLDivElement>(null);
  const gesture = {
    start: (e: TouchEvent) => {
      const {clientX: x, clientY: y} = e.touches[0];
      const scrolled = list.current?.contains(e.target as Node) && list.current.scrollTop > 0;
      touch.current = e.touches.length > 1 || confirm || scrolled ? null : {x, y};
    },
    move: (e: TouchEvent) => {
      if (!touch.current) return;
      const dy = e.touches[0].clientY - touch.current.y;
      const pulling = dy > 0 && dy > Math.abs(e.touches[0].clientX - touch.current.x);
      if ((pulling || pull) && e.cancelable) e.preventDefault();
      // Measured in points, so the distance is the same share of the screen on all phones.
      setPull(pulling ? Math.min(80, dy * 320 / main.current!.clientWidth * .6) : 0);
    },
    end: () => {
      touch.current = null;
      setPull(0);
      if (pull) pulledAt.current = Date.now();
      if (pulled) onTimer(null);
    },
    cancel: () => { touch.current = null; setPull(0); },
  };
  const latest = useRef(gesture);
  latest.current = gesture;
  // React's touch listeners are passive; these must be able to keep the browser from scrolling or reloading.
  useEffect(() => {
    const el = main.current!;
    const on = {
      touchstart: (e: TouchEvent) => latest.current.start(e),
      touchmove: (e: TouchEvent) => latest.current.move(e),
      touchend: () => latest.current.end(),
      touchcancel: () => latest.current.cancel(),
    };
    const types = Object.keys(on) as (keyof typeof on)[];
    types.forEach(t => el.addEventListener(t, on[t] as (e: TouchEvent) => void, {passive: false}));
    return () => types.forEach(t => el.removeEventListener(t, on[t] as (e: TouchEvent) => void));
  }, []);

  // A newly added or stopped timer comes first, so show the top of the list.
  const firstId = others[0]?.id;
  useLayoutEffect(() => { list.current?.scrollTo({top: 0}); }, [firstId]);
  // As in the original, the list comes to rest on a whole row. (CSS snapping would fight the line above.)
  const snap = useRef(0);
  useEffect(() => () => clearTimeout(snap.current), []);
  const onScroll = () => {
    clearTimeout(snap.current);
    snap.current = window.setTimeout(() => {
      const el = list.current;
      if (!el?.firstElementChild) return;
      const row = el.firstElementChild.getBoundingClientRect().height;
      const top = Math.round(el.scrollTop / row) * row;
      if (!touching.current && Math.abs(el.scrollTop - top) > 1) el.scrollTo({top, behavior: 'smooth'});
    }, 150);
  };
  const select = (id: string) => update(s => startTimer(s, id, Date.now()));

  return (
    <div className="main" ref={main} onClickCapture={e => { if (Date.now() - pulledAt.current < 300) e.stopPropagation(); else del.onClickCapture(e); }}>
      <div className="art" style={{
        top: pt(Math.min(0, art)), height: pt(568 + Math.max(0, art)),
        // The top pixel row is stretched upwards on screens taller than the artwork.
        borderImage: `url(/img/background-568h.png) 2 0 0 0 fill / ${pt(Math.max(0, art) + 1)} 0 0 0 / 0 stretch`,
      }} />
      <div className="wheel-box" style={{top: at(51)}}><Wheel ms={ms} running={running} idle={!active} /></div>
      <IconButton name="info" label="About" style={{top: pt(top), left: 0, width: '5.1rem', height: '5.1rem'}} onClick={onInfo} />
      <IconButton name="options" label="Options" style={{top: pt(top), left: '27rem', width: '5rem', height: '5rem'}} onClick={onOptions} />

      {!active && (
        <button className="display empty" style={{top: at(73)}} onClick={() => onTimer(null)}><span>Add Timer</span><i className="i-options_big" /></button>
      )}
      {active && <>
        <button className={`display${del.open === active.id ? ' deleting' : ''}`} style={{top: at(73)}} aria-label={`${running ? 'Stop' : 'Start'} ${active.info[0]}`}
          onClick={() => toggle(active, running)} {...del.swipe(active.id)}>
          <span className="display-text" key={active.id}>
            <span className="big-time">{fmtDuration(ms)}</span>
            <b>{active.info[0]}</b>
            <span className="subtitle">{active.info[1]}</span>
          </span>
        </button>
        <div className="display-delete" style={{top: at(173)}}><DeleteButton current shown={del.open === active.id} onClick={() => setConfirm(active)} /></div>
        <IconButton name="details_yellow" label={`Details for ${active.info[0]}`} style={{top: at(174.5), left: '27.5rem', width: '4rem', height: '4rem'}} onClick={() => onTimer(active.id)} />
        <button className={`add-timer${(full || pull) && !pulled ? ' down' : ''}`} style={{top: pt(listTop + 11)}} onClick={() => onTimer(null)}><i className="i-add_timer_arrow" />Add Timer</button>
      </>}
      {!others.length && <div className="company" style={{bottom: pt(bottom + 31)}}>©snAPProducts</div>}

      {others.length > 0 && (
        <div className={`timers${pull ? '' : ' settle'}`} ref={list} onScroll={onScroll} onTouchStart={() => { touching.current = true; }} onTouchEnd={() => { touching.current = false; onScroll(); }} onTouchCancel={() => { touching.current = false; onScroll(); }}
          style={{height: pt(Math.min(others.length, maxRows) * ROW + bottom), paddingBottom: pt(bottom), transform: `translateY(${pt(pull)})`}}>
          {others.map(t => (
            <TimerRow key={t.id} timer={t} time={fmtDuration(timerTime(t, state.regs, t.summaryType, now))} deleting={del.open === t.id} className="tappable"
              onClick={() => select(t.id)} onDetails={() => onTimer(t.id)} onDelete={() => setConfirm(t)} {...del.swipe(t.id)} />
          ))}
        </div>
      )}
      {confirm && <Alert title="Are you sure?" message="This will delete the timer and all contained registrations." cancel="Cancel"
        onCancel={() => { setConfirm(null); del.reset(); }}
        onOk={async () => { await update(s => deleteTimers(s, [confirm.id])); setConfirm(null); del.reset(); }} />}
    </div>
  );
}

function LandscapeView({state, now, viewport}: {state: State; now: number; viewport: Viewport}) {
  const [active] = sortTimers(state);
  const running = !!runningReg(state.regs);
  const ms = timerTime(active, state.regs, active.summaryType, now);
  const side = Math.max(0, (viewport.width - 568) / 2);
  return (
    <div className="landscape">
      <div className="art" style={{
        left: pt((viewport.width - 568) / 2 - side), width: pt(568 + 2 * side), height: '32rem',
        borderImage: `url(/img/background_landscape-568h.png) 0 2 0 2 fill / 0 ${pt(side + 1)} 0 ${pt(side + 1)} / 0 stretch`,
      }} />
      <div className="landscape-dial">
        <div className="wheel-box" style={{top: '5.1rem'}}><Wheel ms={ms} running={running} /></div>
        <button className="display" style={{top: '7.3rem'}} aria-label={running ? 'Stop' : 'Start'} onClick={() => toggle(active, running)}>
          <span className="display-text"><span className="big-time">{fmtDuration(ms)}</span><b>{active.info[0]}</b><span className="subtitle">{active.info[1]}</span></span>
        </button>
      </div>
    </div>
  );
}

function InfoView({viewport, onClose}: {viewport: Viewport; onClose: () => void}) {
  return (
    <div className="info" onClick={onClose}>
      <div className="info-page" style={{top: pt((viewport.height - 568) / 2)}}>
        <span style={{top: '10.8rem'}}>Version 2.0</span>
        <span style={{top: '51.6rem'}}>©snAPProducts</span>
      </div>
    </div>
  );
}

/* ---------- Options ---------- */

type OptionScreen = 'timer' | 'registrations' | 'export' | 'delete' | 'tutorial';
const OPTIONS: {screen: OptionScreen; icon: string; text: string; height: number; image: number; empty?: string}[] = [
  {screen: 'timer', icon: 'add_timer', text: 'Add Timer', height: 132, image: 65},
  {screen: 'registrations', icon: 'registrations', text: 'Registrations', height: 110, image: 43, empty: 'There are no registrations to view.'},
  {screen: 'export', icon: 'export_data', text: 'Export Data', height: 114, image: 47, empty: 'There is no data to export.'},
  {screen: 'delete', icon: 'delete_data', text: 'Delete Data', height: 126, image: 59, empty: 'There is no data to delete.'},
  {screen: 'tutorial', icon: 'tutorial', text: 'Tutorial', height: 123, image: 56},
];

function OptionsView({state, now, viewport, onClose}: {state: State; now: number; viewport: Viewport; onClose: () => void}) {
  const [screen, setScreen] = useState<OptionScreen | null>(null);
  const [alert, setAlert] = useState<string | null>(null);
  const closed = () => setScreen(null);
  const hasRegs = state.regs.some(r => !isShort(r));
  const open = (o: typeof OPTIONS[number]) => {
    const available = o.screen === 'delete' ? state.timers.length > 0 : hasRegs;
    if (o.empty && !available) setAlert(o.empty);
    else setScreen(o.screen);
  };
  return <>
    <TopBar title="Options" left="back" onLeft={onClose} />
    <div className="table options">
      {OPTIONS.map(o => (
        <button key={o.screen} className="option" style={{height: pt(o.height)}} onClick={() => open(o)}>
          <i className={`i-${o.icon}`} style={{height: pt(o.image)}} />{o.text}
        </button>
      ))}
    </div>
    {screen === 'timer' && <Sheet onClosed={closed}>{close => <TimerView state={state} id={null} now={now} onClose={close} />}</Sheet>}
    {screen === 'registrations' && <Sheet onClosed={closed}>{close => <RegistrationsView state={state} now={now} onClose={close} />}</Sheet>}
    {screen === 'export' && <Sheet onClosed={closed}>{close => <SelectView mode="export" state={state} now={now} onClose={close} />}</Sheet>}
    {screen === 'delete' && <Sheet onClosed={closed}>{close => <SelectView mode="delete" state={state} now={now} onClose={close} />}</Sheet>}
    {screen === 'tutorial' && <Sheet onClosed={closed}>{close => <Tutorial height={viewport.height} inset={viewport.top} onClose={close} />}</Sheet>}
    {alert && <Alert message={alert} onOk={() => setAlert(null)} />}
  </>;
}

/* ---------- Timer ---------- */

function InfoRow({value, autoFocus, deleting, canDelete, onChange, onDelete, swipe}: {value: string; autoFocus: boolean; deleting: boolean; canDelete: boolean; onChange: (v: string) => void; onDelete: () => void; swipe: object}) {
  const [focused, setFocused] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  useAutoFocus(input, autoFocus);
  const suggestion = useLiveQuery(async () => {
    if (!focused || !value) return '';
    const matches = await db.infoCache.where('title').startsWithIgnoreCase(value).toArray();
    matches.sort((a, b) => b.lastUse - a.lastUse);
    return matches[0]?.title ?? '';
  }, [focused, value]) ?? '';
  const completion = suggestion.toLowerCase().startsWith(value.toLowerCase()) ? suggestion.slice(value.length) : '';
  const keepFocus = (e: PointerEvent) => e.preventDefault();
  return (
    <div className={`cell small${deleting ? ' deleting' : ''}`} onClick={() => input.current?.focus()} {...(canDelete && !focused ? swipe : {})}>
      <div className="field">
        <input ref={input} value={value} disabled={deleting} aria-label="Info" autoComplete="off" enterKeyHint="done"
          onChange={e => onChange(e.target.value)} onFocus={() => setFocused(true)} onBlur={() => setFocused(false)}
          onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
        {focused && value && completion && <div className="ghost"><span>{value}</span><button tabIndex={-1} onPointerDown={keepFocus} onMouseDown={e => e.preventDefault()} onClick={() => onChange(suggestion)}>{completion}</button></div>}
      </div>
      {focused && value && <button className="icon clear" aria-label="Clear" tabIndex={-1} onPointerDown={keepFocus} onMouseDown={e => e.preventDefault()} onClick={() => onChange('')}><i className="i-cell_cancel" /></button>}
      <DeleteButton shown={deleting} onClick={onDelete} />
    </div>
  );
}

function TimerView({state, id, day, now, onClose}: {state: State; id: string | null; day?: number; now: number; onClose: () => void}) {
  const base = useRef(state).current;
  // Everything is edited in a draft, so Cancel also undoes registration changes.
  const [draft, setDraft] = useState(state);
  const [timerId] = useState(() => id ?? newId());
  const [info, setInfo] = useState(() => (base.timers.find(t => t.id === id)?.info ?? ['']).map(text => ({key: newId(), text})));
  const [focusLast, setFocusLast] = useState(id === null);
  const [editing, setEditing] = useState<Registration | 'new' | null>(null);
  const [alert, setAlert] = useState(false);
  const del = useSwipeDelete();
  const daySection = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => { 
    // Not scrollIntoView: it would also scroll the page to where this sheet is sliding in from.
    const el = daySection.current;
    if (el) el.parentElement!.scrollTop = el.offsetTop - el.parentElement!.offsetTop;
  }, []);

  const timer = draft.timers.find(t => t.id === timerId);
  const lines = info.map(i => i.text.trim()).filter(Boolean);
  const setType = (summaryType: SummaryType) => setDraft(d => ({...d, timers: d.timers.map(t => t.id === timerId && t.summaryType !== summaryType ? {...t, summaryType} : t)}));

  const done = async () => {
    if (!isInfoUnique(base.timers, timerId, lines)) { setAlert(true); return; }
    const old = base.timers.find(t => t.id === timerId);
    const changed = !old || draft !== base || lines.join('\n') !== old.info.join('\n');
    if (changed) {
      const time = Date.now();
      const saved: Timer = timer
        ? {...timer, info: lines, lastUseTime: time}
        : {id: timerId, info: lines, lastResetTime: null, summaryType: 'current', lastUseTime: time, createdAt: time};
      await commit(base, {...draft, timers: [...draft.timers.filter(t => t.id !== timerId), saved]});
      await rememberInfo(lines.filter(l => !old?.info.includes(l)));
    }
    onClose();
  };

  return <>
    <TopBar title={id ? 'Timer' : 'Add Timer'} left="cancel" onLeft={onClose} onOk={done} okDisabled={!lines.length} />
    <div className="table" onClickCapture={del.onClickCapture}>
      <SectionHeader text="INFO" addLabel="Add info" onAdd={() => { setFocusLast(true); setInfo(i => [...i, {key: newId(), text: ''}]); }} />
      {info.map((line, i) => (
        <InfoRow key={line.key} value={line.text} autoFocus={focusLast && i === info.length - 1} canDelete={info.length > 1} deleting={del.open === line.key} swipe={del.swipe(line.key)}
          onChange={text => setInfo(list => list.map(l => l.key === line.key ? {...l, text} : l))}
          onDelete={() => { del.reset(); setInfo(list => list.filter(l => l.key !== line.key)); }} />
      ))}
      {timer && <>
        <SectionHeader text="REGISTRATIONS" addLabel="Add registration" onAdd={() => setEditing('new')} />
        {(['total', 'current'] as const).map(type => (
          <div key={type} className="cell small" onClick={() => setType(type)}>
            {timer.summaryType === type && <i className="marker i-selection_marker" />}
            <b>{type === 'total' ? 'Total' : 'Current'}</b>
            {type === 'current' && <IconButton name="reset" label="Reset current" className="reset" onClick={() => setDraft(d => resetTimer(d, timerId, Date.now()))} />}
            <span className="time">{fmtDuration(timerTime(timer, draft.regs, type, now))}</span>
          </div>
        ))}
        {groupByDay(draft.regs.filter(r => r.timerId === timerId), now).map(group => (
          <div key={group.day} ref={group.day === day ? daySection : undefined}>
            <SectionHeader text={fmtDate(group.day).toUpperCase()} value={fmtDuration(group.total)} />
            {group.regs.map(r => (
              <div key={r.id} className={`cell small tappable${del.open === r.id ? ' deleting' : ''}`} onClick={() => setEditing(r)} {...(r.endTime !== null ? del.swipe(r.id) : {})}>
                <b>{fmtTime(r.startTime)} – {r.endTime !== null && fmtTime(r.endTime)}</b>
                {r.note && <i className="note i-note" />}
                <span className="time">{fmtDuration((r.endTime ?? now) - r.startTime)}</span>
                <DeleteButton shown={del.open === r.id} onClick={() => { del.reset(); setDraft(d => ({...d, regs: d.regs.filter(x => x.id !== r.id)})); }} />
              </div>
            ))}
          </div>
        ))}
      </>}
    </div>
    {editing && <Sheet key={editing === 'new' ? 'new' : editing.id} onClosed={() => setEditing(null)}>{close =>
      <RegistrationView timerId={timerId} reg={editing === 'new' ? null : editing} regs={draft.regs} onClose={close}
        onSave={reg => { setDraft(d => saveRegistration(d, reg, Date.now())); close(); }} />
    }</Sheet>}
    {alert && <Alert title={id ? 'Unable to save timer!' : 'Unable to add timer!'} message="A timer with the same set of info already exists." onOk={() => setAlert(false)} />}
  </>;
}

/* ---------- Registration ---------- */

function RegistrationView({timerId, reg, regs, onSave, onClose}: {timerId: string; reg: Registration | null; regs: Registration[]; onSave: (r: Registration) => void; onClose: () => void}) {
  const [draft, setDraft] = useState<Registration>(() => {
    if (reg) return reg;
    const end = Math.floor(Date.now() / 60000) * 60000;
    return {id: newId(), timerId, startTime: end - 3600000, endTime: end, note: ''};
  });
  const [row, setRow] = useState<'startTime' | 'endTime' | 'note'>('startTime');
  const [replaced, setReplaced] = useState(0);
  const note = useRef<HTMLInputElement>(null);
  const valid = (draft.endTime ?? Date.now()) - draft.startTime >= MIN_LENGTH;
  const save = () => onSave({...draft, note: draft.note.trim()});
  const done = () => {
    const count = countReplaced(regs, draft, Date.now());
    if (count) setReplaced(count);
    else save();
  };
  const marker = (r: typeof row) => row === r && <i className="marker i-selection_marker" />;
  const picking = row === 'note' ? null : row;
  return <>
    <TopBar title="Registration" left="cancel" onLeft={onClose} onOk={done} okDisabled={!valid} />
    <div className="table">
      {(['startTime', 'endTime'] as const).map(r => (
        <div key={r} className={`cell small${valid ? '' : ' invalid'}`} onClick={() => { if (draft[r] !== null) { setRow(r); note.current?.blur(); } }}>
          {marker(r)}<span className="label">{r === 'startTime' ? 'Starts' : 'Ends'}</span>
          <span className="time wide">{draft[r] !== null && fmtTime(draft[r])}</span>
        </div>
      ))}
      <div className="cell small" onClick={() => note.current?.focus()}>
        {marker('note')}<span className="label">Note</span>
        <input ref={note} className="note-input" aria-label="Note" value={draft.note} enterKeyHint="done" onFocus={() => setRow('note')}
          onChange={e => setDraft(d => ({...d, note: e.target.value}))} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
      </div>
    </div>
    {picking && <DateTimePicker key={picking} value={draft[picking]!} onChange={ts => setDraft(d => ({...d, [picking]: ts}))} />}
    {replaced > 0 && <Alert title="Are you sure?" message={`This will delete ${replaced} overlapping registration${replaced === 1 ? '' : 's'}.`} cancel="Cancel" onCancel={() => setReplaced(0)} onOk={save} />}
  </>;
}

/* ---------- Registrations browser ---------- */

function RegistrationsView({state, now, onClose}: {state: State; now: number; onClose: () => void}) {
  const [query, setQuery] = useState('');
  const [expanded, setExpanded] = useState<string[]>([]);
  const [details, setDetails] = useState<{id: string; day: number} | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const timers = new Map(state.timers.map(t => [t.id, t]));
  const days = groupByDay(searchRegs(state, query), now);
  return <>
    <TopBar title="Registrations" left="back" onLeft={onClose} />
    <div className="table">
      <div className="search">
        <i className="i-search_glass" />
        <input ref={search} value={query} placeholder="Search" aria-label="Search" enterKeyHint="search" onChange={e => { setQuery(e.target.value); setExpanded([]); }} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); }} />
        {query && <IconButton name="search_cross" label="Clear search" onClick={() => { setQuery(''); search.current?.blur(); }} />}
      </div>
      {days.map(d => (
        <div key={d.day}>
          <SectionHeader text={fmtDate(d.day).toUpperCase()} value={fmtDuration(d.total)} />
          {d.timers.map(t => {
            const key = `${d.day} ${t.timerId}`;
            const open = expanded.includes(key);
            return (
              <div key={key}>
                <TimerRow timer={timers.get(t.timerId)!} time={fmtDuration(t.total)} marked={open} className={open ? 'expanded' : ''}
                  onClick={() => setExpanded(e => open ? e.filter(k => k !== key) : [...e, key])} onDetails={() => setDetails({id: t.timerId, day: d.day})} />
                {open && t.regs.map(r => (
                  <div key={r.id} className="subcell">
                    <span>{fmtTime(r.startTime)} – {r.endTime !== null && fmtTime(r.endTime)}</span>
                    {r.note && <i className="i-note" />}
                    <span className="time">{fmtDuration((r.endTime ?? now) - r.startTime)}</span>
                  </div>
                ))}
              </div>
            );
          })}
        </div>
      ))}
      {!days.length && <p className="no-results">No results</p>}
    </div>
    {details && <Sheet key={`${details.id} ${details.day}`} onClosed={() => setDetails(null)}>{close => <TimerView state={state} id={details.id} day={details.day} now={now} onClose={close} />}</Sheet>}
  </>;
}

/* ---------- Export and delete ---------- */

function SelectView({mode, state, now, onClose}: {mode: 'export' | 'delete'; state: State; now: number; onClose: () => void}) {
  const listed = state.regs.filter(r => !isShort(r));
  const days = listed.map(r => startOfDay(r.startTime));
  const today = startOfDay(now);
  const first = days.length ? days.reduce((a, b) => Math.min(a, b)) : today;
  const last = days.length ? days.reduce((a, b) => Math.max(a, b)) : today;
  const [from, setFrom] = useState(first);
  const [to, setTo] = useState(last);
  const [picking, setPicking] = useState<'from' | 'to' | null>(null);
  const [selected, setSelected] = useState<string[]>([]);
  const [details, setDetails] = useState<string | null>(null);
  const [target, setTarget] = useState(false);
  const [emptied, setEmptied] = useState<string[]>([]);

  const valid = to >= from;
  const inRange = (r: Registration) => { const d = startOfDay(r.startTime); return d >= from && d <= to; };
  const regs = listed.filter(inRange);
  const timers = sortTimers(state).filter(t => regs.some(r => r.timerId === t.id) || (mode === 'delete' && !listed.some(r => r.timerId === t.id)));
  const chosen = timers.filter(t => selected.includes(t.id));
  const ids = (chosen.length ? chosen : timers).map(t => t.id);
  const chosenRegs = regs.filter(r => ids.includes(r.timerId));

  const dayCount = Math.max(0, Math.round((to - from) / 86400000) + 1);
  const daysText = from === first && to === last ? 'ALL' : dayCount;
  const timersText = ids.length === state.timers.length ? 'ALL' : ids.length;

  const done = async () => {
    if (mode === 'export') { setTarget(true); return; }
    const removed = new Set(chosenRegs.filter(r => r.endTime !== null).map(r => r.id));
    const left = state.regs.filter(r => !removed.has(r.id));
    await update(s => ({...s, regs: s.regs.filter(r => !removed.has(r.id))}));
    const empty = ids.filter(id => !left.some(r => r.timerId === id && !isShort(r)));
    if (empty.length) setEmptied(empty);
    else onClose();
  };

  return <>
    <TopBar title={mode === 'export' ? 'Export Data' : 'Delete Data'} left="cancel" onLeft={onClose} onOk={done} okDisabled={!valid || !ids.length} />
    <div className="table">
      <SectionHeader text={`DAYS (${daysText})`} />
      {(['from', 'to'] as const).map(p => (
        <div key={p} className={`cell small${valid ? '' : ' invalid'}`} onClick={() => setPicking(picking === p ? null : p)}>
          {picking === p && <i className="marker i-selection_marker" />}
          <span className="label">{p === 'from' ? 'From' : 'To'}</span>
          <span className="time wide">{fmtDate(p === 'from' ? from : to)}</span>
        </div>
      ))}
      <SectionHeader text={`TIMERS (${timersText})`} />
      {timers.map(t => (
        <TimerRow key={t.id} timer={t} marked={selected.includes(t.id)} time={fmtDuration(regs.filter(r => r.timerId === t.id).reduce((sum, r) => sum + (r.endTime ?? now) - r.startTime, 0))}
          onClick={() => picking ? setPicking(null) : setSelected(s => s.includes(t.id) ? s.filter(x => x !== t.id) : [...s, t.id])} onDetails={() => setDetails(t.id)} />
      ))}
    </div>
    {picking && <DatePicker key={picking} value={picking === 'from' ? from : to} min={first} max={last} onChange={picking === 'from' ? setFrom : setTo} />}
    {details && <Sheet key={details} onClosed={() => setDetails(null)}>{close => <TimerView state={state} id={details} now={now} onClose={close} />}</Sheet>}
    {target && <Sheet onClosed={() => setTarget(false)}>{close => <TargetView csv={buildCsv(state.timers, chosenRegs)} onClose={close} onDone={onClose} />}</Sheet>}
    {emptied.length > 0 && <Alert message="Should timers with no remaining registrations be deleted?" ok="Yes" cancel="No" onCancel={onClose}
      onOk={async () => { await update(s => deleteTimers(s, emptied)); onClose(); }} />}
  </>;
}

function TargetView({csv, onClose, onDone}: {csv: string; onClose: () => void; onDone: () => void}) {
  // The byte order mark makes Excel read the file as UTF-8.
  const file = new File(['\ufeff', csv], `Timee Data Export ${fmtIso(Date.now()).replace(':', '')}.csv`, {type: 'text/csv'});
  const share = async () => {
    try {
      await navigator.share({files: [file], title: file.name});
      onDone();
    } catch (e) {
      if ((e as Error).name !== 'AbortError') throw e;
    }
  };
  const download = () => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(file);
    a.download = file.name;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 10000);
    onDone();
  };
  return <>
    <TopBar title="Target" left="back" onLeft={onClose} />
    <div className="table options">
      {navigator.canShare?.({files: [file]}) && <button className="option" style={{height: pt(104)}} onClick={share}><i className="i-mail" style={{height: pt(37)}} />Mail or share</button>}
      <button className="option" style={{height: pt(114)}} onClick={download}><i className="i-export_data" style={{height: pt(47)}} />Download</button>
    </div>
  </>;
}
