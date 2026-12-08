import { applyTheme } from './topology.js'
applyTheme()
const pathname = location.pathname.replace(/\/$/, '') || '/'
if (!matchMedia('(prefers-reduced-motion: reduce)').matches) document.documentElement.classList.add('m-enter')
const legacy =
  /^#(overview|agents|infrastructure|resources|procurement|incidents|treasury|payments|analytics|workflows|policies|sessions|approvals|audit|chaos|api-keys|docs|notifications)$/.test(
    location.hash
  )
if (pathname === '/wallet') {
  await import('./wallet.js')
} else if ((pathname === '/' && !legacy) || pathname === '/login') {
  ;(await import('./landing.js')).startLanding(pathname === '/login')
} else {
  await import('./app.js')
}
