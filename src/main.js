// Stackfall entry point. Game loop will be implemented here.
import { createBoard, COLS, ROWS } from './board.js';

const canvas = document.getElementById('board');
const ctx = canvas.getContext('2d');
const board = createBoard();
const cell = canvas.width / COLS;

function draw() {
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.strokeStyle = '#222';
  for (let y = 0; y < ROWS; y++) {
    for (let x = 0; x < COLS; x++) {
      ctx.strokeRect(x * cell, y * cell, cell, cell);
    }
  }
}

draw();
console.log('Stackfall board ready', board.length, 'rows');
