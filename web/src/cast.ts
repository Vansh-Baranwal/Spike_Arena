// The cast, drawn by hand as SVG. Every figure stands on (0,0) and faces right. Groups named "leg", "arm", "head"...
// are moved by CSS (see style.css) or by scene.ts.
const INK = '#23202b';
const line = `stroke="${INK}" stroke-width="5" stroke-linecap="round" stroke-linejoin="round"`;
const thin = `stroke="${INK}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round" fill="none"`;

/** Main colour, shade, light. */
export const COATS = [
  ['#ff5b3c', '#d93d22', '#ffd9c9'],
  ['#3f62e8', '#2a45b8', '#cfdafe'],
  ['#ffc22e', '#e29a0c', '#fff0bd'],
  ['#e85fa8', '#bd3f82', '#ffd6ea'],
  ['#8b5bd6', '#6a3db3', '#e3d5fb'],
  ['#1fa7a0', '#137a75', '#c5efec'],
  ['#8a5a3c', '#67402a', '#ecd8c8'],
  ['#5c6475', '#414857', '#d9dde6'],
] as const;

const eye = (x: number, y: number): string =>
  `<g class="eye"><ellipse cx="${x}" cy="${y}" rx="8" ry="9.5" fill="#fff" ${line} stroke-width="3.5"/><circle cx="${x + 2.5}" cy="${y + 1}" r="4" fill="${INK}"/></g>
   <path class="dazed" d="M${x - 6} ${y - 6}l12 12M${x + 6} ${y - 6}l-12 12" ${thin}/>`;

type Coat = readonly [string, string, string];

/** Heads differ in outline, not only in colour, so runners can be told apart at a glance. */
const HEADS: ((c: Coat) => string)[] = [
  // hare
  ([m, d, l]) => `<g class="ear"><path d="M-14 -34C-34 -62 -44 -98 -28 -102C-12 -105 -4 -66 0 -38Z" fill="${d}" ${line}/></g>
    <g class="ear"><path d="M0 -36C-10 -72 -8 -108 8 -108C25 -107 22 -66 14 -34Z" fill="${m}" ${line}/><path d="M6 -46C2 -70 4 -92 9 -92C15 -91 13 -66 10 -46Z" fill="${l}"/></g>
    <path d="M-30 -12C-34 -40 -8 -48 10 -44C32 -40 42 -24 40 -10C38 8 14 12 -4 10C-20 9 -28 2 -30 -12Z" fill="${m}" ${line}/>
    <path d="M12 6C24 8 38 2 40 -10C30 -14 14 -8 12 6Z" fill="${l}"/>${eye(12, -22)}<path d="M38 -14q7 1 4 7q-4 3 -7 -1" fill="${INK}"/><path d="M24 0q6 4 11 -1" ${thin}/>`,
  // bear
  ([m, d, l]) => `<circle cx="-18" cy="-44" r="14" fill="${d}" ${line}/><circle cx="22" cy="-48" r="14" fill="${m}" ${line}/><circle cx="22" cy="-47" r="6" fill="${l}"/>
    <path d="M-36 -14C-38 -44 -12 -54 6 -52C30 -50 42 -32 40 -12C38 10 14 16 -4 14C-24 13 -35 4 -36 -14Z" fill="${m}" ${line}/>
    <path d="M10 -2C10 -16 26 -20 40 -16C54 -13 54 4 42 9C28 14 11 11 10 -2Z" fill="${l}" ${line}/>${eye(8, -26)}<path d="M42 -17q12 0 9 8q-6 5 -12 -1Z" fill="${INK}"/><path d="M28 3q8 5 14 0" ${thin}/>`,
  // duck
  ([m, , l]) => `<path d="M-8 -48C-20 -66 -8 -74 -4 -62C-4 -78 12 -76 6 -50Z" fill="${m}" ${line}/>
    <path d="M-32 -14C-34 -42 -10 -52 6 -50C28 -48 36 -32 34 -14C32 8 12 14 -4 12C-22 11 -31 2 -32 -14Z" fill="${m}" ${line}/>
    <path d="M24 -18C40 -26 62 -18 66 -8C52 -2 34 2 24 0Z" fill="#ff8a1f" ${line}/><path d="M28 -8C40 -6 52 -6 64 -8" ${thin}/><ellipse cx="0" cy="-2" rx="9" ry="5" fill="${l}"/>${eye(10, -26)}`,
  // cat
  ([m, d, l]) => `<path d="M-30 -30L-32 -66L-8 -46Z" fill="${d}" ${line}/><path d="M6 -46L26 -70L34 -30Z" fill="${m}" ${line}/>
    <path d="M-34 -14C-36 -40 -12 -50 6 -48C30 -46 42 -32 40 -12C38 8 14 14 -4 12C-22 11 -33 2 -34 -14Z" fill="${m}" ${line}/>
    <path d="M14 2C16 -8 34 -12 40 -8C38 6 22 12 14 2Z" fill="${l}"/>${eye(12, -22)}<path d="M36 -13l8 1l-4 6Z" fill="${INK}"/><path d="M8 -2l-20 -3M8 4l-18 4" ${thin}/>`,
  // stag
  ([m, d, l]) => `<path d="M-8 -44C-18 -66 -36 -66 -38 -84M-20 -62C-14 -72 -16 -82 -14 -90M12 -46C14 -66 32 -70 34 -90M18 -66C12 -76 16 -84 12 -96" ${thin} stroke-width="7"/>
    <path d="M-26 -32L-52 -40L-32 -18Z" fill="${d}" ${line}/>
    <path d="M-32 -16C-34 -42 -10 -50 6 -48C28 -46 46 -26 48 -8C48 6 26 12 -2 12C-20 11 -31 2 -32 -16Z" fill="${m}" ${line}/>
    <path d="M26 -14C40 -18 50 -12 48 -2C44 8 26 8 24 0Z" fill="${l}"/>${eye(8, -22)}<ellipse cx="47" cy="-10" rx="5" ry="6" fill="${INK}"/>`,
];

