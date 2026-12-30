// End-to-end test of every feature, driven by touch as on a phone.
// Usage: npm run test:e2e  [-- --url=http://localhost:4173/ --shots=dir --only=chromium-phone]
import {chromium, webkit} from 'playwright';
import {existsSync, mkdirSync, readFileSync} from 'node:fs';

const arg = name => process.argv.find(a => a.startsWith(`--${name}=`))?.split('=').slice(1).join('=');
const URL_ = arg('url') ?? 'http://localhost:5173/';
const SHOTS = arg('shots');
if (SHOTS) mkdirSync(SHOTS, {recursive: true});
const T0 = new Date(2012, 9, 16, 14, 0, 0);

const TARGETS = [
  {name: 'chromium-phone', engine: chromium, width: 390, height: 797},
  {name: 'chromium-short', engine: chromium, width: 375, height: 553},
  {name: 'chromium-tall', engine: chromium, width: 412, height: 892},
  {name: 'webkit-phone', engine: webkit, width: 390, height: 797},
  {name: 'webkit-safari', engine: webkit, width: 390, height: 664},
].filter(t => !arg('only') || t.name.includes(arg('only')));

async function run(target) {
  const {name, engine, width, height} = target;
  let passed = 0, failed = 0;
  const executablePath = engine === chromium && existsSync('/usr/bin/chromium') ? '/usr/bin/chromium' : undefined;
  const browser = await engine.launch({executablePath});

  /** A fresh app with its own database. */
  async function start({tutorial = false} = {}, failures) {
    const context = await browser.newContext({viewport: {width, height}, deviceScaleFactor: 2, isMobile: true, hasTouch: true, acceptDownloads: true, serviceWorkers: 'block'});
    const page = await context.newPage();
    page.setDefaultTimeout(4000);
    page.on('pageerror', e => failures.push(`page error: ${e.message}`));
    page.on('console', m => { if (m.type() === 'error') failures.push(`console: ${m.text()}`); });
    await page.clock.install({time: T0});
    if (!tutorial) await page.addInitScript(() => localStorage.setItem('timee_tutorial_v2', '1'));
    await page.goto(URL_);
    await page.waitForSelector('.main');
    const cdp = engine === chromium ? await context.newCDPSession(page) : null;
    /** Without an argument: until no screen is sliding any more. */
    const settle = async ms => {
      if (ms) return page.waitForTimeout(ms);
      for (let i = 0, still = 0; i < 80 && still < 4; i++) {
        await page.waitForTimeout(35);
        still = await page.evaluate(() => document.getAnimations().some(x => x.playState === 'running' && x.effect.target.matches('.sheet, .main-wrap'))) ? 0 : still + 1;
      }
    };
    const a = {
      page, settle, context,
      tap: async (sel, opts = {}) => { await page.locator(sel).filter({visible: true}).last().tap(opts); await settle(); await a.sane(sel); },
      label: l => a.tap(`[aria-label="${l}"]`),
      /** Finger drag. Playwright has no touch drag in WebKit, so the events are created by hand there. */
      drag: async (x, y, dx, dy) => {
        const n = 12;
        if (cdp) {
          const send = (type, p) => cdp.send('Input.dispatchTouchEvent', {type, touchPoints: p});
          await send('touchStart', [{x, y}]);
          for (let i = 1; i <= n; i++) { await send('touchMove', [{x: x + dx * i / n, y: y + dy * i / n}]); await page.waitForTimeout(12); }
          await send('touchEnd', []);
        } else {
          await page.evaluate(async ([x, y, dx, dy, n]) => {
            const el = document.elementFromPoint(x, y);
            const fire = (type, X, Y) => {
              const pointer = {touchstart: 'pointerdown', touchmove: 'pointermove', touchend: 'pointerup'}[type];
              el.dispatchEvent(new PointerEvent(pointer, {bubbles: true, cancelable: true, clientX: X, clientY: Y, pointerId: 1, pointerType: 'touch', isPrimary: true}));
              const e = new Event(type, {bubbles: true, cancelable: true});
              Object.defineProperty(e, 'touches', {value: type === 'touchend' ? [] : [{clientX: X, clientY: Y, identifier: 1, target: el}]});
              el.dispatchEvent(e);
            };
            Element.prototype.setPointerCapture = () => {};
            fire('touchstart', x, y);
            for (let i = 1; i <= n; i++) { fire('touchmove', x + dx * i / n, y + dy * i / n); await new Promise(r => setTimeout(r, 12)); }
            fire('touchend', x + dx, y + dy);
          }, [x, y, dx, dy, n]);
        }
        await settle(350);
        await settle();
        await a.sane('drag');
      },
      swipe: async sel => { const b = await page.locator(sel).last().boundingBox(); await a.drag(b.x + b.width * .6, b.y + b.height / 2, -120, 0); },
      type: async text => { await page.keyboard.type(text); await settle(150); },
      title: () => page.evaluate(() => [...document.querySelectorAll('.sheet h1')].pop()?.textContent ?? null),
      text: sel => page.locator(sel).last().innerText(),
      texts: sel => page.locator(sel).allInnerTexts(),
      active: () => a.text('.display-text b'),
      list: () => a.texts('.timers .cell > b'),
      time: () => a.text('.big-time'),
      add: async (...info) => {
        await a.tap(await page.locator('.display.empty').count() ? '.display.empty' : '.main > [aria-label=Options]');
        if (await a.title() === 'Options') await a.tap('.option:has-text("Add Timer")');
        for (let i = 0; i < info.length; i++) { if (i) await a.label('Add info'); await a.type(info[i]); }
        await a.label('Done');
        if (await a.title() === 'Options') await a.label('Back');
      },
      /** Puts n timers in the database, Timer n on the dial. */
      seed: async n => {
        await page.evaluate(async n => {
          const db = await new Promise(r => { const q = indexedDB.open('timee-local-v1'); q.onsuccess = () => r(q.result); });
          const tx = db.transaction('timers', 'readwrite');
          for (let i = 1; i <= n; i++) tx.objectStore('timers').put({id: `t${i}`, info: [`Timer ${i}`], lastResetTime: null, summaryType: 'current', lastUseTime: i, createdAt: i});
          await new Promise(r => { tx.oncomplete = r; });
          db.close();
        }, n);
        await page.reload(); await page.waitForSelector('.big-time'); await settle();
      },
      forward: async ms => { await page.clock.fastForward(ms); await settle(200); },
      shot: async n => { if (SHOTS) await page.screenshot({path: `${SHOTS}/${name}-${n}.png`}); },
      /** After every step the page must sit where it should: nothing but the lists may have scrolled. */
      sane: async after => {
        const bad = await page.evaluate(() => {
          const out = [];
          if (scrollY || scrollX) out.push(`window scrolled ${scrollX},${scrollY}`);
          for (const e of document.querySelectorAll('body, body *')) if ((e.scrollTop || e.scrollLeft) && !e.matches('.table, .timers, .picker-col, input')) out.push(`${e.className || e.tagName} scrolled ${e.scrollTop}`);
          for (const e of document.querySelectorAll('.sheet:not(.closing) > .topbar')) if (Math.abs(e.getBoundingClientRect().top) > 1) out.push(`topbar at ${e.getBoundingClientRect().top}`);
          for (const e of document.querySelectorAll('img')) if (e.complete && !e.naturalWidth) out.push(`broken image ${e.src}`);
          return out;
        });
        if (bad.length) failures.push(`after ${after}: ${bad.join('; ')}`);
      },
    };
    return a;
  }

  const eq = (got, want, what) => { if (JSON.stringify(got) !== JSON.stringify(want)) throw new Error(`${what}: got ${JSON.stringify(got)}, expected ${JSON.stringify(want)}`); };
  const ok = (v, what) => { if (!v) throw new Error(what); };
  const queue = [];
  const test = (title, body, opts) => { queue.push([title, body, opts]); };
  async function runTest(title, body, opts) {
    const failures = [];
    const a = await start(opts, failures);
    try { await body(a); } catch (e) { failures.push(e.message.split('\n').slice(0, 6).join(' ')); await a.shot('FAIL-' + title.replace(/\W+/g, '-')); }
    await a.context.close();
    if (failures.length) console.log(`  FAIL ${name}: ${title}\n       ${failures.join('\n       ')}`);
    else passed++;
    failed += Number(failures.length > 0);
  }

  test('tutorial: swipe through all pages, back, close, stays closed', async a => {
    const count = () => a.text('.tutorial-count');
    eq(await count(), '1 / 13', 'first page');
    await a.shot('tutorial-1');
    await a.drag(width * .1, height / 2, width * .7, 0);
    eq(await count(), '1 / 13', 'cannot swipe before the first page');
    for (let i = 2; i <= 13; i++) {
      await a.drag(width * .9, height / 2, -width * .7, 0);
      eq(await count(), `${i} / 13`, 'next page');
      await a.shot(`tutorial-${i}`);
      const outside = await a.page.evaluate(() => { const c = document.querySelector('.tutorial-close').getBoundingClientRect(); return c.bottom > innerHeight; });
      ok(!outside, 'close button is on screen');
    }
    await a.drag(width * .9, height / 2, -width * .7, 0);
    eq(await count(), '13 / 13', 'cannot swipe past the last page');
    await a.drag(width * .1, height / 2, width * .7, 0);
    eq(await count(), '12 / 13', 'swipe back');
    await a.label('Close tutorial');
    eq(await a.page.locator('.tutorial').count(), 0, 'closed');
    await a.page.reload(); await a.settle();
    eq(await a.page.locator('.tutorial').count(), 0, 'closed after reload');
    await a.label('Options');
    await a.tap('.option:has-text("Tutorial")');
    eq(await count(), '1 / 13', 'reopened from Options');
    await a.label('Close tutorial');
    eq(await a.title(), 'Options', 'back at Options');
  }, {tutorial: true});

  test('tutorial p2: add a timer with several info lines', async a => {
    await a.shot('empty');
    await a.tap('.display.empty');
    eq(await a.title(), 'Add Timer', 'opens');
    ok(await a.page.locator('[aria-label=Done]').isDisabled(), 'Done disabled without info');
    eq(await a.page.evaluate(() => document.activeElement.tagName), 'INPUT', 'field has focus');
    await a.type('One'); await a.label('Add info'); await a.type('Two'); await a.label('Add info'); await a.type('Three');
    await a.label('Done');
    eq([await a.active(), await a.text('.display-text .subtitle')], ['One', 'Two'], 'first two lines on main screen');
    await a.tap('.main > [aria-label^=Details]');
    eq(await a.page.$$eval('.field input', e => e.map(i => i.value)), ['One', 'Two', 'Three'], 'all lines kept in order');
    await a.label('Cancel');
    await a.tap('.add-timer'); await a.type('Dropped'); await a.label('Cancel');
    eq(await a.page.locator('.timers').count(), 0, 'Cancel adds nothing');
    await a.tap('.add-timer'); await a.type('One'); await a.label('Add info'); await a.type('Two'); await a.label('Add info'); await a.type('Three'); await a.label('Done');
    ok((await a.text('.alert')).includes('same set of info'), 'duplicate is refused');
    await a.shot('alert');
    await a.tap('.alert button');
    eq(await a.title(), 'Add Timer', 'stays open');
  });

  test('tutorial p3: tap to start and stop; the wheel turns; time counts; survives reload', async a => {
    await a.add('Alpha', 'x'); await a.add('Beta', 'y');
    eq([await a.active(), await a.list()], ['Beta', ['Alpha']], 'newest is on the dial');
    const angle = () => a.page.$eval('.wheel', e => +/-?[\d.]+/.exec(e.style.transform)[0]);
    const before = await angle();
    await a.tap('.display');
    ok(await a.page.locator('[aria-label="Stop Beta"]').count(), 'running');
    await a.settle(2200);
    ok(await angle() >= before + 12, 'wheel turns while running');
    await a.forward(65 * 60000);
    eq(await a.time(), '1:05', 'time counts');
    await a.page.reload(); await a.settle();
    eq(await a.time(), '1:05', 'still running after reload');
    await a.tap('.timers .cell');
    eq([await a.active(), await a.list()], ['Alpha', ['Beta']], 'tapping a row switches timer');
    await a.forward(30 * 60000);
    eq([await a.time(), await a.text('.timers .time')], ['0:30', '1:05'], 'only the new one counts');
    await a.tap('.display');
    const stopped = await angle();
    await a.forward(10 * 60000); await a.settle(1500);
    eq([await a.time(), await angle()], ['0:30', stopped], 'stopped');
    await a.shot('two-timers');
  });

  test('tutorial p4: details from dial and row', async a => {
    await a.add('Alpha'); await a.add('Beta');
    await a.tap('.main > [aria-label="Details for Beta"]');
    eq(await a.page.inputValue('.field input'), 'Beta', 'dial'); await a.label('Cancel');
    await a.tap('.timers [aria-label="Details for Alpha"]');
    eq(await a.page.inputValue('.field input'), 'Alpha', 'row'); await a.label('Cancel');
    eq(await a.active(), 'Beta', 'opening details starts nothing');
    ok(await a.page.locator('[aria-label="Start Beta"]').count(), 'not running');
  });

  test('tutorial p5: swipe to delete on dial and row', async a => {
    for (const t of ['Alpha', 'Beta', 'Gamma']) await a.add(t);
    await a.swipe('.timers .cell:first-child');
    eq(await a.page.locator('.timers .delete.shown').count(), 1, 'row shows Delete');
    await a.shot('row-delete');
    await a.tap('.timers .cell:last-child');
    eq([await a.page.locator('.delete.shown').count(), await a.active()], [0, 'Gamma'], 'tap elsewhere only hides it');
    await a.swipe('.timers .cell:first-child'); await a.tap('.timers .delete.shown');
    await a.tap('.alert button:has-text("Cancel")');
    eq(await a.list(), ['Beta', 'Alpha'], 'cancel keeps it');
    await a.swipe('.timers .cell:first-child'); await a.tap('.timers .delete.shown'); await a.tap('.alert .blue');
    eq(await a.list(), ['Alpha'], 'row deleted');
    await a.swipe('.display');
    ok(await a.page.locator('[aria-label="Start Gamma"]').count(), 'swipe does not start the timer');
    await a.shot('dial-delete');
    await a.tap('.display-delete .delete.shown'); await a.tap('.alert .blue');
    eq([await a.active(), await a.page.locator('.timers').count()], ['Alpha', 0], 'dial deleted, next takes over');
    await a.swipe('.display'); await a.tap('.display-delete .delete.shown'); await a.tap('.alert .blue');
    ok(await a.page.locator('.display.empty').count(), 'empty again');
  });

  test('tutorial p6: pull down anywhere to add a timer, with any number of timers', async a => {
    const pull = async (what, y, dy = 150) => {
      await a.drag(width / 2, y, 0, dy);
      eq(await a.title(), 'Add Timer', `pull on ${what}`);
      eq(await a.page.evaluate(() => document.activeElement.tagName), 'INPUT', 'field has focus');
      await a.label('Cancel');
      eq(await a.title(), null, 'closed');
    };
    await pull('empty screen', height * .75, 130);
    for (const i of [1, 2, 4, 12]) {
      await a.seed(i);
      await pull(`dial with ${i}`, height * .3);
      await pull(`background with ${i}`, 25);
      const list = await a.page.locator('.timers').boundingBox().catch(() => null);
      if (i > 1 && list) await pull(`list with ${i}`, list.y + 20, 120);
    }
    eq([await a.active(), (await a.list())[0]], ['Timer 12', 'Timer 11'], 'pulling started nothing');
    const list = await a.page.locator('.timers').boundingBox();
    await a.drag(width / 2, list.y + 20, 0, 25);
    eq(await a.title(), null, 'a short pull does nothing');
    if (engine === chromium) await a.drag(width / 2, height - 20, 0, -200);
    else await a.page.$eval('.timers', e => { e.scrollTop = 200; });
    await a.settle(900);
    const top = await a.page.$eval('.timers', e => [e.scrollTop, e.firstElementChild.getBoundingClientRect().height]);
    ok(top[0] > 0, 'list scrolls');
    ok(Math.abs(top[0] / top[1] - Math.round(top[0] / top[1])) < .05, `list rests on a whole row (${top})`);
    await a.drag(width / 2, list.y + 20, 0, 40);
    eq(await a.title(), null, 'scrolling back up does not add');
  });

  test('a new timer is visible at once, also when the list was scrolled and a timer runs', async a => {
    await a.seed(11); await a.add('Timer 12');
    await a.tap('.display');
    const scroll = async () => { await a.page.$eval('.timers', e => { e.scrollTop = 9999; }); await a.settle(700); };
    await scroll();
    await a.add('New');
    const first = () => a.page.$eval('.timers', e => [e.scrollTop, e.querySelector('b').textContent]);
    eq(await first(), [0, 'New'], 'at the top');
    await scroll();
    const last = await a.page.locator('.timers .cell').last().boundingBox();
    ok(last.y + last.height <= height + 1, 'last row can be scrolled fully into view');
    await a.tap('.timers .cell:last-child');
    eq([await a.active(), ...await first()], ['Timer 1', 0, 'Timer 12'], 'selecting the last row goes to the top');
    await a.settle(800);
    eq((await first())[0], 0, 'and stays there');
    await a.shot('many');
  });

  /** A timer with three registrations of today and yesterday. */
  const withRegs = async a => {
    await a.add('Alpha', 'Design');
    await a.tap('.main > [aria-label^=Details]');
    await a.page.evaluate(() => 0);
    await a.label('Add registration'); await a.label('Note'); await a.type('hello'); await a.label('Done');
    await a.label('Done');
  };
  /** Turns a wheel like a finger would leave it: scrolled to a value. */
  const turn = async (a, label, by) => {
    await a.page.$eval(`.picker-col[aria-label=${label}]`, (e, by) => { e.scrollTop += by * e.firstElementChild.getBoundingClientRect().height; }, by);
    await a.settle(400);
  };
  const regRows = a => a.page.$$eval('.sheet:last-of-type .cell.small.tappable > b, .cell.small.tappable > b', e => [...new Set(e)].map(b => b.textContent));

  test('tutorial p7-8: edit info and registrations, note, time wheels, overlap', async a => {
    await withRegs(a);
    eq(await a.time(), '1:00', 'one hour registered');
    await a.tap('.main > [aria-label^=Details]');
    eq(await regRows(a), ['13:00 – 14:00'], 'registration listed');
    ok(await a.page.locator('.cell .note').count(), 'note icon');
    await a.shot('timer');
    await a.tap('.cell.small.tappable');
    eq(await a.page.inputValue('.note-input'), 'hello', 'note kept');
    await a.shot('registration');
    await turn(a, 'Hour', -2);
    eq(await a.texts('.time.wide'), ['11:00', '14:00'], 'start time turned');
    await a.tap('.cell:has-text("Ends")'); await turn(a, 'Minute', 30);
    eq(await a.texts('.time.wide'), ['11:00', '14:30'], 'end time turned');
    await turn(a, 'Hour', -5);
    ok(await a.page.locator('.sheet .sheet [aria-label=Done]').isDisabled(), 'end before start cannot be saved');
    await turn(a, 'Hour', 3); await a.label('Done');
    eq(await regRows(a), ['11:00 – 12:30'], 'edited');
    await a.label('Add registration'); await turn(a, 'Day', -1); await a.tap('.cell:has-text("Ends")'); await turn(a, 'Day', -1); await a.label('Done');
    eq(await a.texts('.section em'), ['INFO', 'REGISTRATIONS', '16 OCTOBER 2012', '15 OCTOBER 2012'], 'grouped by day');
    await a.label('Add registration'); await turn(a, 'Hour', -3); await a.label('Done');
    ok((await a.text('.alert')).includes('1 overlapping'), 'overlap warning');
    await a.tap('.alert button:has-text("Cancel")'); await a.label('Cancel');
    await a.page.locator('.field input').first().tap(); await a.settle(); await a.label('Clear'); await a.type('Renamed'); await a.page.keyboard.press('Enter'); await a.settle();
    await a.label('Done');
    eq([await a.active(), await a.time()], ['Renamed', '2:30'], 'saved');
    await a.tap('.main > [aria-label^=Details]'); await a.swipe('.cell.small.tappable'); await a.tap('.delete.shown'); await a.label('Cancel');
    eq(await a.time(), '2:30', 'Cancel undoes a deleted registration');
  });

  test('tutorial p9: total or current time, and reset', async a => {
    await withRegs(a);
    await a.tap('.main > [aria-label^=Details]');
    await a.label('Reset current');
    eq(await a.texts('.cell.small:not(.tappable) > .time'), ['1:00', '0:00'], 'reset');
    await a.label('Done');
    eq(await a.time(), '0:00', 'current on main');
    await a.tap('.main > [aria-label^=Details]'); await a.tap('.cell:has-text("Total")'); await a.label('Done');
    eq(await a.time(), '1:00', 'total on main');
  });

  test('tutorial p10: swipe to delete info and registration', async a => {
    await withRegs(a);
    await a.tap('.main > [aria-label^=Details]');
    await a.drag(width * .6, (await a.page.locator('.cell:has(.field)').last().boundingBox()).y + 25, -120, 0);
    await a.shot('info-delete');
    await a.tap('.delete.shown');
    eq(await a.page.$$eval('.field input', e => e.map(i => i.value)), ['Alpha'], 'info deleted');
    await a.swipe('.cell.small.tappable'); await a.tap('.delete.shown');
    eq(await regRows(a), [], 'registration deleted');
    await a.label('Done');
    eq([await a.time(), await a.text('.display-text .subtitle')], ['0:00', ''], 'saved');
  });

  test('info suggestions', async a => {
    await a.add('Development', 'Design');
    await a.tap('.add-timer'); await a.type('dev');
    eq(await a.text('.ghost button'), 'elopment', 'completes earlier info');
    await a.tap('.ghost button');
    eq(await a.page.inputValue('.field input'), 'Development', 'accepted');
  });

  const seeded = async a => {
    await a.page.evaluate(async () => {
      const db = await new Promise((r, j) => { const q = indexedDB.open('timee-local-v1'); q.onsuccess = () => r(q.result); q.onerror = j; });
      const tx = db.transaction(['timers', 'registrations'], 'readwrite');
      const d = (day, h, m = 0) => new Date(2012, 9, day, h, m).getTime();
      [['Alpha', 'Design'], ['Beta', 'Test'], ['Gamma', 'Døgn;"x"']].forEach((info, i) => tx.objectStore('timers').put({id: `t${i}`, info, lastResetTime: null, summaryType: 'current', lastUseTime: d(16, 12) - i, createdAt: 0}));
      [[0, 16, 8, 10, 'alpha note'], [0, 15, 9, 10, ''], [1, 15, 11, 12, 'meeting'], [2, 14, 8, 9, 'æble']].forEach(([t, day, h, e, note], i) => tx.objectStore('registrations').put({id: `r${i}`, timerId: `t${t}`, startTime: d(day, h), endTime: d(day, e), note}));
      await new Promise(r => { tx.oncomplete = r; });
      db.close();
    });
    await a.page.reload(); await a.settle();
  };
  const option = async (a, text) => { await a.label('Options'); await a.tap(`.option:has-text("${text}")`); };

  test('tutorial p11-12: registrations, expand, search, details', async a => {
    await seeded(a); await option(a, 'Registrations');
    eq(await a.texts('.section em'), ['16 OCTOBER 2012', '15 OCTOBER 2012', '14 OCTOBER 2012'], 'days');
    await a.tap('.sheet .sheet .cell:has-text("Beta")');
    eq((await a.text('.subcell')).replace(/\s+/g, ''), '11:00–12:001:00', 'expanded');
    await a.shot('registrations');
    await a.tap('.sheet .sheet .cell:has-text("Beta")');
    eq(await a.page.locator('.subcell').count(), 0, 'collapsed');
    await a.tap('.search input'); await a.type('MEET');
    eq(await a.texts('.sheet .sheet .cell > b'), ['Beta'], 'search in notes');
    await a.label('Clear search'); await a.tap('.search input'); await a.type('design');
    eq(await a.texts('.sheet .sheet .cell > b'), ['Alpha', 'Alpha'], 'search in info');
    await a.type('zzz'); eq(await a.text('.no-results'), 'No results', 'nothing found');
    await a.label('Clear search'); eq(await a.page.locator('.sheet .sheet .cell').count(), 4, 'cleared');
    await a.page.locator('[aria-label="Details for Alpha"]').last().tap(); await a.settle(); await a.sane('details of a day');
    eq(await a.title(), 'Timer', 'details');
    await a.label('Cancel'); await a.label('Back'); await a.label('Back');
    eq(await a.title(), null, 'back at main');
  });

  test('tutorial p13: export selected timers and days', async a => {
    await seeded(a); await option(a, 'Export Data');
    eq(await a.texts('.section em'), ['DAYS (ALL)', 'TIMERS (ALL)'], 'all selected');
    const download = async () => {
      await a.label('Done'); eq(await a.title(), 'Target', 'target');
      const [d] = await Promise.all([a.page.waitForEvent('download'), a.tap('.option:has-text("Download")')]);
      eq(await a.title(), 'Options', 'returns to Options');
      return {name: d.suggestedFilename(), csv: readFileSync(await d.path(), 'utf8')};
    };
    const all = await download();
    ok(/^Timee Data Export 2012-10-16 \d{4}\.csv$/.test(all.name), `file name ${all.name}`);
    eq(all.csv.split('\n'), ['\ufeffStarts;Ends;Duration;Info;Note', '2012-10-16 08:00;2012-10-16 10:00;120;Alpha,Design;alpha note', '2012-10-15 11:00;2012-10-15 12:00;60;Beta,Test;meeting',
      '2012-10-15 09:00;2012-10-15 10:00;60;Alpha,Design;', '2012-10-14 08:00;2012-10-14 09:00;60;"Gamma,Døgn;""x""";æble'], 'file contents');
    await a.tap('.option:has-text("Export Data")');
    await a.tap('.sheet .sheet .cell:has-text("Alpha")');
    eq(await a.texts('.section em'), ['DAYS (ALL)', 'TIMERS (1)'], 'one timer');
    await a.tap('.cell:has-text("From")'); await a.shot('export'); await turn(a, 'Day', 2);
    eq(await a.texts('.section em'), ['DAYS (1)', 'TIMERS (1)'], 'one day');
    eq((await download()).csv.split('\n').length, 2, 'only one registration');
  });

  test('delete data', async a => {
    await seeded(a); await option(a, 'Delete Data');
    await a.tap('.sheet .sheet .cell:has-text("Beta")'); await a.label('Done');
    ok((await a.text('.alert')).includes('no remaining registrations'), 'asks about emptied timers');
    await a.tap('.alert button:has-text("No")'); await a.label('Back');
    eq([await a.active(), await a.list()], ['Alpha', ['Beta', 'Gamma']], 'No keeps the timer');
    eq((await a.texts('.timers .time'))[0], '0:00', 'its data is gone');
    await option(a, 'Delete Data');
    await a.tap('.cell:has-text("From")'); await turn(a, 'Day', 2); await a.label('Done');
    eq([await a.title(), await a.page.locator('.alert').count()], ['Delete Data', 1], 'asks about Beta, which was already empty');
    await a.tap('.alert button:has-text("No")');
    await a.label('Back');
    eq(await a.time(), '1:00', 'only the chosen day is deleted');
    await option(a, 'Delete Data'); await a.label('Done'); await a.tap('.alert .blue'); await a.label('Back');
    ok(await a.page.locator('.display.empty').count(), 'everything deleted');
  });

  test('empty states in Options', async a => {
    await a.label('Options'); await a.shot('options');
    for (const o of ['Registrations', 'Export Data', 'Delete Data']) {
      await a.tap(`.option:has-text("${o}")`);
      ok((await a.text('.alert')).includes('There'), `${o} explains it is empty`);
      await a.tap('.alert button');
    }
  });

  test('info screen flips in and out', async a => {
    await a.label('About'); await a.settle(400);
    ok((await a.text('.info')).includes('Version'), 'open'); await a.shot('info');
    await a.tap('.info'); await a.settle(400);
    eq(await a.page.locator('.info').count(), 0, 'closed');
    await a.label('Options'); eq(await a.title(), 'Options', 'main screen usable again');
  });

  test('landscape shows the dial and can start and stop', async a => {
    await a.add('Alpha', 'Design');
    await a.page.setViewportSize({width: 844, height: 390}); await a.settle();
    ok(await a.page.locator('.landscape').count(), 'landscape view'); await a.shot('landscape');
    await a.tap('.display'); ok(await a.page.locator('[aria-label=Stop]').count(), 'started');
    await a.tap('.display');
    await a.page.setViewportSize({width, height}); await a.settle();
    eq([await a.active(), await a.page.locator('.landscape').count()], ['Alpha', 0], 'back to portrait');
  });

  test('running past midnight is split into days', async a => {
    await a.add('Alpha'); await a.tap('.display'); await a.forward(11 * 3600000); await a.tap('.display');
    eq(await a.time(), '11:00', 'whole time');
    await a.tap('.main > [aria-label^=Details]');
    eq(await regRows(a), ['00:00 – 01:00', '14:00 – 00:00'], 'two days');
  });

  test('quick taps: opening again right after closing', async a => {
    await a.add('Alpha');
    for (const gap of [50, 200, 350]) {
      await a.page.locator('.add-timer').tap(); await a.settle(450);
      await a.page.locator('[aria-label=Cancel]').tap(); await a.page.waitForTimeout(gap);
      await a.page.locator('.add-timer').tap(); await a.settle(500);
      eq(await a.title(), 'Add Timer', `opened ${gap} ms after closing`);
      await a.label('Cancel');
    }
    await a.page.locator('.display').dblclick({force: true}).catch(() => {}); await a.settle();
    eq(await a.active(), 'Alpha', 'still fine');
  });

  await Promise.all(Array.from({length: +(arg('jobs') ?? 2)}, async () => { while (queue.length) await runTest(...queue.shift()); }));
  await browser.close();
  console.log(`${failed ? 'FAIL' : 'ok'}  ${name} ${width}x${height}: ${passed} passed, ${failed} failed`);
  return failed;
}

const results = await Promise.all(TARGETS.map(run));
process.exit(results.some(Boolean) ? 1 : 0);
