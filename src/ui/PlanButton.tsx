import { todayIso } from '../../shared/dates';
import { app } from '../client/app';
import { changePlan } from './dayPlan';
import { openMenu } from './Menu';

export function PlanButton({ id, day, compact }: { id: string; day: string; compact?: boolean }) {
  const change = (move: boolean) => {
    if (app.readOnly.get() || day !== todayIso()) return;
    if (changePlan(app.ws, id, day, move))
      app.toast({ title: move ? 'Plan moved to tomorrow' : 'Removed from today’s plan', ttl: 2000 });
  };
  return (
    <button className={compact ? 'icon-btn' : 'bare-btn planned'} aria-haspopup="menu" aria-label="Planned for today" title="Change today’s plan"
      onClick={(e) => openMenu(e.currentTarget.getBoundingClientRect(), [
        { id: 'move', label: 'Move plan to tomorrow', icon: 'ti-calendar-share', run: () => change(true) },
        { id: 'remove', label: 'Remove from today’s plan', icon: 'ti-calendar-minus', run: () => change(false) },
      ], { target: e.currentTarget })}>
      {compact ? <i aria-hidden="true" className="ti ti-dots" /> : <><i aria-hidden="true" className="ti ti-sun" /> Planned <i aria-hidden="true" className="ti ti-chevron-down" /></>}
    </button>
  );
}
