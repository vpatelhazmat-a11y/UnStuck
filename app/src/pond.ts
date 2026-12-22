/**
 * Pip's pond and her looks. The pond gains something at each milestone of
 * stones crossed, ever. It never shrinks, wilts or waits: time away changes
 * nothing. Looks are only for fun, some free and some part of Pro.
 */

export interface PondThing {
  at: number;
  /** "Next at 50: a dragonfly." */
  name: string;
  svg: string;
}

const pad = (x: number, y: number, r: number): string =>
  `<path d="M${x} ${y}l${r * 0.9} ${-r * 0.2}A${r} ${r * 0.42} 0 1 1 ${x + r * 0.55} ${y - r * 0.34}Z" fill="#1e9e57"/>`;
const reed = (x: number, h: number): string =>
  `<path d="M${x} 118V${118 - h}" stroke="#1e9e57" stroke-width="4" stroke-linecap="round"/><rect x="${x - 4}" y="${108 - h}" width="8" height="22" rx="4" fill="#8a5a2b"/>`;
const petal = (x: number, y: number): string =>
  `<g transform="translate(${x} ${y})"><path d="M0 0C-16 -2 -18 -14 -14 -18C-6 -16 -2 -8 0 0C2 -8 6 -16 14 -18C18 -14 16 -2 0 0Z" fill="#ff9ec4"/><path d="M0 0C-8 -8 -6 -20 0 -24C6 -20 8 -8 0 0Z" fill="#ffd0e2"/></g>`;

/** Drawn back to front, in a 340 by 150 scene. */
export const POND: readonly PondThing[] = [
  { at: 1, name: 'a lily pad', svg: pad(72, 122, 30) },
  { at: 10, name: 'tall reeds', svg: reed(304, 52) + reed(318, 70) + reed(292, 38) },
  { at: 25, name: 'a water lily', svg: pad(248, 132, 24) + petal(248, 128) },
  {
    at: 50,
    name: 'a dragonfly',
    svg: '<g transform="translate(232 44) rotate(-14)"><ellipse cx="-4" cy="-8" rx="13" ry="4.5" fill="#fff" opacity=".85" transform="rotate(24)"/><ellipse cx="6" cy="-9" rx="13" ry="4.5" fill="#fff" opacity=".85" transform="rotate(-24)"/><rect x="-16" y="-2.5" width="32" height="5" rx="2.5" fill="#ff5533"/><circle cx="18" cy="0" r="5" fill="#ff5533"/></g>',
  },
  {
    at: 100,
    name: 'a snail friend',
    svg: '<g transform="translate(30 112)"><path d="M-16 8H22C22 0 16 0 14 4L10 6H-16Z" fill="#ffd84d"/><circle cx="-1" cy="-2" r="11" fill="#ff8a5c"/><path d="M-1 -2m-6 0a6 6 0 1 1 6 6a3 3 0 1 1 0-6" fill="none" stroke="#14110f" stroke-width="2" stroke-linecap="round"/><path d="M17 1l3-9M20 2l6-7" stroke="#ffd84d" stroke-width="2.5" stroke-linecap="round"/></g>',
  },
  {
    at: 200,
    name: 'a paper boat',
    svg: '<g transform="translate(118 116)"><path d="M-22 -2H22L13 9H-13Z" fill="#fff"/><path d="M0 -26L16 -4H-16Z" fill="#e8edff"/><path d="M0 -26V-4H16Z" fill="#cdd8ff"/></g>',
  },
  {
    at: 400,
    name: 'lanterns',
    svg: '<path d="M6 16Q90 46 174 18T334 16" fill="none" stroke="#fff" stroke-width="2" opacity=".6"/><g fill="#ffd84d"><circle cx="58" cy="37" r="8"/><circle cx="112" cy="38" r="8"/><circle cx="214" cy="16" r="8"/><circle cx="276" cy="20" r="8"/></g>',
  },
  {
    at: 800,
    name: 'a sky full of stars',
    svg: '<g fill="#fff"><circle cx="24" cy="52" r="2"/><circle cx="88" cy="14" r="2.4"/><circle cx="150" cy="54" r="1.8"/><circle cx="188" cy="34" r="2.4"/><circle cx="262" cy="58" r="2"/><circle cx="322" cy="40" r="2.4"/></g><path d="M306 14a14 14 0 1 0 12 22a11 11 0 1 1-12-22z" fill="#fff3b8"/>',
  },
];

export const nextThing = (life: number): PondThing | null => POND.find((p) => p.at > life) ?? null;

/** What a stone just unlocked, if anything. */
export const justGrew = (life: number): PondThing | null => POND.find((p) => p.at === life) ?? null;

