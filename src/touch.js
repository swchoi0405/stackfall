// Touch layout: real touch screens, or forced with ?touch=1 / #touch / window.name (used by preview.html).
// Kept as a separate file (not inline) so the Content-Security-Policy can forbid inline scripts.
if (matchMedia('(pointer: coarse)').matches || /touch/.test(location.search + location.hash + window.name)) {
  document.documentElement.classList.add('touch');
}
