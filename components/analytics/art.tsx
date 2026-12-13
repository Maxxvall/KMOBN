import React from 'react';
const paths = {
  overview: 'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
  compare: 'M9 4v16H3V4zM21 4v16h-6V4zM6 9h0m12 6h0',
  plan: 'M21 12a9 9 0 1 1-9-9v9zM15 2v7h7a9 9 0 0 0-7-7z',
  table: 'M3 4h18v16H3zM3 9h18M3 14h18M9 9v11M15 9v11',
  calendar: 'M6 5h12q3 0 3 3v10q0 3-3 3H6q-3 0-3-3V8q0-3 3-3ZM7 3v4M17 3v4M3 10h18m-13 4h1m3 0h1m-5 3h1',
  doc: 'M5 5q0-2 2-2h8l4 4v12q0 2-2 2H7q-2 0-2-2zM14 3v5h5M8 12h8M8 16h5',

  down: 'm6 9 6 6 6-6',
  next: 'm9 6 6 6-6 6',
  up: 'M5 18 18 5M6 5h12v12',
  filter: 'M3 6h5m4 0h9M3 17h10m4 0h4M8 3v6h4V3zm5 11v6h4v-6z',
  ruler: 'm2 16 14-14 6 6L8 22zM6 12l3 3m1-7 3 3m1-7 3 3',
  money: 'M8 21V4h6a5 5 0 1 1 0 10H5m0 3h10',
  tools: 'm3 18 8-8a6 6 0 0 1 7-8l-4 4 4 4 4-4a6 6 0 0 1-7 7l-8 8a2.5 2.5 0 0 1-4-3Z',

  close: 'M5 5l14 14M19 5 5 19',
  swap: 'M3 8h18l-4-4M21 16H3l4 4',
  warning: 'M10 4Q12 1 14 4l8 14q1 3-2 3H4q-3 0-2-3ZM12 9v5m0 3v.2',
  download: 'M12 3v12m-5-5 5 5 5-5M3 15v5h18v-5',
  info: 'M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0M12 11v5m0-9v.5',
};
export const I: React.FC<{ n: keyof typeof paths; s?: number }> = ({ n, s = 17 }) => (
  <svg
    aria-hidden="true"
    width={s}
    height={s}
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.7"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    <path d={paths[n]} />
  </svg>
);

// Один и тот же дом на пяти стадиях. Локальные координаты заданы в плоскостях фасадов.
export const House: React.FC<{ level: number }> = ({ level: l }) => {
  const red = '#ff6868',
    ink = '#c0cedf',
    shade = '#64768e',
    glass = '#27384d',
    dark = '#141e2d';
  const ticks = (n: number, f: (index: number) => React.ReactNode) =>
    Array.from({ length: n }, (_, i) => <g key={i}>{f(i)}</g>);
  const windowAt = (x: number, y: number, w: number, h: number) => (
    <g transform={`translate(${x} ${y})`}>
      <rect width={w} height={h} fill={l === 4 ? '#ffb489' : dark} stroke={l === 4 ? '#ffcfac' : ink} />
      <path d={`M2 ${h - 2}V2H${w - 2}M${w / 2} 0v${h}`} stroke={l === 4 ? '#594337' : shade} />
      <path d={`M-1 ${h + 1}h${w + 2}`} stroke={ink} />
    </g>
  );
  return (
    <svg
      className="house"
      viewBox="0 -14 124 106"
      fill="none"
      stroke={ink}
      strokeWidth="1.1"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d="M5 65 71 39 121 58 54 88Z" stroke="none" fill="#101824" />
      <path d="m10 62 44 19 60-25v4L54 86 10 67Z" fill={glass} stroke={shade} />
      {l === 0 && <path d="M13 62 71 38 111 55M71 38V9M23 57V30m12 22V24m12 23V19m12 23V14" stroke={shade} />}
      <g transform="matrix(1 -.42 0 1 54 80)">
        <path d="M0 0V-32H57V0Z" fill={l === 0 ? 'none' : l === 1 ? '#29394d' : '#40526a'} />
        {l < 2
          ? ticks(6, (i) => <path d={`M${i * 9.5} 0v-32`} stroke={l === 1 ? red : ink} />)
          : ticks(7, (i) => <path d={`M0 ${-4 - i * 4}h57`} stroke="#73849b" strokeWidth=".7" />)}
        {l === 0 ? (
          <path d="m0 0 28-32L57 0M0-16h57" stroke={red} />
        ) : (
          <>
            {windowAt(6, -25, 16, 20)}
            {windowAt(34, -25, 16, 20)}
          </>
        )}
        {l >= 3 && <path d="M2 0v-32m53 0V0" strokeWidth="2.4" />}
      </g>
      <g transform="matrix(1 .42 0 1 13 63)">
        <path d="M0 0V-31L20-58 41-32V0Z" fill={l === 0 ? 'none' : l === 1 ? '#485b74' : '#728399'} />
        {l < 2
          ? ticks(5, (i) => (
              <path d={`M${i * 8.2} 0V${-31 - Math.min(i, 5 - i) * 10.6}`} stroke={l === 1 ? red : ink} />
            ))
          : ticks(9, (i) => (
              <path
                d={`M${i * 4.1 + 4.1} 0v${-31 - Math.min(i + 1, 9 - i) * 5.2}`}
                stroke="#abbbcf"
                strokeWidth=".7"
              />
            ))}
        {l === 0 ? (
          <path d="M0-31h41L0 0M0-15h41L0-31" stroke={red} />
        ) : (
          <>
            {windowAt(6, -24, 12, 17)}
            <path d="M24 0v-25h12V0Z" fill={l > 2 ? red : dark} />
            {l >= 3 && <path d="M26-12h2m-3-16h10" stroke="#fff" />}
            {l >= 2 && windowAt(15, -40, 10, 8)}
          </>
        )}
      </g>
      <path
        d="M9 34 33 13 92 -12 116 24 56 50 33 13"
        stroke={l === 0 ? red : ink}
        fill={l === 0 ? 'none' : glass}
      />
      {ticks(8, (i) => (
        <path d={`M${33 + i * 7.45} ${13 - i * 3.15}l23 37`} stroke={l === 0 ? ink : shade} />
      ))}
      <path d="M8 35 33 13 56 50 116 24" stroke={l === 0 ? red : ink} strokeWidth="2.4" />
      {l >= 3 && <path d="M47 82 55 79 38 72 30 75zM30 75v3l17 7 8-3v-3" fill={glass} />}
      {l === 4 && (
        <>
          <path d="M72 11V-5l6-2 5 2v13l-6 3z" fill={shade} />
          <path d="m70 -5 8-3 7 3-8 3z" fill={red} />
          <path d="m98 62 8-3V43l6-3" stroke={red} strokeWidth="2.2" />
          <path d="M88 53 104 46v14l-16 7Z" fill={glass} />
          <circle cx="96" cy="56" r="4" />
        </>
      )}
    </svg>
  );
};
