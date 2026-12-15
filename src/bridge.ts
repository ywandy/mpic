import { convertFileSrc, invoke } from '@tauri-apps/api/core'
import type { FileEntry, MediaInfo, Settings, Library, Mark, Quick } from './types'

export interface Scan { files: FileEntry[]; skipped: number }
export type Opened = { folders: string[] } | (Scan & { folder?: string; clipboard?: boolean }) | null

export const mediaURL = (file: FileEntry, limit: number) =>
  convertFileSrc(`${limit}:${file.version}:${file.path}`, 'media')
export const getInfo = (file: FileEntry) => invoke<MediaInfo>('info', { file })
export const children = (path: string) => invoke<string[]>('children', { path })
export const chooseDestination = () => invoke<string | null>('choose', { kind: 'destination' })
export const exportOne = (file: FileEntry, folder: string, skip: boolean, name?: string) =>
  invoke<string | null>('export_one', { file, folder, skip, name })
export const cancelExport = () => invoke<void>('cancel_export')
export const loadLibrary = () => invoke<Library>('load_library')
export const checkUpdate = () => invoke<string | null>('check_update')
export const installUpdate = (version: string) => invoke<void>('install_update', {version})
export const saveSettings = (settings: Settings) => invoke<void>('save_settings', { settings })
export const recordChange = (action: 'change' | 'visit' | 'undo' | 'forget', files: FileEntry[], options: {mark?: Mark; stars?: number; path?: string} = {}, pairs: string[][] = []) =>
  invoke<{library: Library; focus?: string}>('records', { action, files, pairs, ...options })
export const choose = (kind: 'file' | 'folder') => invoke<Opened>('choose', { kind })
export const pendingFiles = () => invoke<Opened>('pending_files')
export const scan = (folder: string, recursive: boolean, ticket: number) => invoke<Scan & { directories: string[] }>('scan', { folder, recursive, ticket })
export const cancelScan = (ticket: number) => invoke<void>('cancel_scan', { ticket })
export const collection = (name: Quick) => invoke<Scan>('collection', { name })
export const refreshFiles = (files: FileEntry[]) => invoke<Scan>('refresh_files', { files })
export const copyFiles = (files: FileEntry[], mode: string) => invoke<void>('copy_files', { files, mode })
export const paste = () => invoke<Opened>('paste')
export const releaseClipboard = () => invoke<void>('release_clipboard')
export const setDefault = (suffix: string) => invoke<void>('set_default', { suffix })
export const notifyError = (message: unknown) => window.dispatchEvent(new CustomEvent('mpic-error', {detail: String(message)}))
export function reveal(file: FileEntry) { void invoke('reveal', { file }).catch(notifyError) }
export function startDrag(files: FileEntry[]) { void invoke('drag_files', { files }).catch(notifyError) }
