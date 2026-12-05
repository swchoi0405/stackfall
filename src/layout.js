// Phone portrait (not the short Flip cover screen): grow the board until the page exactly fills the screen.
// CSS gives a safe first guess (--board-h); here we measure the space actually left
// over below the last row of buttons and hand it to the board.
// Like tuning a value on an Arduino: measure, adjust once, measure again.

const PHONE = matchMedia('(max-width: 600px) and (orientation: portrait) and (min-height: 521px)');

export function fitBoard() {
  const body = document.body;
  body.style.removeProperty('--board-h');
  if (!PHONE.matches) return;

  const app = document.querySelector('.app');
  const board = document.querySelector('.board-wrap');
  const widthLimit = (window.innerWidth - 20) * 2; // board is 1:2, keep 10px side margins
  const padBottom = parseFloat(getComputedStyle(app).paddingBottom) || 0;

  for (let i = 0; i < 2; i++) {
    let bottom = 0;
    for (const el of app.children) {
      const r = el.getBoundingClientRect();
      if (r.height > 0 && getComputedStyle(el).position !== 'fixed') bottom = Math.max(bottom, r.bottom + window.scrollY);
    }
    const slack = window.innerHeight - (bottom + padBottom);
    const current = board.getBoundingClientRect().height;
    const next = Math.floor(Math.min(current + slack, widthLimit));
    if (Math.abs(next - current) < 1) break;
    body.style.setProperty('--board-h', `${next}px`);
  }
}

let queued = false;
export function setupFitBoard() {
  const run = () => {
    if (queued) return;
    queued = true;
    requestAnimationFrame(() => { queued = false; fitBoard(); });
  };
  window.addEventListener('resize', run);
  window.visualViewport?.addEventListener('resize', run);
  PHONE.addEventListener('change', run);
  run();
  return run;
}
