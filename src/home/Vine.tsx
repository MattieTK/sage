import { useLayoutEffect, useRef, useState } from 'react';
import { watchScroll } from './scroll';

// Each joint is a place to put out a shoot. The time coordinate gives a long
// horizontal branch more scrolling distance than its small change in height.
interface Joint {
  x: number;
  y: number;
  at: number;
  curve: string;
  size: number;
  angle: number;
}

export function trace(width: number, start: number, crossings: number[], end: number) {
  const edge = Math.max(width * .021, (width - 1240) / 4);
  const scale = Math.min(1, width / 950);
  const joints: Joint[] = [];
  function to(x: number, y: number, at: number, controls: string, size = 0, angle = 0) {
    const prev = joints.at(-1);
    const curve = prev ? `M${prev.x} ${prev.y} C${controls} ${x} ${y}` : '';
    joints.push({ x, y, at, curve, size, angle });
  }
  // A root emerges from the foothills, well away from the chapter controls.
  to(width * .19, start - 11, start - 65, '', Math.min(1, width / 1160), 0);
  to(edge, start + 146, start + 146, `${width * .18} ${start + 60} ${edge} ${start + 26}`, Math.min(.65, edge / 80), -26);
  let side = 1;
  for (const boundary of [...crossings, end]) {
    const left = (x: number) => side === 1 ? x : width - x;
    const last = joints.at(-1)!;
    const finish = boundary === end;
    const bottom = boundary - (finish ? 90 : 122);
    const until = boundary - (finish ? 120 : 190);
    const count = Math.max(1, Math.round((bottom - last.y) / 218));
    const dy = (bottom - last.y) / count;
    for (let i = 1; i <= count; i++) {
      const y = last.y + dy * i;
      const bend = Math.min(edge * .84, 46) * (i % 2 ? 1 : -1);
      const controls = `${left(edge + bend)} ${y - dy * .64} ${left(edge - bend * .7)} ${y - dy * .38}`;
      const room = Math.min(1, edge / (boundary === crossings[0] ? 76 : 52));
      to(left(edge), y, last.at + (until - last.at) * i / count, controls,
        room * (i % 3 ? .76 : 1), side * (i % 2 ? -22 : 16));
    }
    if (finish) {
      to(left(width * .19), end - 35, end - 42,
        `${left(edge)} ${end - 12} ${left(width * .13)} ${end - 16}`, .82 * scale, -85 * side);
      break;
    }
    // The three crossings wind in different directions. Their foliage stays
    // within the padding between sections, even with a narrow gutter.
    const span = Math.min(38, width * .044);
    const sway = side * span;
    const leaf = Math.max(.58, scale * .89);
    to(left(width * .22), boundary - sway * .3, boundary - 105,
      `${left(edge)} ${boundary + 12} ${left(width * .1)} ${boundary - sway}`, leaf, side * -52);
    to(left(width * .52), boundary, boundary,
      `${left(width * .34)} ${boundary + sway} ${left(width * .38)} ${boundary + sway}`, leaf * .74, side * -116);
    to(left(width * .78), boundary + sway * .35, boundary + 98,
      `${left(width * .63)} ${boundary - sway} ${left(width * .68)} ${boundary - sway * .6}`, leaf * .98, side * -53);
    to(left(width - edge), boundary + 125, boundary + 190,
      `${left(width * .91)} ${boundary + sway} ${left(width - edge)} ${boundary - 18}`, Math.min(.63, edge / 72), side * 14);
    side *= -1;
  }
  return joints;
}

function Roots() {
  return <g fill="none" stroke="#908557" strokeLinecap="round">
    <path strokeWidth="2" d="M0 0C-4 46 51 28 59 76Q63 94 78 98M-8 29Q-28 52-26 78T-47 126" />
    <path strokeWidth="1.2" d="M7 31Q42 54 28 79T25 124M24 97Q7 108 10 128M44 49Q72 55 83 71T118 95M-26 70Q-55 99-54 113M-26 86Q-13 99-19 116" />
  </g>;
}

