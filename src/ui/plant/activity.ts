import { useEffect } from 'react';
import { addDays, today, todayIso } from '../../../shared/dates';
import { app } from '../../client/app';
import { Observable, useObservable } from '../../client/observable';
import { contributions, dailyLimit, earned, seed, tend, type Plant, type Activity } from './growth';

export const garden = new Observable<{ plant: Plant; day: string; replant: () => void } | null>(null);

// Runs across views. Save only the small growth record, in this user's
// local replica. No workspace writes, undo entries or analytics events.
export function usePlantActivity(enabled: boolean) {
  const store = app.store;
  const db = app.db;
  const user = useObservable(app.sync, (s) => s.you?.id) ?? app.me.id;
  useEffect(() => {
    if (!enabled || !db) return;
    const key = 'journal-plant.v1.' + user;
    let plant: Plant | undefined;
    let disposed = false;
    const pending: { day: string; activity: Activity }[] = [];
    function publish() {
      if (plant) garden.set({ plant, day: todayIso(), replant: () => record({ writing: true }) });
    }
    function record(activity: Activity, day = todayIso()) {
      if (!plant) {
        pending.push({ day, activity });
        return;
      }
      const next = tend(plant, day, activity);
      if (next === plant) return;
      plant = next;
      publish();
      // An unavailable replica must never interrupt typing.
      void db.setMeta(key, next).catch(() => {});
    }
    void db
      .getMeta<Plant>(key)
      .catch(() => undefined)
      .then((saved) => {
        if (disposed) return;
        plant = saved ?? seed;
        for (const event of pending) record(event.activity, event.day);
        pending.length = 0;
        publish();
      });

    const unsubscribe = store.subscribe((change) => {
      const day = todayIso();
      if (plant?.last === day && earned(plant) === dailyLimit) return;
      const activity = contributions(store, change, user, day);
      if (activity) record(activity, day);
    });
    // Reading counts too. Loading the app in a background tab, hovering
    // over the plant and scrolling to a new day by timer do not.
    const visit = (e: Event) => {
      if (!(e.target instanceof Element) || !e.target.closest('.panel-scroll,.sidebar-scroll')) return;
      if (plant?.last !== todayIso()) record({});
    };
    document.addEventListener('pointerdown', visit, true);
    document.addEventListener('keydown', visit, true);

    let timer: ReturnType<typeof setTimeout>;
    function midnight() {
      clearTimeout(timer);
      if (garden.get()?.day !== todayIso()) publish();
      timer = setTimeout(midnight, Math.max(1000, +addDays(today(), 1) - Date.now() + 50));
    }
    midnight();
    document.addEventListener('visibilitychange', midnight);
    return () => {
      disposed = true;
      unsubscribe();
      clearTimeout(timer);
      document.removeEventListener('pointerdown', visit, true);
      document.removeEventListener('keydown', visit, true);
      document.removeEventListener('visibilitychange', midnight);
      garden.set(null);
    };
  }, [enabled, store, db, user]);
}