export function runner(i: number, bib: number): string {
  const coat = COATS[i % COATS.length]!;
  const [m, d] = coat;
  const leg = (cls: string, x: number, fill: string): string =>
    `<g class="leg ${cls}" style="transform-origin:${x}px -34px"><path d="M${x} -34C${x - 2} -22 ${x} -12 ${x} -5" ${line} stroke="${INK}" stroke-width="17"/><path d="M${x} -34C${x - 2} -22 ${x} -12 ${x} -5" fill="none" stroke="${fill}" stroke-width="8" stroke-linecap="round"/><path d="M${x - 9} -9C${x} -14 ${x + 20} -10 ${x + 20} 0L${x - 9} 0Z" fill="#fff" ${line}/></g>`;
  return `<ellipse class="shade" cx="2" cy="2" rx="44" ry="8" fill="#2f6a35" opacity=".35"/>
  <g class="figure"><g class="body">
    ${leg('back', -12, d)}
    <g class="arm back" style="transform-origin:-16px -74px"><path d="M-16 -74C-30 -66 -34 -56 -30 -46" ${line} fill="none" stroke-width="16"/><path d="M-16 -74C-30 -66 -34 -56 -30 -46" fill="none" stroke="${d}" stroke-width="7" stroke-linecap="round"/></g>
    <path d="M-30 -52C-34 -82 -16 -96 2 -96C22 -96 34 -78 31 -52C29 -32 18 -26 0 -26C-18 -26 -28 -32 -30 -52Z" fill="${m}" ${line}/>
    <path d="M-30 -52C-28 -32 -18 -26 0 -26C-10 -32 -18 -44 -18 -62C-18 -76 -12 -88 -4 -95C-20 -92 -33 -78 -30 -52Z" fill="${d}"/>
    <g transform="rotate(-4)"><path d="M-10 -78L26 -78L25 -44L-9 -43Z" fill="#fff" ${line} stroke-width="4"/><text x="8" y="-51" text-anchor="middle" class="bib">${bib}</text></g>
    ${leg('front', 10, m)}
    <g class="arm front" style="transform-origin:20px -74px"><path d="M20 -74C32 -64 40 -62 46 -66" ${line} fill="none" stroke-width="16"/><path d="M20 -74C32 -64 40 -62 46 -66" fill="none" stroke="${m}" stroke-width="7" stroke-linecap="round"/></g>
    <g transform="translate(4 -96)"><g class="head">${HEADS[i % HEADS.length]!(coat)}</g></g>
  </g></g>
  <g class="stars"><path d="M-34 -152l5 9l10 1l-8 7l2 10l-9 -5l-9 5l2 -10l-8 -7l10 -1Z" fill="#ffd84a" ${line} stroke-width="3"/><path d="M34 -158l4 8l9 1l-7 6l2 9l-8 -4l-8 4l2 -9l-7 -6l9 -1Z" fill="#fff" ${line} stroke-width="3"/></g>`;
}

