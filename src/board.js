export const COLS = 10;
export const ROWS = 20; // visible rows
export const HIDDEN = 2; // rows above the visible area where pieces spawn
export const TOTAL_ROWS = ROWS + HIDDEN;

// 0 = empty cell, other values = piece id (see TYPE_ID in pieces.js)
// Row 0 is the top hidden row; row TOTAL_ROWS - 1 is the bottom.
export function createBoard() {
  return Array.from({ length: TOTAL_ROWS }, () => Array(COLS).fill(0));
}

// True if the matrix placed at (x, y) overlaps a wall, the ceiling, the floor or a filled cell.
// The ceiling is the top of the hidden rows: a wall kick must never lift a piece above the board
// (merge() would then write to a row that does not exist).
export function collides(board, matrix, x, y) {
  for (let r = 0; r < matrix.length; r++) {
    for (let c = 0; c < matrix[r].length; c++) {
      if (!matrix[r][c]) continue;
      const bx = x + c;
      const by = y + r;
      if (bx < 0 || bx >= COLS || by < 0 || by >= TOTAL_ROWS) return true;
      if (board[by][bx]) return true;
    }
  }
  return false;
}

// Write the piece into the board. Returns the list of board rows it touched.
export function merge(board, matrix, x, y, id) {
  const rows = new Set();
  for (let r = 0; r < matrix.length; r++) {
    for (let c = 0; c < matrix[r].length; c++) {
      if (!matrix[r][c]) continue;
      board[y + r][x + c] = id;
      rows.add(y + r);
    }
  }
  return [...rows];
}

// Remove full rows and shift everything above down. Returns number of cleared rows.
export function clearLines(board) {
  let cleared = 0;
  for (let y = TOTAL_ROWS - 1; y >= 0; y--) {
    if (board[y].every((v) => v !== 0)) {
      board.splice(y, 1);
      board.unshift(Array(COLS).fill(0));
      cleared++;
      y++; // re-check the same index, which now holds the row that was above
    }
  }
  return cleared;
}
