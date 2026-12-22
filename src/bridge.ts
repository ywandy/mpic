import type { Confirmation, TrashResult, trashTargets } from './trash'
import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import type { FileEntry, MediaInfo, Settings, Library, Mark, Quick, RawCandidate, ViewerSeed, LibraryChange } from './types'

export interface Scan { files: FileEntry[]; skipped: number }
export type Opened = { folders: string[] } | (Scan & { folder?: string; clipboard?: boolean; external: string }) | null

export const mediaURL = (file: FileEntry, limit: number) =>
  convertFileSrc(`${limit}:${file.version}:${file.path}`, 'media')
export const getInfo = (file: FileEntry) => invoke<MediaInfo>('info', { file })
export const children = (path: string) => invoke<string[]>('children', { path })
export const chooseDestination = () => invoke<string | null>('choose', { kind: 'destination' })
export const exportOne = (file: FileEntry, folder: string, skip: boolean, name?: string) =>
  invoke<string | null>('export_one', { file, folder, skip, name })
export const cancelExport = () => invoke<void>('cancel_export')
export const loadLibrary = () => invoke<Library>('load_library')
export interface UpdateInfo { version: string; can_install: boolean }
export const checkUpdate = () => invoke<UpdateInfo | null>('check_update')
export const installUpdate = (version: string) => invoke<void>('install_update', {version})
export const setPairState = (jpg: FileEntry, raw: FileEntry, separate: boolean) =>
  invoke<void>('set_pair_state', { jpg, raw, separate })
export const saveSettings = (settings: Partial<Settings>) => invoke<LibraryChange>('save_settings', { settings })
export const clearThumbnailCache = () => invoke<void>('clear_thumbnail_cache')
export const recordChange = (action: 'change' | 'visit' | 'undo' | 'forget', files: FileEntry[], options: {mark?: Mark; stars?: number; path?: string} = {}, pairs: string[][] = []) =>
  invoke<{change: LibraryChange; focus?: string; target?: [string,string]}>('records', { action, files, pairs, ...options })
export const choose = (kind: 'file' | 'folder') => invoke<Opened>('choose', { kind })
export const pendingFiles = () => invoke<Opened>('pending_files')
export const scan = (folder: string, recursive: boolean, ticket: number, preview: boolean) => invoke<Scan & { directories: string[]; rawCandidates: RawCandidate[] }>('scan', { folder, recursive, ticket, preview })
export const cancelScan = (ticket: number) => invoke<void>('cancel_scan', { ticket })
export const collection = (name: Quick, ticket: number) => invoke<Scan>('collection', { name, ticket })
export const refreshFiles = (files: FileEntry[]) => invoke<Scan>('refresh_files', { files })
export const copyFiles = (files: FileEntry[], mode: string) => invoke<void>('copy_files', { files, mode })
export const paste = () => invoke<Opened>('paste')
export const openViewer = (seed: ViewerSeed) => invoke<void>('open_viewer', { seed })
export const takeViewerSeed = () => invoke<ViewerSeed | null>('take_viewer_seed')
export const showGallery = () => invoke<void>('show_gallery')
export const setDefault = (suffix: string) => invoke<void>('set_default', { suffix })
export const notifyError = (message: unknown) => window.dispatchEvent(new CustomEvent('mpic-error', {detail: String(message)}))
export function reveal(file: FileEntry) { void invoke('reveal', { file }).catch(notifyError) }
export function startDrag(files: FileEntry[]) { void invoke('drag_files', { files }).catch(notifyError) }
export const prepareTrash = (targets: ReturnType<typeof trashTargets>) => invoke<Confirmation>('prepare_trash', { targets })
export const cancelTrash = (id: string) => invoke<void>('cancel_trash', { id })
export const moveToTrash = (id: string, selected: number[]) => invoke<TrashResult>('move_to_trash', { id, selected })