/** Tirion: the beaver who builds. */
export const beaver = `<ellipse cx="0" cy="2" rx="46" ry="8" fill="#2f6a35" opacity=".35"/><g class="figure">
  <path class="tail" d="M-24 -18C-46 -10 -78 -16 -82 -36C-84 -52 -56 -54 -28 -34Z" fill="#6b4630" ${line}/><path d="M-70 -42l14 22M-54 -46l14 26M-74 -28l30 -14" ${thin} opacity=".45"/>
  <path d="M-34 -36C-36 -72 -14 -88 4 -86C28 -84 38 -62 35 -34C33 -8 20 0 0 0C-22 0 -32 -10 -34 -36Z" fill="#a86f47" ${line}/>
  <path d="M0 -6C-10 -20 -8 -58 12 -66C30 -58 34 -30 26 -10C20 -3 8 -2 0 -6Z" fill="#e8c39d"/>
  <path d="M-30 0C-30 -10 -8 -10 -6 0ZM8 0C8 -10 32 -10 34 0Z" fill="#6b4630" ${line}/>
  <g transform="translate(4 -84)"><g class="head">
    <circle cx="-22" cy="-26" r="9" fill="#6b4630" ${line}/>
    <path d="M-32 -8C-34 -36 -12 -46 6 -44C30 -42 42 -24 40 -6C38 12 14 18 -4 16C-22 15 -31 8 -32 -8Z" fill="#a86f47" ${line}/>
    <path d="M12 2C14 -10 32 -14 44 -8C50 0 44 12 32 13C20 14 12 10 12 2Z" fill="#e8c39d" ${line}/><path d="M42 -12q10 2 5 9q-6 3 -9 -3Z" fill="${INK}"/><path d="M28 11v13h13v-13" fill="#fff" ${line} stroke-width="4"/><path d="M34.500 12v11" ${thin} stroke-width="2.500"/>
    ${eye(12, -18)}
    <path d="M-36 -26C-34 -58 -10 -68 6 -66C28 -64 40 -48 40 -28C52 -28 58 -22 56 -18L-36 -22Z" fill="#ffc22e" ${line}/><path d="M-6 -65C-2 -52 -2 -38 -4 -26M14 -64C20 -52 20 -38 18 -26" ${thin}/>
  </g></g>
  <g class="hammer" style="transform-origin:18px -60px"><path d="M18 -60C32 -62 42 -66 50 -72" fill="none" ${line} stroke-width="18"/><path d="M18 -60C32 -62 42 -66 50 -72" fill="none" stroke="#a86f47" stroke-width="9" stroke-linecap="round"/><path d="M42 -58L70 -112" ${line} stroke-width="13"/><path d="M42 -58L70 -112" stroke="#d99a5b" stroke-width="5" stroke-linecap="round"/><path d="M52 -120L62 -136L98 -116L89 -100Z" fill="#b9c2cc" ${line}/></g></g>`;

