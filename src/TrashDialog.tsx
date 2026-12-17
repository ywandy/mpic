import { useLayoutEffect, useRef, useState } from 'react'
import type { FileEntry } from './types'
import { manifest, statusLabels, summary, type Confirmation, type TrashResult } from './trash'
import { cancelTrash, moveToTrash } from './bridge'

export const bin = navigator.platform.startsWith('Win') ? '回收站' : '废纸篓'

function FileLine({ file, note }: { file: FileEntry; note?: string }) {
  return <li><strong>{file.name}</strong>{note && <em>{note}</em>}<div>{file.path}</div></li>
}

export function TrashDialog({ plan, close }: { plan: Confirmation; close: (notice?: string) => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const [include, setInclude] = useState(false)
  const [busy, setBusy] = useState(false)
  const submitted = useRef(false)
  const [result, setResult] = useState<TrashResult>()
  const { move, keep, optional } = manifest(plan, include)
  const uncertain = result?.results.some(row => row.status === 'unknown')
  useLayoutEffect(() => {
    if (!dialog.current?.open) dialog.current?.showModal()
    cancel.current?.focus({ preventScroll: true })
  }, [result])
  function dismiss() {
    if (busy) return
    if (!submitted.current) void cancelTrash(plan.id)
    close()
  }
  async function confirm() {
    if (submitted.current) return
    submitted.current = true
    setBusy(true)
    try {
      const response = await moveToTrash(plan.id, include ? optional : [])
      if (response.results.length !== move.length) throw new Error('系统返回的文件数与清单不符')
      if (response.results.every(row => row.status === 'moved')) {
        close(`已移到${bin}：${move.length} 个文件${response.warning ? '。' + response.warning : ''}`)
      } else setResult(response)
    } catch (error) {
      setResult({ results: move.map(file => ({ path: file.path, status: 'unknown' })), warning: String(error) })
    }
    finally { setBusy(false) }
  }
  return <dialog ref={dialog} className="preferences trash-dialog" aria-labelledby="trash-title"
    onCancel={event => { event.preventDefault(); dismiss() }}>
    {result ? <>
      <h2 id="trash-title">{summary(result.results)}</h2>
      {uncertain && <p role="alert">请先核对原位置和{bin}中的文件，确认去向前请勿重试。</p>}
      {result.warning && <p role="alert">{result.warning}</p>}
      <ul className="trash-list">{result.results.map(row => <li key={row.path}>
        <strong>{statusLabels[row.status]}</strong>{row.reason && <em>{row.reason}</em>}<div>{row.path}</div>
      </li>)}</ul>
      <footer><button ref={cancel} onClick={dismiss}>好</button></footer>
    </> : <>
      <h2 id="trash-title">移到{bin}？</h2>
      <p aria-live="polite">{plan.rows.length} 项，{move.length} 个文件</p>
      <div className="trash-list">
        <h3>将移走</h3><ul>{move.map(file => <FileLine key={file.key} file={file} />)}</ul>
        {keep.length > 0 && <><h3>保留</h3><ul>{keep.map(({ file, unconfirmed }) =>
          <FileLine key={file.key} file={file} note={unconfirmed ? '此处无法确认配对' : undefined} />)}</ul></>}
      </div>
      {!!optional.length && <label className="setting"><input type="checkbox" checked={include} disabled={busy}
        onChange={event => setInclude(event.target.checked)} />同时移走配对的 {plan.rows[optional[0]].other?.isRaw ? 'RAW' : 'JPG'}（{optional.length} 个）</label>}
      <p>可在{bin}中还原原件。移走后将清除对应的标记、星级和最近浏览记录。</p>
      <footer>
        <button ref={cancel} disabled={busy} onClick={dismiss}>取消</button>
        <button className="trash-confirm" disabled={busy} onClick={confirm}>{busy ? '正在移走…' : `移到${bin}`}</button>
      </footer>
    </>}
  </dialog>
}
