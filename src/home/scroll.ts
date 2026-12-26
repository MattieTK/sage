// All homepage motion follows the same native scroll container. Coalesce
// scroll, viewport and accessibility changes without cancelling user input.
export function watchScroll(node: Element, render: (viewport: DOMRect, reduced: boolean) => void) {
  const scroller = node.closest<HTMLElement>('.hm')!;
  const motion = matchMedia('(prefers-reduced-motion: reduce)');
  let frame = 0;
  const update = () => {
    frame = 0;
    render(scroller.getBoundingClientRect(), motion.matches);
  };
  const schedule = () => { if (!frame) frame = requestAnimationFrame(update); };
  const resize = new ResizeObserver(schedule);
  resize.observe(scroller);
  resize.observe(node);
  scroller.addEventListener('scroll', schedule, { passive: true });
  motion.addEventListener('change', schedule);
  update();
  return () => {
    resize.disconnect();
    cancelAnimationFrame(frame);
    scroller.removeEventListener('scroll', schedule);
    motion.removeEventListener('change', schedule);
  };
}