/** Referee: a heron with a stamp. */
export const heron = `<ellipse cx="0" cy="2" rx="40" ry="7" fill="#2f6a35" opacity=".35"/><g class="figure">
  <path d="M-10 -92L-12 -4M14 -92L16 -4M-26 0L-12 -5L4 0M2 0L16 -5L32 0" ${thin} stroke-width="7"/>
  <path d="M-58 -112C-50 -146 -20 -160 8 -156C36 -152 42 -124 34 -104C24 -84 -16 -80 -58 -112Z" fill="#fff" ${line}/>
  <clipPath id="shirt"><path d="M-58 -112C-50 -146 -20 -160 8 -156C36 -152 42 -124 34 -104C24 -84 -16 -80 -58 -112Z"/></clipPath>
  <g clip-path="url(#shirt)" fill="${INK}"><path d="M-44 -170h13v100h-13zM-18 -170h13v100h-13zM8 -170h13v100h-13z"/></g>
  <path d="M-58 -112C-50 -146 -20 -160 8 -156C36 -152 42 -124 34 -104C24 -84 -16 -80 -58 -112Z" fill="none" ${line}/>
  <g class="head" style="transform-origin:14px -146px">
    <path d="M6 -148C-2 -178 34 -196 18 -226" fill="none" ${line} stroke-width="28"/><path d="M6 -148C-2 -178 34 -196 18 -226" fill="none" stroke="#dfe7ee" stroke-width="18" stroke-linecap="round"/>
    <path d="M-2 -236C-22 -244 -38 -238 -48 -226C-34 -226 -18 -222 -6 -226Z" fill="${INK}"/>
    <path d="M-6 -230C-8 -252 10 -260 24 -256C40 -252 44 -238 40 -228C34 -216 -2 -214 -6 -230Z" fill="#fff" ${line}/>
    <path d="M38 -242L98 -226L38 -224Z" fill="#ff8a1f" ${line}/>${eye(20, -240)}
    <path d="M4 -176q14 14 30 2" ${thin}/><path d="M30 -176h17a9 9 0 1 1 -15 7Z" fill="#ff5b3c" ${line} stroke-width="4"/>
  </g>
  <g class="stamper" style="transform-origin:18px -124px"><path d="M10 -126C38 -112 58 -118 74 -130" fill="none" ${line} stroke-width="20"/><path d="M10 -126C38 -112 58 -118 74 -130" fill="none" stroke="#dfe7ee" stroke-width="10" stroke-linecap="round"/><path d="M70 -152h16v24h14v16h-44v-16h14Z" fill="#ff5b3c" ${line}/></g></g>`;

/** The rule book the referee locks before anyone may start. */
export const ruleBook = `<path d="M-56 0L-50 -44H50L56 0Z" fill="#c98a4b" ${line}/><path d="M-50 -44H50" ${thin}/>
  <g transform="translate(0 -48)"><path d="M-46 0L-38 -20H40L46 0Z" fill="#3f62e8" ${line}/><path d="M-32 -6L-28 -15H30L34 -6Z" fill="#fff"/>
  <g class="lock"><path d="M-12 -12v-12a12 12 0 0 1 24 0v12" fill="none" ${line}/><rect x="-18" y="-14" width="36" height="28" rx="6" fill="#ffc22e" ${line}/><circle cy="-1" r="4" fill="${INK}"/></g></g>`;