export function pondSvg(life: number): string {
  const things = POND.filter((p) => p.at <= life);
  const sky = things.filter((p) => p.at === 400 || p.at === 800).map((p) => p.svg);
  const rest = things.filter((p) => p.at < 400).map((p) => p.svg);
  return `<rect width="340" height="150" rx="22" fill="#2f45ff"/>${sky.join('')}<path d="M0 100Q42 90 85 100T170 100T255 100T340 100V128A22 22 0 0 1 318 150H22A22 22 0 0 1 0 128Z" fill="#6f8cff"/>${rest.join('')}<ellipse cx="172" cy="126" rx="38" ry="11" fill="#ffd84d"/><use href="#pipS" x="142" y="74" width="60" height="54"/>`;
}

/* ---------------- looks ---------------- */

export interface Look {
  id: string;
  name: string;
  /** Free looks arrive with stones. */
  at?: number;
  pro?: boolean;
  /** In Pip's own space: eyes at (±10.5, -33), chin at -12, feet at 0. */
  svg: string;
}

export const LOOKS: readonly Look[] = [
  { id: 'none', name: 'Just Pip', at: 0, svg: '' },
  {
    id: 'leaf',
    name: 'Leaf hat',
    at: 10,
    svg: '<g transform="translate(0 5)"><path d="M0 -44C-12 -45 -17 -52 -15 -58C-4 -61 11 -58 15 -47C10 -44 5 -43 0 -44Z" fill="#8fe0a8"/><path d="M-13 -57Q0 -52 11 -46" fill="none" stroke="#1e9e57" stroke-width="1.6" stroke-linecap="round"/></g>',
  },
  {
    id: 'scarf',
    name: 'Red scarf',
    at: 50,
    svg: '<path d="M-19.5 -13Q0 -4 19.5 -13L20 -7.5Q0 2 -20 -7.5Z" fill="#ff5533"/><path d="M9 -7l8 -1l3 11l-8 1z" fill="#e2431f"/>',
  },
  {
    id: 'flower',
    name: 'Water lily',
    at: 100,
    svg: '<g transform="translate(14 -42) scale(.62)"><path d="M0 0C-16 -2 -18 -14 -14 -18C-6 -16 -2 -8 0 0C2 -8 6 -16 14 -18C18 -14 16 -2 0 0Z" fill="#ff9ec4"/><path d="M0 0C-8 -8 -6 -20 0 -24C6 -20 8 -8 0 0Z" fill="#ffd0e2"/></g>',
  },
  {
    id: 'sunhat',
    name: 'Sun hat',
    pro: true,
    svg: '<ellipse cx="0" cy="-43" rx="25" ry="5.5" fill="#ffd84d"/><path d="M-13 -44C-13 -58 13 -58 13 -44Z" fill="#ffe58a"/><path d="M-13 -47Q0 -42 13 -47V-43.5Q0 -39 -13 -43.5Z" fill="#ff5533"/>',
  },
  {
    id: 'phones',
    name: 'Headphones',
    pro: true,
    svg: '<path d="M-21 -31C-21 -54 21 -54 21 -31" fill="none" stroke="#14110f" stroke-width="3.4"/><rect x="-25" y="-35" width="8" height="14" rx="4" fill="#ff5533"/><rect x="17" y="-35" width="8" height="14" rx="4" fill="#ff5533"/>',
  },
  {
    id: 'party',
    name: 'Party hat',
    pro: true,
    svg: '<path d="M-10 -42L1 -66L11 -42Q0 -38 -10 -42Z" fill="#ff5533"/><path d="M-6.6 -50Q0 -46 7.4 -50M-3.4 -57Q1 -54 4.6 -57" fill="none" stroke="#ffd84d" stroke-width="2.6"/><circle cx="1" cy="-66" r="3.6" fill="#ffd84d"/>',
  },
  {
    id: 'wizard',
    name: 'Wizard hat',
    pro: true,
    svg: '<ellipse cx="0" cy="-42" rx="22" ry="4.6" fill="#1b2bd6"/><path d="M-13 -43C-9 -56 -2 -62 9 -70C8 -60 12 -52 13 -43Q0 -39 -13 -43Z" fill="#2234d6"/><path d="M1 -54l1.4 2.9 3.2.4-2.3 2.2.6 3.1-2.9-1.5-2.8 1.5.5-3.1-2.3-2.2 3.2-.4z" fill="#ffd84d"/>',
  },
];

export const lookById = (id: string): Look => LOOKS.find((l) => l.id === id) ?? LOOKS[0]!;

export function mayWear(l: Look, life: number, pro: boolean): boolean {
  return l.pro ? pro : life >= (l.at ?? 0);
}
