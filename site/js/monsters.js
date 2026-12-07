// 名言を放ってくるオリジナルのモンスター。すべてこのファイルの SVG で描いている。
function star(cx, cy, outer, inner, points) {
  const coords = [];
  for (let i = 0; i < points * 2; i += 1) {
    const r = i % 2 === 0 ? outer : inner;
    const angle = (Math.PI * i) / points - Math.PI / 2;
    coords.push(`${(cx + r * Math.cos(angle)).toFixed(1)},${(cy + r * Math.sin(angle)).toFixed(1)}`);
  }
  return coords.join(' ');
}

const svg = (body) => `<svg viewBox="0 0 120 120" xmlns="http://www.w3.org/2000/svg">${body}</svg>`;

export const MONSTERS = [
  {
    id: 'mojigon',
    name: 'モジゴン',
    svg: svg(`
      <path d="M34 36 L26 10 L48 28 Z M86 36 L94 10 L72 28 Z" fill="#fbbf24"/>
      <ellipse cx="60" cy="68" rx="46" ry="42" fill="#7c3aed"/>
      <ellipse cx="60" cy="84" rx="28" ry="18" fill="#a78bfa"/>
      <circle cx="43" cy="56" r="11" fill="#fff"/><circle cx="77" cy="56" r="11" fill="#fff"/>
      <circle cx="45" cy="58" r="5" fill="#111827"/><circle cx="75" cy="58" r="5" fill="#111827"/>
      <path d="M38 76 Q60 98 82 76 Z" fill="#111827"/>
      <path d="M46 78 L50 87 L54 79 Z M66 79 L70 87 L74 78 Z" fill="#fff"/>`),
  },
  {
    id: 'kabegoron',
    name: 'カベゴロン',
    svg: svg(`
      <rect x="6" y="62" width="18" height="14" rx="6" fill="#78716c"/>
      <rect x="96" y="62" width="18" height="14" rx="6" fill="#78716c"/>
      <rect x="22" y="24" width="76" height="80" rx="12" fill="#a8a29e"/>
      <path d="M22 48 H98 M22 76 H98 M50 24 V48 M74 48 V76 M46 76 V104" stroke="#78716c" stroke-width="3"/>
      <rect x="34" y="54" width="16" height="11" rx="3" fill="#fde047"/>
      <rect x="70" y="54" width="16" height="11" rx="3" fill="#fde047"/>
      <path d="M30 46 L52 52 M90 46 L68 52" stroke="#1c1917" stroke-width="5" stroke-linecap="round"/>
      <rect x="44" y="82" width="32" height="9" rx="3" fill="#1c1917"/>`),
  },
  {
    id: 'sumiobake',
    name: 'スミオバケ',
    svg: svg(`
      <path d="M58 22 Q50 8 60 2 Q70 8 62 22 Z" fill="#334155"/>
      <path d="M20 104 V62 A40 40 0 0 1 100 62 V104 L88 94 L76 104 L64 94 L52 104 L40 94 L28 104 Z" fill="#1e293b"/>
      <ellipse cx="45" cy="60" rx="10" ry="13" fill="#fff"/><ellipse cx="75" cy="60" rx="10" ry="13" fill="#fff"/>
      <circle cx="47" cy="64" r="5" fill="#1e293b"/><circle cx="73" cy="64" r="5" fill="#1e293b"/>
      <ellipse cx="60" cy="84" rx="9" ry="7" fill="#f43f5e"/>
      <circle cx="30" cy="76" r="5" fill="#f472b6" opacity="0.6"/><circle cx="90" cy="76" r="5" fill="#f472b6" opacity="0.6"/>`),
  },
  {
    id: 'togetogen',
    name: 'トゲトゲン',
    svg: svg(`
      <polygon points="${star(60, 62, 54, 38, 9)}" fill="#ea580c"/>
      <circle cx="60" cy="62" r="34" fill="#fdba74"/>
      <circle cx="47" cy="54" r="7" fill="#111827"/><circle cx="73" cy="54" r="7" fill="#111827"/>
      <circle cx="49" cy="52" r="2.5" fill="#fff"/><circle cx="75" cy="52" r="2.5" fill="#fff"/>
      <path d="M38 44 L54 48 M82 44 L66 48" stroke="#7c2d12" stroke-width="4" stroke-linecap="round"/>
      <path d="M42 72 H78 L72 82 L66 74 L60 84 L54 74 L48 82 Z" fill="#7c2d12"/>`),
  },
  {
    id: 'kaminarimokumo',
    name: 'カミナリモクモ',
    svg: svg(`
      <path d="M62 88 L52 104 L62 102 L56 118 L74 96 L64 98 L70 88 Z" fill="#facc15"/>
      <g fill="#60a5fa">
        <circle cx="38" cy="60" r="24"/><circle cx="62" cy="44" r="28"/><circle cx="86" cy="62" r="22"/>
        <rect x="24" y="58" width="76" height="32" rx="16"/>
      </g>
      <path d="M40 52 L54 58 M84 52 L70 58" stroke="#1e3a8a" stroke-width="4" stroke-linecap="round"/>
      <circle cx="48" cy="64" r="6" fill="#1e3a8a"/><circle cx="74" cy="64" r="6" fill="#1e3a8a"/>
      <path d="M50 80 Q61 72 72 80" stroke="#1e3a8a" stroke-width="4" fill="none" stroke-linecap="round"/>`),
  },
  {
    id: 'hitotsumen',
    name: 'ヒトツメン',
    svg: svg(`
      <path d="M60 30 V14" stroke="#15803d" stroke-width="4"/><circle cx="60" cy="11" r="7" fill="#facc15"/>
      <rect x="36" y="96" width="14" height="14" rx="6" fill="#15803d"/>
      <rect x="70" y="96" width="14" height="14" rx="6" fill="#15803d"/>
      <rect x="24" y="28" width="72" height="76" rx="34" fill="#22c55e"/>
      <circle cx="60" cy="58" r="19" fill="#fff"/><circle cx="60" cy="60" r="10" fill="#14532d"/>
      <circle cx="64" cy="55" r="3.5" fill="#fff"/>
      <path d="M44 86 Q60 97 76 86" stroke="#14532d" stroke-width="4" fill="none" stroke-linecap="round"/>`),
  },
];
