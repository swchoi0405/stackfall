export const COLS = 10;
export const ROWS = 20;

// 0 = empty cell, other values = piece id
export function createBoard() {
  return Array.from({ length: ROWS }, () => Array(COLS).fill(0));
}
