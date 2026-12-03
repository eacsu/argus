import { AlertCircle, Check, Clock, LoaderCircle } from 'lucide-react'
import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import { BASE_EXPORTS, BASE_VIEWS, basePreview, type BaseView } from './assembly'
import type { ExportId } from './export'
import { ExportControl } from './ExportControl'
import { GenerateButton, Inspector, type InspectorProps } from './Inspector'
import { changeDraft, defaults, generate, getModels, parseDraft, PreviewError, SHORT_ARM_ADJUSTMENT, stateModel, type Draft, type Model, type ModelId, type Preview } from './preview'
import { DEFAULT_MODEL, followModelLink, modelPath, useModelPath } from './routing'
import { Viewport } from './Viewport'

interface ModelState {
  draft: Draft
  status: 'building' | 'ready' | 'failed'
  preview?: Preview
  error?: PreviewError
}

const medium = window.matchMedia('(max-width: 1023px)')
function subscribe(listener: () => void) {
  medium.addEventListener('change', listener)
  return () => medium.removeEventListener('change', listener)
}

const number = new Intl.NumberFormat('zh-CN', { maximumFractionDigits: 2 })
const shortArmStorage = 'argus.short-arm-adjustment'

function loadShortArmAdjustment(): number {
  try {
    const value = Number(sessionStorage.getItem(shortArmStorage))
    if (Number.isFinite(value)) return value
  } catch {
    // An unavailable session store still permits adjustment on the open page.
  }
  return 0
}

function withAdjustment(model: Model, draft: Draft, value: number): Draft {
  return model.fields.some(({ key }) => key === SHORT_ARM_ADJUSTMENT)
    ? { ...draft, [SHORT_ARM_ADJUSTMENT]: String(value) }
    : draft
}

function adjustmentField(model?: Model, parameters?: Preview['parameters']) {
  const field = model?.fields.find(({ key }) => key === SHORT_ARM_ADJUSTMENT)
  if (!field?.active_when) return field
  const [key, required] = field.active_when
  const choice = parameters?.[key] ?? model?.fields.find((entry) => entry.key === key)?.default
  return choice === required ? field : undefined
}

function draftFromParameters(parameters: Preview['parameters']): Draft {
  return Object.fromEntries(Object.entries(parameters).map(([key, value]) => [key, String(value)]))
}