/** Judge: a tortoise with a stopwatch, high on an umpire's chair. */
export const tortoise = `<ellipse cx="0" cy="2" rx="70" ry="9" fill="#2f6a35" opacity=".35"/>
  <path d="M-46 0L-30 -138M46 0L30 -138M-40 -44H40M-36 -88H36" ${line} stroke-width="13"/><path d="M-46 0L-30 -138M46 0L30 -138M-40 -44H40M-36 -88H36" stroke="#fff" stroke-width="5" stroke-linecap="round"/>
  <path d="M-52 -150H52V-134H-52Z" fill="#ff5b3c" ${line}/>
  <g class="figure" transform="translate(0 -150)">
    <path d="M30 0C30 -10 50 -12 54 0Z" fill="#7bb661" ${line}/>
    <path d="M-50 -4C-56 -54 -26 -82 2 -82C32 -82 48 -48 42 -4Z" fill="#2f8a5b" ${line}/><path d="M-6 -80L-22 -52L-8 -26L18 -28L26 -56L8 -80M-22 -52L-46 -44M-8 -26L-14 -4M18 -28L26 -4M26 -56L42 -50" ${thin} opacity=".55"/><path d="M-52 -4H46" ${line} stroke-width="9"/>
    <g class="head" style="transform-origin:-44px -40px"><path d="M-42 -34C-62 -40 -70 -56 -72 -68" fill="none" ${line} stroke-width="30"/><path d="M-42 -34C-62 -40 -70 -56 -72 -68" fill="none" stroke="#7bb661" stroke-width="20" stroke-linecap="round"/>
      <path d="M-56 -72C-54 -96 -74 -106 -92 -102C-110 -98 -114 -82 -108 -70C-100 -58 -60 -56 -56 -72Z" fill="#7bb661" ${line}/><path d="M-106 -76q10 8 22 4" ${thin}/>
      <circle cx="-88" cy="-86" r="10" fill="#fff" ${line} stroke-width="4"/><circle cx="-90.500" cy="-85" r="4" fill="${INK}"/><path d="M-78 -87L-58 -90" ${thin}/>
      <path d="M-108 -98L-58 -106M-98 -102C-98 -126 -72 -130 -68 -108" fill="#3f62e8" ${line}/></g>
    <g class="card" style="transform-origin:10px -40px"><path d="M10 -44C4 -70 -2 -96 -4 -112" fill="none" ${line} stroke-width="18"/><path d="M10 -44C4 -70 -2 -96 -4 -112" fill="none" stroke="#7bb661" stroke-width="9" stroke-linecap="round"/><g class="paddle"><circle cx="-6" cy="-146" r="42" fill="#fff" ${line}/><text class="paddle-text" x="-6" y="-130" text-anchor="middle"></text></g></g>
    <g class="watch"><circle cx="20" cy="-24" r="22" fill="#fff" ${line}/><path d="M14 -52h12v8h-12z" fill="${INK}"/><path class="hand" style="transform-origin:20px -24px" d="M20 -24V-38" ${thin}/></g>
  </g>`;

/** Historian: a mole at a desk. */
export const mole = `<g class="figure" transform="translate(6 -34)">
    <path d="M-40 34C-46 -24 -26 -58 2 -58C32 -58 48 -22 42 34Z" fill="#4c4a5e" ${line}/>
    <g class="head"><path d="M-34 -50C-36 -82 -12 -96 8 -92C32 -88 40 -68 36 -48C32 -30 -2 -26 -20 -30C-29 -33 -34 -40 -34 -50Z" fill="#4c4a5e" ${line}/>
    <path d="M-30 -52C-48 -56 -54 -44 -46 -38C-40 -32 -24 -34 -20 -40Z" fill="#ffb3a7" ${line}/>
    <circle cx="-12" cy="-64" r="13" fill="#fff" ${line} stroke-width="4"/><circle cx="16" cy="-64" r="13" fill="#fff" ${line} stroke-width="4"/><path d="M1 -64h2" ${line} stroke-width="4"/><circle cx="-15" cy="-62" r="4" fill="${INK}"/><circle cx="13" cy="-62" r="4" fill="${INK}"/></g>
  </g>
  <path d="M-96 -52H88V-38H-96Z" fill="#d99a5b" ${line}/><path d="M-80 -38V0M72 -38V0" ${line} stroke-width="12"/><path d="M-80 -38V-3M72 -38V-3" stroke="#d99a5b" stroke-width="4"/>
  <g class="scroll"><path class="sheet" d="M-78 -54H-14V26C-14 34 -78 34 -78 26Z" fill="#fff" ${line}/><path class="ink" d="M-66 -36h40M-66 -20h34M-66 -4h40M-66 12h24" ${thin} stroke-width="4"/><path d="M-84 -62h76v14h-76z" fill="#fff7dc" ${line}/></g>
  <g class="quill" style="transform-origin:-20px -44px"><path d="M-22 -50C-14 -84 10 -108 30 -112C30 -88 8 -62 -16 -52Z" fill="#fff" ${line}/><path d="M-26 -42L10 -88" ${thin}/></g>
  <path d="M46 -54v-16h22v16Z" fill="#3f62e8" ${line}/>`;

