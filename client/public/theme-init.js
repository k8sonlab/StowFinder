// Apply the saved theme before the first paint so a dark choice does not flash white.
// This is a separate file (not inline) so the Content-Security-Policy can disallow inline scripts.
try {
  var t = localStorage.getItem('inventory-theme');
  if (t === 'light' || t === 'dark') document.documentElement.setAttribute('data-theme', t);
} catch {
  // storage can be blocked (private mode): keep the default theme
}
