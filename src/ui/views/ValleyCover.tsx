// Built-in artwork uses no external image or workspace upload. The same cover
// follows each reader's theme, including in offline workspaces.
export const VALLEY = 'sage:valley';

const trees = Array.from({ length: 86 }, (_, i) => {
  const x = 314 + i * 3.4;
  const scale = (0.25 + ((13 * i) % 17) / 22) * (0.45 + i / 54);
  const y = 148 - (x - 314) * 0.21 + 3 * Math.sin(i / 5);
  return <path key={i} transform={`translate(${x} ${y}) scale(${scale})`} d="M0 -32l-4 13 2-1-5 10 3-1-6 12 9-1v6h2V0l9 1-6-12 3 1-5-10 2 1Z" />;
});

export function ValleyCover() {
  return (
    <div className="valley-cover" aria-hidden="true">
      <svg viewBox="0 0 600 150" preserveAspectRatio="xMaxYMax slice">
        <g className="valley-stars" fill="#fff">
          <circle cx="310" cy="19" r="1" /><circle cx="361" cy="45" r="1.5" /><circle cx="440" cy="14" r="1" />
          <circle cx="496" cy="29" r="1" /><circle cx="569" cy="19" r="1.4" /><circle cx="233" cy="44" r="1" />
        </g>
        <circle fill="#fff8df" cx="416" cy="58" r="29" />
        <path fill="var(--far)" d="M0 150L138 108 201 78 256 89 335 54 384 81 423 77 506 42 542 58 600 28V150Z" />
        <path fill="var(--mid)" d="M0 150Q168 89 246 99T391 110Q439 89 480 75T550 69L600 46V150Z" />
        <path fill="var(--near)" d="M63 150Q199 94 306 123T447 114Q520 87 600 72V150Z" />
        <g fill="var(--pine)">
          <path d="M257 150Q331 138 376 132T496 109L600 86V150Z" />
          {trees}
        </g>
        <path d="M275 41q7 0 9 5 2-6 9-7m-35 15q5 0 6 3 1-4 6-5" stroke="var(--pine)" strokeWidth="1.6" fill="none" strokeLinecap="round" />
      </svg>
    </div>
  );
}
