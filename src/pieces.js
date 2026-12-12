// Seven piece shapes and rotation rules.
// Each shape is a square matrix in its spawn orientation (rotation state 0).
// 1 = filled cell. Rotations are computed by rotating the matrix.

export const PIECE_TYPES = ['I', 'O', 'T', 'S', 'Z', 'J', 'L'];

const BASE_SHAPES = {
  I: [
    [0, 0, 0, 0],
    [1, 1, 1, 1],
    [0, 0, 0, 0],
    [0, 0, 0, 0],
  ],
  O: [
    [1, 1],
    [1, 1],
  ],
  T: [
    [0, 1, 0],
    [1, 1, 1],
    [0, 0, 0],
  ],
  S: [
    [0, 1, 1],
    [1, 1, 0],
    [0, 0, 0],
  ],
  Z: [
    [1, 1, 0],
    [0, 1, 1],
    [0, 0, 0],
  ],
  J: [
    [1, 0, 0],
    [1, 1, 1],
    [0, 0, 0],
  ],
  L: [
    [0, 0, 1],
    [1, 1, 1],
    [0, 0, 0],
  ],
};

// Board cell value for each type (0 means empty).
export const TYPE_ID = { I: 1, O: 2, T: 3, S: 4, Z: 5, J: 6, L: 7 };
export const ID_TYPE = Object.fromEntries(Object.entries(TYPE_ID).map(([t, id]) => [id, t]));

export const COLORS = {
  I: '#4fd1c5',
  O: '#f6c945',
  T: '#b57cf2',
  S: '#6ad06a',
  Z: '#f2667a',
  J: '#5b8def',
  L: '#f59e4b',
};

// Rotate a square matrix clockwise.
function rotateCW(m) {
  const n = m.length;
  return m.map((row, y) => row.map((_, x) => m[n - 1 - x][y]));
}

// SHAPES[type][rotation] -> matrix, rotation 0..3 (0 = spawn, 1 = R, 2 = 180, 3 = L)
export const SHAPES = Object.fromEntries(
  PIECE_TYPES.map((t) => {
    const states = [BASE_SHAPES[t]];
    for (let i = 1; i < 4; i++) states.push(rotateCW(states[i - 1]));
    return [t, states];
  })
);

// Wall kick offsets tried in order when rotating.
// Written with y pointing UP (standard table form); converted to y-down below.
const KICKS_JLSTZ_UP = {
  '0>1': [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
  '1>0': [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
  '1>2': [[0, 0], [1, 0], [1, -1], [0, 2], [1, 2]],
  '2>1': [[0, 0], [-1, 0], [-1, 1], [0, -2], [-1, -2]],
  '2>3': [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
  '3>2': [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
  '3>0': [[0, 0], [-1, 0], [-1, -1], [0, 2], [-1, 2]],
  '0>3': [[0, 0], [1, 0], [1, 1], [0, -2], [1, -2]],
};
const KICKS_I_UP = {
  '0>1': [[0, 0], [-2, 0], [1, 0], [-2, -1], [1, 2]],
  '1>0': [[0, 0], [2, 0], [-1, 0], [2, 1], [-1, -2]],
  '1>2': [[0, 0], [-1, 0], [2, 0], [-1, 2], [2, -1]],
  '2>1': [[0, 0], [1, 0], [-2, 0], [1, -2], [-2, 1]],
  '2>3': [[0, 0], [2, 0], [-1, 0], [2, 1], [-1, -2]],
  '3>2': [[0, 0], [-2, 0], [1, 0], [-2, -1], [1, 2]],
  '3>0': [[0, 0], [1, 0], [-2, 0], [1, -2], [-2, 1]],
  '0>3': [[0, 0], [-1, 0], [2, 0], [-1, 2], [2, -1]],
};

const toYDown = (table) =>
  Object.fromEntries(Object.entries(table).map(([k, list]) => [k, list.map(([dx, dy]) => [dx, -dy])]));

const KICKS_JLSTZ = toYDown(KICKS_JLSTZ_UP);
const KICKS_I = toYDown(KICKS_I_UP);

// 180° turns: a short list of our own (y-down: negative dy = up).
// Try in place, then one row up, then one column either side, then diagonally up.
const KICKS_180 = [[0, 0], [0, -1], [1, 0], [-1, 0], [1, -1], [-1, -1]];

export function getKicks(type, from, to) {
  if (type === 'O') return [[0, 0]];
  if ((to - from + 4) % 4 === 2) return KICKS_180;
  const table = type === 'I' ? KICKS_I : KICKS_JLSTZ;
  return table[`${from}>${to}`];
}

// "7-bag" randomizer: every 7 pieces contain each type exactly once.
export function createBag(rng = Math.random) {
  let bag = [];
  return function next() {
    if (bag.length === 0) {
      bag = [...PIECE_TYPES];
      for (let i = bag.length - 1; i > 0; i--) {
        const j = Math.floor(rng() * (i + 1));
        [bag[i], bag[j]] = [bag[j], bag[i]];
      }
    }
    return bag.pop();
  };
}
