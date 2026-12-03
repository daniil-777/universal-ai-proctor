// Applies the saved theme before first paint, so the page never flashes the wrong scheme.
// Kept as a same-origin file (not inline) so a strict Content-Security-Policy can stay in place.
;(function () {
  try {
    var raw = localStorage.getItem('docsight.studio.theme')
    var mode = raw ? JSON.parse(raw).state.mode : 'system'
    if (mode === 'light' || mode === 'dark') document.documentElement.dataset.theme = mode
  } catch {
    /* storage unavailable: follow the system setting */
  }
})()
