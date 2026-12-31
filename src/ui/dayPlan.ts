import { useEffect, useState } from 'react';
import { addDays, fromIso, iso, today, todayIso } from '../../shared/dates';
import { isListed } from '../../shared/archive';
import type { Block, Page } from '../../shared/types';
import type { Workspace } from '../../shared/workspace';

// A tab may stay open overnight, including while the device is asleep.
export function useToday() {
  const [day, setDay] = useState(todayIso);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    const refresh = () => {
      clearTimeout(timer);
      setDay(todayIso());
      timer = setTimeout(refresh, Math.max(1000, +addDays(today(), 1) - Date.now() + 50));
    };
    refresh();
    document.addEventListener('visibilitychange', refresh);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', refresh);
    };
  }, []);
  return day;
}

/** The tutorial's sample tasks are there to practise on. Until someone edits one, it isn't part of their day. */
export const isExample = (b: Block) => b.seed === 'tutorial' && b.updatedAt === b.createdAt;

// @scheduled=@me intentionally spans *all* my days. Bind the exact page id, including imported ids.
export function todayQuery(day: string, journalId?: string) {
  const planned = journalId ? ' or @scheduled=$journalpage' : '';
  return {
    todayQ: `@todo not @canceled (@due <= ${day}${planned} or ((@important or @alert) and not @due))`,
    vars: journalId ? { journalpage: journalId } : undefined,
  };
}

export function inPlan(ws: Workspace, b: Block, pageId: string): boolean {
  return b.type === 'task' && b.status !== 'canceled' && !!b.scheduled?.includes(pageId) && isListed(ws.store.page(b.pageId));
}

// A deadline is already visible on its planned line. Preserve explicit [[links]] and tags,
// and leave the full set of backlinks available to queries, agents and other views.
export function journalReferences(ws: Workspace, page: Page) {
  return ws.backlinksTo(page).filter((b) => {
    if (!inPlan(ws, b, page.id)) return true;
    const refs = ws.store.refsOf(b.id);
    return refs && [...refs.pages, ...refs.tags].some(t => t.toLowerCase() === page.title.toLowerCase());
  });
}

export function changePlan(ws: Workspace, id: string, day: string, move: boolean) {
  const b = ws.store.block(id);
  const source = ws.store.journalPage(day, ws.principal);
  if (!source || !b || !inPlan(ws, b, source.id)) return false;
  ws.transact(() => {
    const plans = new Set(b.scheduled);
    plans.delete(source.id);
    if (move) plans.add(ws.journal(iso(addDays(fromIso(day), 1))).id);
    ws.updateBlock(id, { scheduled: [...plans] });
  });
  return true;
}
