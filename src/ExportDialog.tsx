import { useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Check, ChevronRight, Folder, FolderOpen } from 'lucide-react'
import { cancelExport, chooseDestination, exportOne } from './bridge'
import type { FileEntry, MediaItem } from './types'
import './export.css'

type Outcome = { target: string | null } | { error: string }
type Progress = { index: number; total: number; name: string }
type Job = { stop?: Promise<void> }

function filesFor(items: MediaItem[], originals: boolean) {
  const files = new Map<string, FileEntry>()
  for (const item of items) {
    if (!files.has(item.path)) files.set(item.path, item)
    if (originals && item.raw && !files.has(item.raw.path)) files.set(item.raw.path, item.raw)
  }
  return [...files.values()]
}

function resultLabel(outcome?: Outcome) {
  if (!outcome) return '已取消'
  if ('error' in outcome) return outcome.error
  if (outcome.target === null) return '已跳过重名文件'
  return `已导出为 ${outcome.target.split(/[\\/]/).pop()}`
}

export function ExportDialog({ items, onClose }: { items: MediaItem[]; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const job = useRef<Job | null>(null)
  const [selection] = useState(() => items.slice())
  const [originals, setOriginals] = useState(false)
  const [folder, setFolder] = useState('')
  const [choosing, setChoosing] = useState(false)
  const [skip, setSkip] = useState(false)
  const [message, setMessage] = useState('')
  const [progress, setProgress] = useState<Progress | null>(null)
  const [stopping, setStopping] = useState(false)
  const [results, setResults] = useState<Map<string, Outcome> | null>(null)
  const files = useMemo(() => filesFor(selection, originals), [selection, originals])
  const first = files[0]?.name ?? ''
  const suffix = first.slice(first.lastIndexOf('.'))
  const [stem, setStem] = useState(() => first.slice(0, -suffix.length))
  const invalid = files.length === 1 && (!stem.trim() || stem.trimStart().startsWith('.') ||
    /[\\/:<>"|?*\p{Cc}\u202a-\u202e\u2066-\u2069]/u.test(stem))
  const ready = !!folder && files.length > 0 && !invalid && !choosing
  const running = !!progress

  useLayoutEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => {
      element.close()
      if (job.current && !job.current.stop) job.current.stop = cancelExport().catch(() => {})
    }
  }, [])

  useLayoutEffect(() => {
    if (!choosing) dialog.current?.querySelector<HTMLButtonElement>('[data-focus]')?.focus()
  }, [running, results, choosing])

  async function choose() {
    setChoosing(true)
    setMessage('')
    try {
      const path = await chooseDestination()
      if (path) setFolder(path)
    } catch (error) {
      setMessage(String(error))
    } finally {
      setChoosing(false)
    }
  }

  function cancel() {
    const active = job.current
    if (!active) {
      if (!choosing) onClose()
      return
    }
    if (active.stop) return
    setStopping(true)
    active.stop = cancelExport().catch(error => setMessage(`无法中断当前文件：${error}`))
  }

  async function run(batch: FileEntry[]) {
    if (!ready || job.current || !batch.length) return
    const active: Job = {}
    job.current = active
    setMessage('')
    const outcomes = new Map(results)
    const name = files.length === 1 ? stem + suffix : undefined
    for (const [index, file] of batch.entries()) {
      if (active.stop) break
      setProgress({ index, total: batch.length, name: file.name })
      try {
        const target = await exportOne(file, folder, skip, name)
        outcomes.set(file.path, { target })
      } catch (error) {
        if (active.stop) outcomes.delete(file.path)
        else outcomes.set(file.path, { error: String(error) })
      }
    }
    if (active.stop) await active.stop
    job.current = null
    setStopping(false)
    setProgress(null)
    setResults(outcomes)
  }

  function summary(outcomes: Map<string, Outcome>) {
    const failed = files.filter(file => {
      const outcome = outcomes.get(file.path)
      return outcome && 'error' in outcome
    })
    const pending = files.filter(file => !outcomes.has(file.path))
    const skipped = [...outcomes.values()].filter(outcome => 'target' in outcome && outcome.target === null).length
    const copied = outcomes.size - skipped - failed.length
    return <>
      <div role="status">完成 {copied} · 跳过 {skipped} · 失败 {failed.length} · 已取消 {pending.length}</div>
      <ul className="export-list" aria-label="导出结果">
        {files.map(file => {
          const outcome = outcomes.get(file.path)
          return <li key={file.path}>
            <span title={file.path}>{file.path}</span>
            <small className={outcome && 'error' in outcome ? 'export-warning' : undefined}>
              {resultLabel(outcome)}
            </small>
          </li>
        })}
      </ul>
      <div className="export-actions">
        {!!failed.length && <button onClick={() => run(failed)}>仅重试失败项</button>}
        {!!pending.length && <button onClick={() => run(pending)}>继续未完成项</button>}
        <button data-focus className="export-primary" onClick={onClose}><Check size={16} />完成</button>
      </div>
    </>
  }

  return <dialog ref={dialog} className="export-dialog" aria-labelledby="export-title"
    onKeyDown={event => event.stopPropagation()} onKeyUp={event => event.stopPropagation()}
    onCancel={event => { event.preventDefault(); cancel() }}>
    <div className="export-body">
      <div className="export-row">
        <h2 id="export-title">导出副本</h2>
        <span>{selection.length} 项 · {files.length} 个文件</span>
      </div>
      <div className="export-row export-folder">
        <Folder size={18} />
        <span title={folder}>{folder || '请选择目标文件夹'}</span>
        {!running && !results && <button disabled={choosing} onClick={choose} data-focus={folder ? undefined : true}>
          <FolderOpen size={16} />{folder ? '更改…' : '选择…'}
        </button>}
      </div>
      {message && <div className="export-warning" role="alert">{message}</div>}
      {progress ? <>
        <div className="export-row" role="status">
          <span title={progress.name}>{progress.name}</span>
          <span>{progress.index} / {progress.total}</span>
        </div>
        <progress value={progress.index} max={progress.total} aria-label="已处理文件" />
        <div className="export-actions">
          <button onClick={cancel} data-focus aria-disabled={stopping}>{stopping ? '正在取消…' : '取消导出'}</button>
        </div>
      </> : results ? summary(results) : <form onSubmit={event => { event.preventDefault(); void run(files) }}>
        {selection.some(item => item.raw) && <div className="export-row" role="group" aria-label="导出内容">
          导出内容
          <div className="export-switch">
            <button type="button" aria-pressed={!originals} onClick={() => setOriginals(false)}>主文件</button>
            <button type="button" aria-pressed={originals} onClick={() => setOriginals(true)}>全部原件（含 RAW）</button>
          </div>
        </div>}
        {files.length === 1 && <label className="export-row" title={files[0].path}>文件名
          <input value={stem} aria-invalid={invalid} spellCheck={false} onChange={event => setStem(event.target.value)} />
          <span>{suffix}</span>
        </label>}
        {files.length > 1 && <details>
          <summary><ChevronRight size={15} />核对文件清单</summary>
          <ul className="export-list">
            {files.map(file => <li key={file.path}><span title={file.path}>{file.path}</span></li>)}
          </ul>
        </details>}
        <label className="export-row">遇到重名
          <select value={skip ? 'skip' : 'number'} onChange={event => setSkip(event.target.value === 'skip')}>
            <option value="number">自动编号，保留两份</option>
            <option value="skip">跳过</option>
          </select>
        </label>
        <small className={invalid ? 'export-warning' : undefined}>
          {invalid ? '请输入有效的文件名，不能以点开头或包含路径。' : '只复制文件，不会覆盖或删除原件。'}
        </small>
        <div className="export-actions">
          <button type="button" onClick={cancel} disabled={choosing}>取消</button>
          <button type="submit" className="export-primary" disabled={!ready} data-focus={ready || undefined}>导出</button>
        </div>
      </form>}
    </div>
  </dialog>
}
