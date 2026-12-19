// Runs before first paint so the stored or system theme applies without a flash.
try {
  const stored = JSON.parse(localStorage.getItem('vvs.theme'))
  document.documentElement.dataset.theme =
    stored || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark')
} catch {
  document.documentElement.dataset.theme = 'dark'
}
