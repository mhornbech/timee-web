import Dexie, {type Table} from 'dexie';
import type {InfoCacheEntry, Registration, State, Timer} from './model';

class TimeeDB extends Dexie {
  timers!: Table<Timer, string>;
  registrations!: Table<Registration, string>;
  infoCache!: Table<InfoCacheEntry, string>;
  constructor() {
    super('timee-local-v1');
    this.version(1).stores({
      timers: 'id,lastUseTime,createdAt',
      registrations: 'id,timerId,startTime,endTime,createdAt',
      infoCache: 'title,lastUse',
    });
    this.version(2).stores({timers: 'id', registrations: 'id,timerId'}).upgrade(tx =>
      tx.table('timers').toCollection().modify(t => {
        t.info = [t.title, t.subtitle].filter(Boolean);
        delete t.title;
        delete t.subtitle;
      }));
  }
}

export const db = new TimeeDB();

export async function loadState(): Promise<State> {
  const [timers, regs] = await Promise.all([db.timers.toArray(), db.registrations.toArray()]);
  return {timers, regs};
}

/** Writes the difference between two states. Unchanged records must keep their object identity. */
export async function commit(before: State, after: State) {
  await db.transaction('rw', db.timers, db.registrations, async () => {
    for (const [table, a, b] of [[db.timers, before.timers, after.timers], [db.registrations, before.regs, after.regs]] as [Table, {id: string}[], {id: string}[]][]) {
      const kept = new Set(b.map(x => x.id));
      const old = new Set(a);
      await table.bulkDelete(a.filter(x => !kept.has(x.id)).map(x => x.id));
      await table.bulkPut(b.filter(x => !old.has(x)));
    }
  });
}

export async function update(change: (state: State) => State) {
  await db.transaction('rw', db.timers, db.registrations, async () => {
    const before = await loadState();
    await commit(before, change(before));
  });
}

export async function rememberInfo(titles: string[]) {
  const now = Date.now();
  await db.infoCache.bulkPut(titles.map(title => ({title, lastUse: now})));
  const stale = await db.infoCache.orderBy('lastUse').reverse().offset(100).primaryKeys();
  await db.infoCache.bulkDelete(stale);
}
