export function TaskMeter({ done, total, label }: { done: number; total: number; label: string }) {
  // A segment per task while the gaps still fit. Longer lists use a continuous bar.
  return (
    <span className="task-meter" role="progressbar" aria-label={label} aria-valuetext={done + ' of ' + total + ' done'} title={label} aria-valuemin={0} aria-valuenow={done} aria-valuemax={total}>
      <span className="meter-track" style={{ '--segments': total <= 12 ? total : 1 } as React.CSSProperties}>
        <span style={{ width: (100 * done) / total + '%' }} />
      </span>
      <span>{done}/{total}</span>
    </span>
  );
}
