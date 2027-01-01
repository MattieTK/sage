import type { CSSProperties } from 'react';
import './watering.css';

// Launch time, lateral travel, size. The rose releases a brief uneven fan of water.
const drops = [
  [475, 21, 1],
  [553, 33, 0.8],
  [647, 15, 0.7],
  [722, 25, 1.1],
  [804, 36, 0.85],
  [911, 18, 0.9],
  [983, 29, 1],
  [1068, 21, 0.7],
  [1210, 24, 1.1],
];

function Can({ dark }: { dark: boolean }) {
  const enamel = dark ? '#5faaa6' : '#378384';
  const shade = dark ? '#366a72' : '#215962';
  const edge = dark ? '#92d3c1' : '#72b4ab';
  const brass = dark ? '#efb773' : '#cf8747';
  return (
    <g className="sage-can">
      {/* Handle and overhead grip */}
      <path d="M-15-10C-38-21-38 11-15 11M-16-10C-14-32 12-32 14-10" fill="none" stroke={shade} strokeWidth="5" />
      <path d="M-30-3Q-30-15-18-12M-10-22Q-2-28 8-22" fill="none" stroke={edge} strokeLinecap="round" strokeWidth="2.5" />
      {/* The spout joins the shaded side of the can, ending in a brass rose. */}
      <path d="M11 3Q19 3 26-4L42-15L45-10L26 9Q20 14 11 14Z" fill={shade} />
      <path d="M13 4Q17 3 25-4L42-16L43-13L24 4Q19 8 13 8Z" fill={enamel} />
      <path d="M39-14L47-23L53-10L41-10Z" fill={brass} />
      <path d="M39-14L47-23L49-19L40-12Z" fill="#ffe2a0" />
      <path d="M46-23L53-10" stroke={shade} strokeWidth="3" strokeLinecap="round" />
      {/* Rolled rim, curved enamel body and a pair of painted leaves */}
      <path d="M-18-13H17L20 12Q20 17 0 17T-21 12Z" fill={enamel} />
      <path d="M7-12H17L20 12Q20 17 0 17T-21 12Q-10 15 4 12Q11 11 10 5Z" fill={shade} />
      <path d="M-14-7L-16 9" stroke={edge} strokeLinecap="round" strokeWidth="3" />
      <ellipse cy="-13" rx="20" ry="4.5" fill={edge} />
      <ellipse cy="-13" rx="15" ry="2.5" fill={shade} />
      <path fill="#fff1bf" d="M-2 10Q-3 0 6-4Q7 6-2 10ZM-4 6Q-11 3-10-5Q-2-2-4 6Z" />
    </g>
  );
}

/** Mount once per watering. All distances are in the plant's own 160 × 176 viewBox. */
export function Watering({ growth, dark }: { growth: number; dark: boolean }) {
  const size = Math.max(0, Math.min(1, growth / 100));
  const y = 34 - size * 45;
  // Rotating the centre of the rose (50, -16) by atan(4/3) puts it at (43, 30).
  const fall = 55 - size * 14;
  const water = dark ? '#83e1fb' : '#2698c2';
  return (
    <svg className="sage-watering" aria-hidden="true" focusable="false" viewBox="0 0 160 176">
      <g transform={`translate(10 ${y})`}>
        <Can dark={dark} />
      </g>
      <g transform={`translate(53 ${y + 30})`}>
        {drops.map(([delay, reach, scale], i) => (
          <g key={delay} style={{ '--launch': delay + 'ms', '--reach': reach + 'px', '--fall': fall + 'px' } as CSSProperties}>
            <g className="sage-stream">
              <g className="sage-drop">
                <g transform={`scale(${scale})`}>
                  <path d="M0-6Q-5 0-2 3Q0 5 2 3Q5 0 0-6Z" fill={water} />
                  <circle cx="-1" r="1" fill="#f0ffff" />
                </g>
              </g>
            </g>
            {i % 4 === 0 && (
              <g transform={`translate(${reach} ${fall})`}>
                <g className="sage-splash">
                  <path d="M-4-2L-11-7M3-4L6-10M7 1L13 0" stroke={water} strokeWidth="2.5" strokeLinecap="round" />
                  <path d="M-3-18Q-3-12-8-12Q-3-12-3-5Q-3-12 2-12Q-3-12-3-18Z" fill={dark ? '#ffeda9' : '#e7a138'} />
                </g>
              </g>
            )}
          </g>
        ))}
      </g>
    </svg>
  );
}
