import {
  AmbientLight, BufferGeometry, Color, DirectionalLight, EdgesGeometry, Float32BufferAttribute,
  GridHelper, Group, LineBasicMaterial, LineSegments, Mesh, MeshStandardMaterial, OrthographicCamera,
  MOUSE, Scene, TOUCH, Vector3, WebGLRenderer,
} from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import type { Preview } from './preview'

export type View = 'iso' | 'top' | 'front' | 'side' | 'actual'

const VIEWS: Record<View, Vector3> = {
  iso: new Vector3(1.05, -1.45, 1.05),
  top: new Vector3(0, 0, 1),
  front: new Vector3(0, -1, 0),
  side: new Vector3(1, 0, 0),
  actual: new Vector3(0, 0, 1),
}

export function createViewer(canvas: HTMLCanvasElement) {
  const renderer = new WebGLRenderer({ canvas, antialias: true })
  renderer.setPixelRatio(Math.min(2, window.devicePixelRatio))
  const css = getComputedStyle(document.documentElement)
  const color = (token: string) => new Color(css.getPropertyValue(token).trim())
  const scene = new Scene()
  scene.background = color('--bg-primary')
  const camera = new OrthographicCamera(-50, 50, 50, -50, 0.01, 2000)
  camera.up.set(0, 0, 1)
  camera.position.set(75, -85, 65)
  const orbit = new OrbitControls(camera, canvas)
  orbit.minZoom = 0.35
  orbit.maxZoom = 8
  orbit.listenToKeyEvents(canvas)
  const object = new Group()
  const material = (token: string) => new MeshStandardMaterial({
    color: color(token), roughness: 0.65, metalness: 0.08,
  })
  const materials = {
    model: material('--accent'), upper: material('--accent-muted'), servo: material('--text-secondary'),
    horn: material('--av-verdigris-frost'), bolt: material('--text-tertiary'), insert: material('--av-warning'),
  }
  function partMaterial(id: string) {
    if (id === 'gimbal_base_upper') return materials.upper
    if (id.startsWith('sg90s_')) return materials.servo
    if (id.includes('servo_horn')) return materials.horn
    if (id.startsWith('m3_bolt')) return materials.bolt
    if (id.startsWith('m3_insert')) return materials.insert
    return materials.model
  }
  const outlineMaterial = new LineBasicMaterial({
    color: color('--text-secondary'), transparent: true, opacity: 0.40,
  })
  const grid = new GridHelper(360, 72, color('--border-strong'), color('--surface-subtle'))
  grid.rotation.x = Math.PI / 2
  const key = new DirectionalLight(color('--surface'), 3.0)
  key.position.set(-30, -40, 90)
  const fill = new DirectionalLight(color('--bg-primary'), 0.8)
  fill.position.set(40, 35, 25)
  scene.add(object, grid, key, fill, new AmbientLight(color('--surface'), 1.2))
  const center = new Vector3()
  let span = 65
  let currentModel: Preview['model'] | undefined
  let view: View = 'iso'
  let screenScale: number | undefined

  const draw = () => renderer.render(scene, camera)
  const resize = () => {
    const bounds = canvas.getBoundingClientRect()
    const width = Math.max(1, bounds.width)
    const height = Math.max(1, bounds.height)
    const aspect = width / height
    const visibleHeight = screenScale ? height / screenScale : span * height / Math.min(width / 0.8, height)
    const half = visibleHeight / 2
    camera.left = -half * aspect
    camera.right = half * aspect
    camera.top = half
    camera.bottom = -half
    camera.updateProjectionMatrix()
    const pixelRatio = Math.min(2, window.devicePixelRatio)
    if (renderer.getPixelRatio() !== pixelRatio) renderer.setPixelRatio(pixelRatio)
    renderer.setSize(width, height, false)
    draw()
  }
  const fit = () => {
    const direction = camera.position.clone().sub(orbit.target).normalize()
    orbit.target.copy(center)
    camera.position.copy(center).addScaledVector(direction, 150)
    camera.zoom = 1
    camera.updateProjectionMatrix()
    orbit.update()
    draw()
  }
  const setView = (nextView: View, pixelsPerMm?: number) => {
    const actual = nextView === 'actual'
    const previousActual = view === 'actual'
    view = nextView
    screenScale = actual ? pixelsPerMm : undefined
    orbit.enableZoom = !actual
    orbit.enableRotate = !actual
    orbit.mouseButtons.LEFT = actual ? MOUSE.PAN : MOUSE.ROTATE
    orbit.touches.ONE = actual ? TOUCH.PAN : TOUCH.ROTATE
    grid.visible = !actual
    if (actual || previousActual) camera.zoom = 1
    const overhead = view === 'top' || actual
    camera.up.set(0, overhead ? 1 : 0, overhead ? 0 : 1)
    orbit.target.copy(center)
    camera.position.copy(center).addScaledVector(VIEWS[view].clone().normalize(), 150)
    orbit.update()
    resize()
  }

  function clearMesh() {
    for (const child of object.children) {
      if (child instanceof Mesh || child instanceof LineSegments) child.geometry.dispose()
    }
    object.clear()
  }

  function setPreview(preview: Preview | undefined) {
    clearMesh()
    if (!preview) {
      draw()
      return
    }
    const parts = preview.parts ?? (preview.mesh ? [{ id: '', mesh: preview.mesh }] : [])
    for (const { id, mesh } of parts) {
      const geometry = new BufferGeometry()
      geometry.setAttribute('position', new Float32BufferAttribute(mesh.positions, 3))
      geometry.setIndex(mesh.indices)
      geometry.computeVertexNormals()
      object.add(new Mesh(geometry, partMaterial(id)), new LineSegments(new EdgesGeometry(geometry, 32), outlineMaterial))
    }
    const minimum = new Vector3(...preview.bounds.min)
    const maximum = new Vector3(...preview.bounds.max)
    const nextCenter = new Vector3().addVectors(minimum, maximum).multiplyScalar(0.5)
    if (currentModel === preview.model && view === 'actual') {
      const delta = nextCenter.clone().sub(center)
      camera.position.add(delta)
      orbit.target.add(delta)
      orbit.update()
    }
    center.copy(nextCenter)
    grid.position.set(center.x, center.y, minimum.z - 0.25)
    span = Math.max(10, maximum.distanceTo(minimum) * 1.32)
    resize()
    if (currentModel !== preview.model) {
      fit()
      currentModel = preview.model
    }
    draw()
  }

  const observer = new ResizeObserver(resize)
  observer.observe(canvas)
  orbit.addEventListener('change', draw)
  resize()

  return {
    setPreview,
    setView,
    fit,
    zoom(factor: number) {
      if (view === 'actual') return
      camera.zoom = Math.max(orbit.minZoom, Math.min(orbit.maxZoom, camera.zoom * factor))
      camera.updateProjectionMatrix()
      draw()
    },
    dispose() {
      observer.disconnect()
      orbit.removeEventListener('change', draw)
      orbit.dispose()
      clearMesh()
      Object.values(materials).forEach((surface) => surface.dispose())
      outlineMaterial.dispose()
      grid.dispose()
      renderer.dispose()
    },
  }
}
