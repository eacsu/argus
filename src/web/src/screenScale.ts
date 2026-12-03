import { useState, useSyncExternalStore } from 'react'

const STORAGE_KEY = 'argus.screen-scale'

interface Calibration {
  display: string
  pixelsPerMm: number
}

function displaySignature() {
  const { screen, devicePixelRatio, visualViewport } = window
  return [screen.width, screen.height, devicePixelRatio, visualViewport?.scale ?? 1].join(':')
}

function subscribeDisplay(notify: () => void) {
  let resolution = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
  function onResolutionChange() {
    resolution.removeEventListener('change', onResolutionChange)
    resolution = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`)
    resolution.addEventListener('change', onResolutionChange)
    notify()
  }
  resolution.addEventListener('change', onResolutionChange)
  window.addEventListener('focus', notify)
  window.addEventListener('resize', notify)
  window.visualViewport?.addEventListener('resize', notify)
  return () => {
    resolution.removeEventListener('change', onResolutionChange)
    window.removeEventListener('focus', notify)
    window.removeEventListener('resize', notify)
    window.visualViewport?.removeEventListener('resize', notify)
  }
}

function loadCalibration(): Calibration | undefined {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY) ?? 'null')
    if (typeof saved?.display === 'string' && Number.isFinite(saved.pixelsPerMm) && saved.pixelsPerMm > 0) {
      return saved
    }
  } catch {
    // Calibration is still available for the current view without storage.
  }
}

export function useScreenCalibration() {
  const display = useSyncExternalStore(subscribeDisplay, displaySignature)
  const [calibration, setCalibration] = useState(loadCalibration)

  function calibrate(pixelsPerMm: number) {
    const next = { display, pixelsPerMm }
    setCalibration(next)
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(next))
    } catch {
      // Keep the in-memory calibration when storage is unavailable.
    }
  }

  return { pixelsPerMm: calibration?.display === display ? calibration.pixelsPerMm : undefined, calibrate }
}
