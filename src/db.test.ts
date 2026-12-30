import 'fake-indexeddb/auto';
import Dexie from 'dexie';
import {expect, it} from 'vitest';
import {db, loadState, update} from './db';
import {startTimer} from './model';

it('upgrades title and subtitle to info lines, then persists changes', async () => {
  const old = new Dexie('timee-local-v1');
  old.version(1).stores({timers: 'id,lastUseTime,createdAt', registrations: 'id,timerId,startTime,endTime,createdAt', infoCache: 'title,lastUse'});
  await old.table('timers').bulkAdd([{id: '1', title: 'A', subtitle: 'B', lastUseTime: 1}, {id: '2', title: 'C', subtitle: '', lastUseTime: 2}]);
  old.close();

  expect((await loadState()).timers.map(t => t.info)).toEqual([['A', 'B'], ['C']]);
  await update(s => startTimer(s, '2', 1000));
  await update(s => startTimer(s, '1', 200000));
  expect(await db.registrations.where('timerId').equals('2').toArray()).toMatchObject([{startTime: 1000, endTime: 200000}]);
  expect((await loadState()).regs.length).toBe(2);
});