function Shoot({ index }: { index: number }) {
  return <>
    <path d="M0 0Q-4 26 5 61M0 19Q-10 30-21 33M1 40Q16 49 23 42" fill="none" stroke="#789873" strokeWidth="1.7" />
    {[[0, 9, -40, .94], [-11, 28, 58, .96], [16, 44, -64, .8], [4, 54, 12, 1.14]].map(([x, y, rot, s], i) =>
      <g key={i} transform={`translate(${x} ${y}) rotate(${rot}) scale(${s})`}>
        <path d="M0 0C-12 6-12 21 0 37C6 29 13 8 0 0" fill={['#91ac80', '#648b70', '#9bb697', '#4e795c'][(index + i) % 4]} />
        <path d="M0 0Q-2 17 0 33M-1 12L-6 17M-1 19L5 24M-1 8L5 13" fill="none" stroke="#f8f2cf" strokeOpacity=".72" strokeWidth=".9" />
      </g>)}
  </>;
}

export function Vine() {
  const svg = useRef<SVGSVGElement>(null);
  const tip = useRef<SVGGElement>(null);
  const [joints, setJoints] = useState<Joint[]>([]);
  useLayoutEffect(() => {
    const canvas = svg.current!;
    const main = canvas.parentElement!;
    const measure = () => {
      const rect = canvas.getBoundingClientRect();
      if (!rect.width) return;
      // It sets off from the story's foothills and reaches the valley again at the end of the page.
      const marks = ['#product', '#write', '#knowledge', '#agent-example', '#ahead', '#little', '#faq', '#start']
        .map(id => main.querySelector(id)!.getBoundingClientRect().top - rect.top);
      setJoints(trace(rect.width, marks[0], marks.slice(1, -1), marks.at(-1)!));
    };
    const resize = new ResizeObserver(measure);
    for (const node of [main, ...main.querySelectorAll('section')]) resize.observe(node);
    measure();
    return () => resize.disconnect();
  }, []);

  useLayoutEffect(() => {
    if (!joints.length) return;
    const canvas = svg.current!;
    const stems = canvas.querySelectorAll<SVGPathElement>('.hm-stem');
    const shoots = canvas.querySelectorAll<SVGGElement>('.hm-shoot');
    const last = joints.map(() => -1);
    const lengths = Array.from(stems, (path, i) => i ? path.getTotalLength() : 0);
    return watchScroll(canvas, (viewport, reduced) => {
      const rect = canvas.getBoundingClientRect();
      // Move the growing tip to the foot of the page over the last screen.
      const foot = Math.max(0, viewport.bottom + viewport.height - rect.bottom);
      const cursor = reduced ? Infinity : viewport.top - rect.top + viewport.height * .68 + foot * .34;
      const active = joints.findIndex(({ at }) => at > cursor);
      if (active > 0) {
        const start = joints[active - 1].at;
        const distance = lengths[active] * (cursor - start) / (joints[active].at - start);
        const point = stems[active].getPointAtLength(distance);
        tip.current!.setAttribute('transform', `translate(${point.x} ${point.y})`);
      } else tip.current!.setAttribute('transform', 'scale(0)');
      joints.forEach(({ at }, i) => {
        const before = joints[i - 1]?.at ?? at - 1;
        const progress = Math.max(0, Math.min(1, (cursor - before) / (at - before)));
        const growth = Math.max(0, Math.min(1, (cursor - at) / 90));
        const value = progress + growth;
        if (last[i] === value) return;
        last[i] = value;
        stems[i].style.strokeDashoffset = String(1 - progress);
        shoots[i].setAttribute('transform', 'scale(' + (1 - (1 - growth) ** 3) + ')');
      });
    });
  }, [joints]);

  return <svg className="hm-vine" ref={svg} aria-hidden="true" focusable="false">
    <defs>{[0, 1, 2, 3].map(i => <g key={i} id={'hm-sprig-' + i}><Shoot index={i} /></g>)}</defs>
    {joints.map(({ x, y, curve, size, angle }, i) => <g key={i}>
      <path className="hm-stem" d={curve} fill="none" stroke="#779470" strokeWidth="2" pathLength="1" strokeDasharray="1" />
      <g transform={`translate(${x} ${y}) rotate(${angle}) scale(${size})`}>
        <g className="hm-shoot">{i ? <use href={'#hm-sprig-' + i % 4} /> : <Roots />}</g>
      </g>
    </g>)}
    <g ref={tip}>
      <circle r="8" fill="#d4af5f" opacity=".23" />
      <circle r="4" fill="#ebc77b" stroke="#735829" />
    </g>
  </svg>;
}