/** Spiky: a fox with binoculars and a map, sent ahead to turn a question into a course. */
export const fox = `<ellipse cx="-4" cy="2" rx="50" ry="8" fill="#2f6a35" opacity=".35"/><g class="figure">
  <g class="tail" style="transform-origin:-22px -30px"><path d="M-20 -26C-46 -14 -84 -34 -88 -66C-90 -92 -66 -98 -58 -78C-52 -62 -36 -56 -18 -50Z" fill="#f08a24" ${line}/><path d="M-88 -66C-90 -92 -66 -98 -58 -78C-68 -74 -78 -66 -88 -66Z" fill="#fff" ${line}/></g>
  <path d="M-16 -30V-5M14 -30V-5" ${line} stroke-width="19"/><path d="M-16 -30V-5M14 -30V-5" stroke="#4a2c1b" stroke-width="10" stroke-linecap="round"/><path d="M-26 0C-26 -11 -2 -12 0 0ZM5 0C5 -11 30 -12 32 0Z" fill="#4a2c1b" ${line}/>
  <g class="body"><path d="M-30 -52C-34 -84 -16 -100 2 -100C24 -100 34 -80 31 -52C29 -32 18 -24 0 -24C-18 -24 -28 -32 -30 -52Z" fill="#1fa7a0" ${line}/>
  <path d="M-30 -52C-28 -32 -18 -24 0 -24C-10 -32 -18 -46 -18 -64C-18 -80 -12 -90 -4 -99C-20 -96 -33 -80 -30 -52Z" fill="#137a75"/><path d="M-22 -92L24 -36" ${line} stroke="#4a2c1b" stroke-width="7"/>
  <path d="M-24 -96C-10 -84 16 -84 28 -96L30 -84C16 -74 -12 -74 -26 -84Z" fill="#ff5b3c" ${line}/>
  <g transform="translate(4 -100)"><g class="head">
    <path d="M-28 -30L-34 -76L-4 -50Z" fill="#c76a12" ${line}/><path d="M8 -50L30 -78L34 -32Z" fill="#f08a24" ${line}/><path d="M16 -50L27 -64L29 -40Z" fill="#4a2c1b"/>
    <path d="M-34 -18C-36 -44 -12 -54 6 -52C30 -50 40 -36 42 -22C52 -16 62 -10 66 -4C56 8 20 16 -4 12C-24 10 -33 0 -34 -18Z" fill="#f08a24" ${line}/>
    <path d="M8 6C12 -8 28 -14 44 -14C54 -10 62 -6 66 -4C56 8 26 12 8 6Z" fill="#fff"/><path d="M60 -10q12 1 8 8q-6 4 -11 -2Z" fill="${INK}"/><path d="M30 5q9 4 17 -1" ${thin}/>${eye(14, -24)}
    <g class="glasses"><path d="M2 -38h22v22h-22zM26 -36h20v18h-20z" fill="#5c6475" ${line}/><path d="M24 -27h3" ${line}/><path d="M7 -33v11" stroke="#d9dde6" stroke-width="4" stroke-linecap="round"/></g>
  </g></g>
  <g class="map" style="transform-origin:20px -76px"><path d="M20 -78C32 -70 42 -68 50 -72" fill="none" ${line} stroke-width="17"/><path d="M20 -78C32 -70 42 -68 50 -72" fill="none" stroke="#1fa7a0" stroke-width="8" stroke-linecap="round"/><path d="M40 -92L58 -98L76 -90L94 -96L98 -56L80 -50L62 -58L44 -52Z" fill="#fff7dc" ${line}/><path d="M58 -98L62 -58M76 -90L80 -50" ${thin} stroke-width="2.500" opacity=".5"/><path d="M50 -64L58 -76L70 -70L84 -84" fill="none" stroke="#ff5b3c" stroke-width="4" stroke-linecap="round" stroke-dasharray="5 7"/></g>
  </g></g>`;

/** Just the head, for tickets. */
export const face = (i: number): string => `<svg viewBox="-46 -112 110 132" aria-hidden="true">${HEADS[i % HEADS.length]!(COATS[i % COATS.length]!)}</svg>`;