function App() {
  const [models, setModels] = useState<Model[]>([])
  const [catalogError, setCatalogError] = useState(false)
  const [catalogAttempt, retryCatalog] = useState(0)
  const [states, setStates] = useState<Partial<Record<ModelId, ModelState>>>({})
  const [baseView, setBaseView] = useState<BaseView>('closed')
  const [savedAdjustment, setShortArmAdjustment] = useState(loadShortArmAdjustment)
  const inFlight = useRef(new Set<ModelId>())
  const dialog = useRef<HTMLDialogElement>(null)
  const parametersButton = useRef<HTMLButtonElement>(null)
  const narrow = useSyncExternalStore(subscribe, () => medium.matches)
  const pathname = useModelPath()
  const catalogAdjustment = adjustmentField(models.find(({ id }) => id === 'servo-horn-long'))
  const shortArmAdjustment = catalogAdjustment && savedAdjustment >= catalogAdjustment.minimum &&
    savedAdjustment <= catalogAdjustment.maximum ? savedAdjustment : 0

  const renderModel = useCallback((model: Model, draft: Draft, options?: { preserveDraft?: boolean; applyAdjustment?: boolean }) => {
    const id = stateModel(model.id)
    if (inFlight.current.has(id)) return
    const { values, errors } = parseDraft(model, draft)
    if (Object.keys(errors).length) return
    inFlight.current.add(id)
    void generate(id, values).then((preview) => {
      if (preview.model !== id) throw new PreviewError('返回结果与零件不匹配，请重试。')
      if (options?.applyAdjustment) {
        const value = preview.parameters[SHORT_ARM_ADJUSTMENT]
        setShortArmAdjustment(value)
        try {
          sessionStorage.setItem(shortArmStorage, String(value))
        } catch {
          // The applied adjustment remains available on the open page.
        }
      }
      setStates((current) => ({
        ...current, [id]: { draft: options?.preserveDraft ? current[id]?.draft ?? draft : draft, status: 'ready', preview },
      }))
    }).catch((error: unknown) => {
      const failure = error instanceof PreviewError ? error : new PreviewError('无法连接到生成服务，请重试。')
      setStates((current) => ({
        ...current, [id]: {
          ...current[id], draft: options?.preserveDraft ? current[id]?.draft ?? draft : draft, status: 'failed', error: failure,
        },
      }))
    }).finally(() => {
      inFlight.current.delete(id)
    })
  }, [])

  useEffect(() => {
    const request = new AbortController()
    getModels(request.signal).then((catalog) => {
      if (request.signal.aborted) return
      if (!catalog.length) throw new PreviewError('没有可预览的零件。')
      setModels(catalog)
    }).catch(() => { if (!request.signal.aborted) setCatalogError(true) })
    return () => request.abort()
  }, [catalogAttempt])

  const model = models.find((entry) => modelPath(entry.id) === pathname)
  const stateId = model && stateModel(model.id)
  const savedState = stateId && states[stateId]
  const generated = savedState?.preview?.parameters
  const needsAdjustment = Boolean(savedState?.status === 'ready' && generated && adjustmentField(model, generated) &&
    generated[SHORT_ARM_ADJUSTMENT] !== shortArmAdjustment)
  useEffect(() => {
    if (!model) return
    if (!savedState) renderModel(model, withAdjustment(model, defaults(model), shortArmAdjustment))
    if (needsAdjustment && generated) {
      renderModel(model, withAdjustment(model, draftFromParameters(generated), shortArmAdjustment), { preserveDraft: true })
    }
  }, [model, savedState, renderModel, shortArmAdjustment, needsAdjustment, generated])

  const modelName = model?.name
  useEffect(() => {
    dialog.current?.close()
    document.title = modelName ? `${modelName} · Argus 模型工作台` : 'Argus · 模型工作台'
  }, [modelName])

  const missingModel = Boolean(models.length && !model)
  const state: ModelState | undefined = model && (savedState ?? { draft: defaults(model), status: 'building' })
  const modelDraft = model && state && withAdjustment(model, state.draft, shortArmAdjustment)
  const parsed = model && modelDraft ? parseDraft(model, modelDraft) : { values: {}, errors: {} }
  const errors = { ...state?.error?.fields, ...parsed.errors }
  const isBuilding = state?.status === 'building' || needsAdjustment
  const result = state?.preview
  const splitBase = model?.id === 'base-split'
  const entireAssembly = model?.id === 'gimbal-assembly'
  const displayed = useMemo(() => splitBase && result ? basePreview(result, baseView) : result, [splitBase, result, baseView])
  const different = Boolean(result && model?.fields.some((field) => parsed.values[field.key] !== result.parameters[field.key]))
  const canGenerate = Boolean(state && !isBuilding && !Object.keys(parsed.errors).length &&
    (different || !result || state.error))
  const canReset = Boolean(model && modelDraft &&
    model.fields.some((field) => field.key !== SHORT_ARM_ADJUSTMENT && modelDraft[field.key] !== String(field.default)))
  const dimensions = displayed?.bounds.max.map((max, index) => number.format(max - displayed.bounds.min[index])).join(' × ')

  function updateDraft(update: (draft: Draft) => Draft) {
    if (!stateId) return
    setStates((current) => {
      const entry = current[stateId]
      if (!entry) return current
      return { ...current, [stateId]: { ...entry, error: undefined, draft: update(entry.draft) } }
    })
  }

  const inspector: Omit<InspectorProps, 'generate'> | undefined = model && modelDraft ? {
    model, draft: modelDraft, errors,
    building: isBuilding, canGenerate, canReset,
    change: (key, value) => updateDraft((draft) => changeDraft(model, draft, key, value)),
    reset: () => updateDraft(() => defaults(model)),
  } : undefined
  function submitPreview() {
    if (!model || !stateId || !modelDraft || !canGenerate || inFlight.current.has(stateId)) return
    setStates((current) => ({
      ...current, [stateId]: { ...current[stateId], draft: modelDraft, status: 'building', error: undefined },
    }))
    renderModel(model, modelDraft)
  }

  function applyShortArmAdjustment(value: number) {
    if (!model || !stateId || !result || isBuilding || inFlight.current.has(stateId) || value === shortArmAdjustment) return
    const draft = withAdjustment(model, draftFromParameters(result.parameters), value)
    setStates((current) => ({
      ...current, [stateId]: { ...current[stateId], draft: current[stateId]?.draft ?? draft, status: 'building', error: undefined },
    }))
    renderModel(model, draft, { preserveDraft: true, applyAdjustment: true })
  }

  const failure = state?.error
  const statusState = isBuilding ? 'building' : failure ? 'failed' : different ? 'draft' : 'ready'
  const status = isBuilding ? '正在生成…' : different ? '有未生成的修改' : result ? '预览已更新' : ''
  const StatusIcon = isBuilding ? LoaderCircle : different ? Clock : Check
  const statusContent = (
    <>
      <div className="preview-status" data-state={statusState} role="status">
        {failure ? (
          <details className="preview-failure">
            <summary className="preview-state"><AlertCircle aria-hidden />生成失败</summary>
            <p className="preview-error">{failure.message}</p>
          </details>
        ) : status && (
          <span className="preview-state"><StatusIcon aria-hidden className={isBuilding ? 'spinner' : undefined} />{status}</span>
        )}
        {result && (different || isBuilding || failure) && <span className="previous-label">视口显示上次生成结果</span>}
      </div>
      {failure && <p className="visually-hidden" role="alert">{failure.message}</p>}
    </>
  )

  const exportModels = splitBase ? BASE_EXPORTS : entireAssembly ? [{ id: 'gimbal-assembly' as const, name: '整机装配' }] :
    models.filter((entry) => entry.id !== 'base-split' && entry.id !== 'gimbal-assembly')
  const initialExport: ExportId[] = splitBase
    ? baseView === 'closed' ? BASE_EXPORTS.map(({ id }) => id) : [baseView === 'upper' ? 'base-upper' : 'base-lower']
    : model ? [model.id] : []

  function exportSettings(id: ExportId) {
    const key = id === 'base-lower' || id === 'base-upper' ? 'base-split' : stateModel(id)
    const parameters = states[key]?.preview?.parameters
    const field = adjustmentField(models.find((entry) => entry.id === key), parameters)
    if (field && (parameters?.[SHORT_ARM_ADJUSTMENT] ?? field.default) !== shortArmAdjustment) {
      return { parameters: { ...parameters, [SHORT_ARM_ADJUSTMENT]: shortArmAdjustment }, source: '短臂校准参数' }
    }
    return { parameters, source: parameters ? '当前预览' : '默认参数' }
  }

  const shortArmField = model?.id === 'servo-horn-long' ? adjustmentField(model) : undefined

  return (
    <div className="app-shell">
      <header className="topbar">
        <div className="brand">
          <img src="/argus-mark.svg" width="24" height="24" alt="" />
          <span>Argus</span>
        </div>
        <span className="workspace-name">模型工作台</span>
      </header>

      {!model || !inspector ? (
        <main className="catalog-state">
          <p role="status">{missingModel ? '找不到此零件。' : catalogError ? '无法加载模型列表。' : '正在加载模型…'}</p>
          {missingModel && <a className="secondary-button" href={modelPath(DEFAULT_MODEL)} onClick={followModelLink}>返回底座</a>}
          {catalogError && <button className="secondary-button" onClick={() => {
            setCatalogError(false)
            retryCatalog((attempt) => attempt + 1)
          }}>重试</button>}
        </main>
      ) : (
        <div className="workspace">
          <nav className="parts" aria-label="零件">
            <h2>零件</h2>
            <div className="parts-list">
              {models.map((entry) => (
                <a key={entry.id} href={modelPath(entry.id)} aria-current={model.id === entry.id ? 'page' : undefined}
                  onClick={followModelLink}>{entry.name}</a>
              ))}
            </div>
          </nav>

          <main className="workbench">
            <div className="preview-heading">
              <div>
                <h1>{model.name}</h1>
                <p className="dimensions" data-testid="model-dimensions">{dimensions ? dimensions + ' mm' : '外形尺寸待生成'}</p>
              </div>
              <div className="preview-heading-actions">
                <ExportControl key={model.id} initialSelection={initialExport} models={exportModels}
                  exportSettings={exportSettings} availableFormats={entireAssembly ? ['step'] : undefined} />
                {narrow && <button type="button" className="secondary-button" ref={parametersButton} aria-haspopup="dialog"
                  onClick={() => dialog.current?.showModal()}>参数</button>}
              </div>
            </div>

            <div className="model-workspace">
              <div className="preview-area">
                {splitBase && <div className="assembly-views" role="group" aria-label="底座视图">
                  {BASE_VIEWS.map(({ value, name }) => <button key={value} type="button" className="text-button"
                    aria-pressed={baseView === value} onClick={() => setBaseView(value)}>{name}</button>)}
                </div>}
                <Viewport key={model.id} name={model.name} preview={displayed} loading={isBuilding} status={statusContent}
                  shortArm={shortArmField && {
                    field: shortArmField, value: shortArmAdjustment, apply: applyShortArmAdjustment,
                  }} />
                {narrow && <div className="mobile-generate">
                  <GenerateButton building={isBuilding} disabled={!canGenerate} onClick={submitPreview} />
                </div>}
              </div>
              {narrow ? (
                <dialog className="parameters-dialog" ref={dialog} aria-labelledby="parameter-heading"
                  onClose={() => parametersButton.current?.focus()}>
                  <Inspector {...inspector} generate={submitPreview} close={() => dialog.current?.close()} />
                </dialog>
              ) : <aside className="parameter-rail"><Inspector {...inspector} generate={submitPreview} /></aside>}
            </div>
          </main>
        </div>
      )}
    </div>
  )
}

export default App
