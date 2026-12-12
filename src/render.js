// Drawing on <canvas>.
import { COLS, ROWS, HIDDEN } from './board.js';
import { SHAPES, COLORS, ID_TYPE } from './pieces.js';

const GARBAGE_COLOR = '#7b8194'; // gray rows sent by the opponent

// Match the canvas pixel size to its on-screen size (sharp on high-DPI phones).
export function fitCanvas(canvas, cssWidth, cssHeight) {
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(cssWidth * dpr);
  canvas.height = Math.round(cssHeight * dpr);
  const ctx = canvas.getContext('2d');
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  return ctx;
}

function drawCell(ctx, x, y, size, color) {
  const pad = Math.max(1, size * 0.04);
  ctx.fillStyle = color;
  ctx.fillRect(x + pad, y + pad, size - pad * 2, size - pad * 2);
  // light top edge, dark bottom edge
  ctx.fillStyle = 'rgba(255,255,255,0.28)';
  ctx.fillRect(x + pad, y + pad, size - pad * 2, size * 0.14);
  ctx.fillStyle = 'rgba(0,0,0,0.22)';
  ctx.fillRect(x + pad, y + size - pad - size * 0.12, size - pad * 2, size * 0.12);
}

// Ghost (landing preview) opacity, 0..1. Set from the control settings.
let ghostAlpha = 0.45;
export function setGhostAlpha(a) { ghostAlpha = Math.min(1, Math.max(0, a)); }

function drawGhostCell(ctx, x, y, size, color) {
  if (ghostAlpha <= 0) return;
  const pad = Math.max(1, size * 0.08);
  ctx.strokeStyle = color;
  ctx.globalAlpha = ghostAlpha;
  ctx.lineWidth = Math.max(1, size * 0.06);
  ctx.strokeRect(x + pad, y + pad, size - pad * 2, size - pad * 2);
  ctx.globalAlpha = 1;
}

export function drawBoard(ctx, game, cell) {
  const w = COLS * cell;
  const h = ROWS * cell;
  ctx.clearRect(0, 0, w, h);

  // grid
  ctx.strokeStyle = 'rgba(255,255,255,0.05)';
  ctx.lineWidth = 1;
  for (let x = 1; x < COLS; x++) {
    ctx.beginPath(); ctx.moveTo(x * cell + 0.5, 0); ctx.lineTo(x * cell + 0.5, h); ctx.stroke();
  }
  for (let y = 1; y < ROWS; y++) {
    ctx.beginPath(); ctx.moveTo(0, y * cell + 0.5); ctx.lineTo(w, y * cell + 0.5); ctx.stroke();
  }

  // locked cells (skip the hidden rows)
  for (let r = HIDDEN; r < game.board.length; r++) {
    for (let c = 0; c < COLS; c++) {
      const id = game.board[r][c];
      if (id) drawCell(ctx, c * cell, (r - HIDDEN) * cell, cell, COLORS[ID_TYPE[id]] ?? GARBAGE_COLOR);
    }
  }

  if (game.over || !game.piece) return;
  const { type, rot, x, y } = game.piece;
  const m = SHAPES[type][rot];
  const color = COLORS[type];
  const gy = game.ghostY();

  for (let r = 0; r < m.length; r++) {
    for (let c = 0; c < m[r].length; c++) {
      if (!m[r][c]) continue;
      if (gy + r >= HIDDEN) drawGhostCell(ctx, (x + c) * cell, (gy + r - HIDDEN) * cell, cell, color);
    }
  }
  for (let r = 0; r < m.length; r++) {
    for (let c = 0; c < m[r].length; c++) {
      if (!m[r][c]) continue;
      if (y + r >= HIDDEN) drawCell(ctx, (x + c) * cell, (y + r - HIDDEN) * cell, cell, color);
    }
  }
}

// Draw a piece centered in a box (for HOLD / NEXT panels).
export function drawMini(ctx, type, boxX, boxY, boxW, boxH, dim = false) {
  if (!type) return;
  const m = SHAPES[type][0];
  const cells = [];
  m.forEach((row, r) => row.forEach((v, c) => v && cells.push([c, r])));
  const minC = Math.min(...cells.map((p) => p[0]));
  const maxC = Math.max(...cells.map((p) => p[0]));
  const minR = Math.min(...cells.map((p) => p[1]));
  const maxR = Math.max(...cells.map((p) => p[1]));
  const size = Math.min(boxW / 4.2, boxH / 2.6);
  const ox = boxX + (boxW - (maxC - minC + 1) * size) / 2;
  const oy = boxY + (boxH - (maxR - minR + 1) * size) / 2;
  ctx.globalAlpha = dim ? 0.35 : 1;
  for (const [c, r] of cells) drawCell(ctx, ox + (c - minC) * size, oy + (r - minR) * size, size, COLORS[type]);
  ctx.globalAlpha = 1;
}

// Versus: red bar on the left edge of the board = garbage rows about to rise.
export function drawGarbageMeter(ctx, lines, cell) {
  if (lines <= 0) return;
  const h = Math.min(lines, ROWS) * cell;
  const w = Math.max(4, cell * 0.2);
  const bottom = ROWS * cell;
  ctx.fillStyle = 'rgba(10, 11, 14, 0.6)';
  ctx.fillRect(0, bottom - h - 2, w + 2, h + 2);
  ctx.fillStyle = '#ff5468';
  ctx.fillRect(0, bottom - h, w, h);
  // one notch per row, so the number of rows can be counted
  ctx.fillStyle = 'rgba(10, 11, 14, 0.55)';
  for (let i = 1; i < Math.min(lines, ROWS); i++) ctx.fillRect(0, bottom - i * cell - 0.5, w, 1);
}

// Versus: the friend's board. rows = visible rows of cell ids (or null: nobody there yet).
// Small (phone top row): flat squares. Big (next to my board on a laptop): same look as my board.
export function drawOpponent(ctx, rows, w, h, out = false) {
  ctx.clearRect(0, 0, w, h);
  const size = Math.min(w / COLS, h / ROWS);
  const ox = (w - size * COLS) / 2;
  const big = size >= 12;
  if (big) {
    ctx.strokeStyle = 'rgba(255,255,255,0.05)';
    ctx.lineWidth = 1;
    for (let x = 1; x < COLS; x++) {
      ctx.beginPath(); ctx.moveTo(ox + x * size + 0.5, 0); ctx.lineTo(ox + x * size + 0.5, ROWS * size); ctx.stroke();
    }
    for (let y = 1; y < ROWS; y++) {
      ctx.beginPath(); ctx.moveTo(ox, y * size + 0.5); ctx.lineTo(ox + COLS * size, y * size + 0.5); ctx.stroke();
    }
  }
  if (!rows) return;
  ctx.globalAlpha = out ? 0.3 : 1; // out of the round: faded
  for (let r = 0; r < rows.length && r < ROWS; r++) {
    for (let c = 0; c < COLS; c++) {
      const id = rows[r][c];
      if (!id) continue;
      const color = COLORS[ID_TYPE[id]] ?? GARBAGE_COLOR;
      if (big) {
        drawCell(ctx, ox + c * size, r * size, size, color);
      } else {
        ctx.fillStyle = color;
        ctx.fillRect(ox + c * size, r * size, Math.ceil(size), Math.ceil(size));
      }
    }
  }
  ctx.globalAlpha = 1;
}
