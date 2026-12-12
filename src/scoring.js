// Points (solo score) and attack (garbage lines sent in versus) for one line clear.
// No DOM code here, so it can be tested with Node.
//
// info = { lines, spin, b2b, combo, perfect }
//   lines   1..4 rows cleared by this piece
//   spin    null | 'T' (T-spin) | 'mini' (T-spin mini) | 'spin' (S/Z/J/L/I stuck in place)
//   b2b     true if this AND the previous line clear were "difficult" (4 lines or any spin)
//   combo   0 for the first clear in a row, 1, 2, ... for each next piece that also clears
//   perfect true if the board is completely empty afterwards

// Points x level. Index = lines cleared.
const POINTS = {
  normal: [0, 100, 300, 500, 800],
  T: [0, 800, 1200, 1600],
  mini: [0, 200, 400],
  spin: [0, 200, 400, 600],
};
export const B2B_MULTIPLIER = 1.5;
export const COMBO_POINTS = 50; // x combo x level
export const COMBO_CAP = 10; // combo points stop growing here

// Garbage lines sent. Index = lines cleared.
const ATTACK = {
  normal: [0, 0, 1, 2, 4],
  T: [0, 2, 4, 6],
  mini: [0, 0, 1],
  spin: [0, 1, 2, 3],
};
const COMBO_ATTACK = [0, 0, 1, 1, 2, 2, 3, 3, 4, 4, 4, 5]; // index = combo, then stays at 5
export const PERFECT_ATTACK = 10;

function table(t, info) {
  // A 4-line clear always counts as a 4-line clear, even if it was a spin (I piece).
  const kind = info.lines >= 4 || !info.spin ? 'normal' : info.spin;
  return t[kind][Math.min(info.lines, t[kind].length - 1)] ?? 0;
}

export function scoreFor(info, level) {
  if (!info.lines) return 0;
  let base = table(POINTS, info);
  if (info.b2b) base *= B2B_MULTIPLIER;
  const combo = Math.min(Math.max(info.combo, 0), COMBO_CAP) * COMBO_POINTS;
  return Math.floor((base + combo) * level);
}

export function attackFor(info) {
  if (!info.lines) return 0;
  let n = table(ATTACK, info);
  if (info.b2b) n += 1;
  n += COMBO_ATTACK[Math.min(Math.max(info.combo, 0), COMBO_ATTACK.length - 1)];
  if (info.perfect) n += PERFECT_ATTACK;
  return n;
}

// Most points one cleared line can be worth (per level): a back-to-back T-spin single
// (800 x 1.5) plus the capped combo bonus (10 x 50). Used by the leaderboard check.
export const MAX_POINTS_PER_LINE = POINTS.T[1] * B2B_MULTIPLIER + COMBO_CAP * COMBO_POINTS; // 1700

// Short text for the popup, e.g. "T-SPIN DOUBLE", "B2B", "3 COMBO".
const LINE_NAMES = ['', 'SINGLE', 'DOUBLE', 'TRIPLE', 'QUAD'];
export function actionText(info, pieceType = '') {
  const parts = [];
  if (info.spin === 'T') parts.push(`T-SPIN ${LINE_NAMES[info.lines] || ''}`.trim());
  else if (info.spin === 'mini') parts.push(`T-SPIN MINI ${LINE_NAMES[info.lines] || ''}`.trim());
  else if (info.spin === 'spin') parts.push(`${pieceType}-SPIN ${LINE_NAMES[info.lines] || ''}`.trim());
  else if (info.lines === 4) parts.push('QUAD');
  else if (info.lines >= 2) parts.push(LINE_NAMES[info.lines]);
  if (info.b2b) parts.push('B2B');
  if (info.combo >= 1) parts.push(`${info.combo} COMBO`);
  if (info.perfect) parts.push('ALL CLEAR');
  return parts;
}
