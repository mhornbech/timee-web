import {useEffect, useRef, useState, type PointerEvent} from 'react';

const BACKGROUNDS = [0, 1, 2, 2, 3, 4, 5, 5, 5, 6, 7, 7, 8];
// Transition from each background to the one after it.
const FADES = [false, false, true, true, false, true, false, false];
const LAST = BACKGROUNDS.length - 1;
const DURATION = 250;
const rem = (points: number) => `${points / 10}rem`;

export function Tutorial({height, inset, onClose}: {height: number; inset: number; onClose: () => void}) {
  const [page, setPage] = useState(0);
  const [shift, setShift] = useState(0);
  const [animating, setAnimating] = useState(false);
  const drag = useRef<{x: number; t: number; width: number} | null>(null);
  const timeout = useRef(0);

  useEffect(() => {
    for (let i = 0; i <= LAST; i++) {
      new Image().src = `/img/tutorial_overlay_${i}.png`;
      new Image().src = `/img/tutorial_background_${BACKGROUNDS[i]}.png`;
    }
    return () => clearTimeout(timeout.current);
  }, []);

  const settle = (dir: -1 | 0 | 1) => {
    if (animating || page + dir < 0 || page + dir > LAST) dir = 0;
    setAnimating(true);
    setShift(-dir);
    timeout.current = window.setTimeout(() => { setAnimating(false); setShift(0); setPage(page + dir); }, DURATION);
  };
  const go = useRef(settle);
  go.current = settle;
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') go.current(1);
      if (e.key === 'ArrowLeft') go.current(-1);
      if (e.key === 'Escape') onClose();
    };
    addEventListener('keydown', key);
    return () => removeEventListener('keydown', key);
  }, [onClose]);

  const down = (e: PointerEvent<HTMLElement>) => {
    if (animating) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    drag.current = {x: e.clientX, t: e.timeStamp, width: e.currentTarget.clientWidth};
  };
  const offset = (e: PointerEvent) => {
    const dx = (e.clientX - drag.current!.x) / drag.current!.width;
    return (dx > 0 && page === 0) || (dx < 0 && page === LAST) ? 0 : Math.max(-1, Math.min(1, dx));
  };
  const move = (e: PointerEvent) => { if (drag.current) setShift(offset(e)); };
  const up = (e: PointerEvent) => {
    if (!drag.current) return;
    const dx = offset(e);
    const speed = Math.abs(dx) * 320 / Math.max(1, e.timeStamp - drag.current.t);
    drag.current = null;
    if (dx) settle(Math.abs(dx) > .5 || speed > .4 ? (dx < 0 ? 1 : -1) : 0);
  };

  const bg = BACKGROUNDS[page];
  const pages = [page - 1, page, page + 1].filter(p => p >= 0 && p <= LAST);
  const layers = [...new Set(pages.map(p => BACKGROUNDS[p]))].map(n => {
    if (n === bg) {
      const next = BACKGROUNDS[page + (shift < 0 ? 1 : -1)] ?? bg;
      const slides = next !== bg && !FADES[Math.min(next, bg)];
      return {n, x: slides ? shift : 0, opacity: 1};
    }
    const dir = n > bg ? 1 : -1;
    const progress = Math.max(0, -dir * shift);
    return FADES[Math.min(n, bg)] ? {n, x: 0, opacity: progress} : {n, x: dir * (1 - progress), opacity: 1};
  });

  // The pages are 568 points high but the lowest button ends at 519. They start at the top of the screen like the real
  // views; what a tall screen has left is below them, and a short one cuts off the bottom before anything is shrunk.
  const scale = Math.min(1, (height - inset) / 525);
  const pageHeight = height / scale;
  const top = inset / scale;
  const transition = animating ? `transform ${DURATION}ms ease-out, opacity ${DURATION}ms ease-out` : 'none';
  return (
    <div className="tutorial" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={() => { drag.current = null; settle(0); }}>
      <div className="tutorial-page" style={{height: rem(pageHeight), transform: `scale(${scale})`}}>
        {layers.sort((a, b) => Number(a.n !== bg) - Number(b.n !== bg)).map(l => (
          <div key={`b${l.n}`} className="tutorial-bg" style={{
            top: 0, height: rem(pageHeight), backgroundColor: l.n ? 'var(--gold)' : 'var(--dark)',
            transform: `translateX(${l.x * 100}%)`, opacity: l.opacity, transition,
          }}><i style={{
            height: rem(568 + top),
            // This picture ends in the middle of a row, which only makes sense at the edge of the screen.
            clipPath: l.n === 4 && pageHeight > 568 + top ? `inset(0 0 ${rem(21)} 0)` : undefined,
            borderImage: `url(/img/tutorial_background_${l.n}.png) 2 0 0 0 fill / ${rem(top + 1)} 0 0 0 / 0 stretch`,
          }} /></div>
        ))}
        <div className="tutorial-dim" style={{top: 0, height: rem(top)}} />
        <div className="tutorial-dim" style={{top: rem(568 + top), bottom: 0}} />
        {pages.map(p => (
          <img key={`o${p}`} className="tutorial-overlay" src={`/img/tutorial_overlay_${p}.png`} alt="" draggable={false}
            style={{top: rem(top), transform: `translateX(${(p - page + shift) * 100}%)`, transition}} />
        ))}
        <button className="tutorial-close" aria-label="Close tutorial" style={{top: rem(429 + top)}} onPointerDown={e => e.stopPropagation()} onClick={onClose} />
        <div className="tutorial-count" style={{top: rem(438 + top)}}>{page + 1} / {LAST + 1}</div>
      </div>
    </div>
  );
}
