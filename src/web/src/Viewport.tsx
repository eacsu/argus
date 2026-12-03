import { Maximize, Minus, Plus } from 'lucide-react'
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react'
import type { ParameterField, Preview } from './preview'
import { useScreenCalibration } from './screenScale'
import { createViewer, type View } from './viewer'

const views: Array<{ id: View; label: string }> = [
  { id: 'iso', label: '等轴测' }, { id: 'top', label: '顶视' },
  { id: 'front', label: '前视' }, { id: 'side', label: '侧视' },
  { id: 'actual', label: '实物 1∶1' },
]

export function Viewport({ name, preview, loading, status, shortArm }: {
  name: string
  preview?: Preview
  loading: boolean
  status: ReactNode
  shortArm?: { field: ParameterField; value: number; apply: (value: number) => void }
}) {
  const canvas = useRef<HTMLCanvasElement>(null)
  const calibrationRuler = useRef<HTMLDivElement>(null)
  const viewer = useRef<ReturnType<typeof createViewer> | null>(null)
  const [view, setView] = useState<View>('iso')
  const [unavailable, setUnavailable] = useState(false)
  const [editingCalibration, setEditingCalibration] = useState(false)
  const { pixelsPerMm, calibrate } = useScreenCalibration()
  const ready = Boolean(preview) && !unavailable
  const actual = view === 'actual'
  const screenScale = actual ? pixelsPerMm : undefined
  const calibrating = actual && (!screenScale || editingCalibration)

  useEffect(() => {
    let mounted = true
    if (!canvas.current) return
    try {
      viewer.current = createViewer(canvas.current)
    } catch {
      queueMicrotask(() => { if (mounted) setUnavailable(true) })
    }
    return () => {
      mounted = false
      viewer.current?.dispose()
      viewer.current = null
    }
  }, [])

  useEffect(() => {
    viewer.current?.setPreview(preview)
  }, [preview])

  useEffect(() => {
    viewer.current?.setView(view, screenScale)
  }, [view, screenScale])

  function applyCalibration(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const input = event.currentTarget.elements.namedItem('length') as HTMLInputElement
    const width = calibrationRuler.current?.getBoundingClientRect().width ?? 0
    if (width <= 0 || !input.checkValidity()) return
    calibrate(width / input.valueAsNumber)
    setEditingCalibration(false)
  }

  function applyArmInput(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const input = event.currentTarget.elements.namedItem('adjustment') as HTMLInputElement
    if (input.checkValidity()) shortArm?.apply(input.valueAsNumber)
  }

  function moveShortArm(delta: number) {
    if (!shortArm) return
    const value = Number((shortArm.value + delta).toFixed(4))
    shortArm.apply(Math.max(shortArm.field.minimum, Math.min(shortArm.field.maximum, value)))
  }

  return (
    <section className="viewer" aria-label={name + '三维预览'}>
      <div className="viewer-tools">
        <div className="view-presets" role="group" aria-label="视角">
          {views.map((option) => (
            <button type="button" key={option.id} disabled={!ready} aria-pressed={view === option.id}
              onClick={() => { setView(option.id); setEditingCalibration(false) }}>
              {option.label}
            </button>
          ))}
        </div>
        <div className="view-actions" role="group" aria-label="视图操作">
          {actual ? <>
            {screenScale && <button type="button" className="scale-edit" aria-expanded={calibrating}
              onClick={() => setEditingCalibration(!editingCalibration)}>
              {calibrating ? '取消校准' : '校准屏幕'}
            </button>}
            <button type="button" disabled={!ready || calibrating} aria-label="居中" title="居中"
              onClick={() => viewer.current?.fit()}><Maximize /></button>
          </> : <>
            <button type="button" disabled={!ready} aria-label="缩小" title="缩小" onClick={() => viewer.current?.zoom(0.8)}><Minus /></button>
            <button type="button" disabled={!ready} aria-label="放大" title="放大" onClick={() => viewer.current?.zoom(1.25)}><Plus /></button>
            <button type="button" disabled={!ready} aria-label="适配视野" title="适配视野" onClick={() => viewer.current?.fit()}><Maximize /></button>
          </>}
        </div>
      </div>
      <div className="canvas-area" data-model={preview?.model} data-calibrating={calibrating}>
        <canvas ref={canvas} tabIndex={ready && !calibrating ? 0 : -1} aria-hidden={calibrating} aria-label={name + '模型'} />
        {calibrating && <form className="screen-calibration" aria-label="屏幕标尺校准" onSubmit={applyCalibration}>
          <p id="calibration-instructions">用尺量两条刻线之间的距离，输入尺上的读数。</p>
          <div className="calibration-ruler scale-ruler" ref={calibrationRuler} aria-hidden="true" />
          <div className="calibration-controls">
            <label htmlFor="calibration-length">实测长度</label>
            <input id="calibration-length" name="length" type="number" required min="0.1" step="any" inputMode="decimal"
              aria-describedby="calibration-unit calibration-instructions" />
            <span id="calibration-unit">mm</span>
            <button type="submit" className="primary-button">应用校准</button>
          </div>
        </form>}
        {!ready && <p className="canvas-message" role="status">
          {unavailable ? '当前浏览器无法启用三维预览。' : loading ? '正在生成预览…' : '当前没有可用的预览。'}
        </p>}
      </div>
      {ready && actual && !calibrating && shortArm && <form className="short-arm-controls" aria-label="短臂位置校准"
        onSubmit={applyArmInput}>
        <label htmlFor="short-arm-adjustment">{shortArm.field.label}</label>
        <div className="short-arm-stepper">
          <button type="button" className="icon-button" title="向七孔端移动 0.1 mm" aria-label="向七孔端移动 0.1 mm"
            disabled={loading || shortArm.value <= shortArm.field.minimum}
            onClick={() => moveShortArm(-0.1)}>
            <Minus />
          </button>
          <div className="number-field">
            <input id="short-arm-adjustment" key={shortArm.value} name="adjustment" type="number" inputMode="decimal" required step="any"
              min={shortArm.field.minimum} max={shortArm.field.maximum} defaultValue={shortArm.value}
              disabled={loading} aria-describedby="short-arm-unit short-arm-direction" />
            <span id="short-arm-unit">mm</span>
          </div>
          <button type="button" className="icon-button" title="向六孔端移动 0.1 mm" aria-label="向六孔端移动 0.1 mm"
            disabled={loading || shortArm.value >= shortArm.field.maximum}
            onClick={() => moveShortArm(0.1)}>
            <Plus />
          </button>
        </div>
        <button type="submit" className="secondary-button" disabled={loading}>应用位置</button>
        <span id="short-arm-direction">正值朝六孔端 · 0 为原位置</span>
      </form>}
      <div className="viewer-footer">
        {status}
        {ready && actual && !calibrating && screenScale && <div className="actual-size-readout">
          <span>拖动平移 · 比例锁定</span>
          <span className="scale-ruler" style={{ width: 10 * screenScale }} aria-hidden="true" />
          <span>10 mm</span>
        </div>}
        {ready && !actual && <div className="gesture-hint">
          <span className="pointer-hint">拖动旋转 · 右键拖动平移 · 滚轮缩放</span>
          <span className="touch-hint">单指旋转 · 双指平移或缩放</span>
        </div>}
      </div>
    </section>
  )
}
