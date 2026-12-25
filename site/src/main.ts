import type { Viewer } from './viewer'

const calm = matchMedia('(prefers-reduced-motion: reduce)')

const reveal = new IntersectionObserver((entries) => {
  for (const { isIntersecting, target } of entries) {
    if (!isIntersecting) continue
    target.classList.add('is-in')
    reveal.unobserve(target)
  }
}, { rootMargin: '0px 0px -8% 0px' })
document.documentElement.dataset.ready = ''
document.querySelectorAll('[data-reveal]').forEach((node) => reveal.observe(node))

const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T
const stage = byId('stage')
const hint = byId('hint')
const controls = byId('controls')
const lift = byId<HTMLInputElement>('lift')
const turn = byId<HTMLButtonElement>('turn')

async function start() {
  hint.textContent = 'Loading the 3D model…'
  let viewer: Viewer
  try {
    const { mountViewer } = await import('./viewer')
    viewer = await mountViewer(stage, stage.dataset.model!)
  } catch (error) {
    console.warn('The 3D view did not start:', error)
    hint.textContent = 'The 3D view did not start here, so this is a still picture of the same model.'
    return
  }
  const { canvas } = viewer
  canvas.tabIndex = 0
  canvas.setAttribute('role', 'img')
  canvas.setAttribute('aria-label', '3D model of Amsterdam. Use the left and right arrow keys to turn it.')
  stage.append(canvas)
  stage.classList.add('is-live')
  controls.hidden = false
  hint.textContent = matchMedia('(pointer: coarse)').matches ? 'Swipe sideways to turn it.' : 'Drag to turn it.'

  const label = () => (turn.textContent = viewer.turning ? 'Stop turning' : 'Turn the slab')
  viewer.onStop = label
  viewer.turning = !calm.matches
  label()
  turn.addEventListener('click', () => {
    viewer.turning = !viewer.turning
    label()
  })
  lift.addEventListener('input', () => viewer.lift(lift.valueAsNumber / 100))
  // The browser restores slider positions on reload.
  if (lift.valueAsNumber) viewer.lift(lift.valueAsNumber / 100)
}

const near = new IntersectionObserver(([entry]) => {
  if (!entry.isIntersecting) return
  near.disconnect()
  void start()
}, { rootMargin: '300px' })
// The model waits until the page itself has arrived.
if (document.readyState === 'complete') near.observe(stage)
else addEventListener('load', () => near.observe(stage))
