// Drawing on <canvas>.
import { COLS, ROWS, HIDDEN } from './board.js';
import { SHAPES, COLORS, ID_TYPE } from './pieces.js';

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
      if (id) drawCell(ctx, c * cell, (r - HIDDEN) * cell, cell, COLORS[ID_TYPE[id]]);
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
