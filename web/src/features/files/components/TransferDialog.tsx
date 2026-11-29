import { useInfiniteQuery } from '@tanstack/react-query'
import { ChevronRight, Folder, FolderPlus, HardDrive, Home, MoveRight, Copy as CopyIcon } from 'lucide-react'
import { useMemo, useState, type FormEvent } from 'react'
import { notify } from '@/features/notifications'
import type { MyShare } from '@/features/portal'
import { FormField, SearchInput } from '@/shared/components'
import { cn } from '@/shared/lib/cn'
import { Button, Dialog, Input, Select, Spinner } from '@/shared/ui'
import { fileEntriesInfiniteQuery, useCreateFolder, type FileItem } from '../api'

interface TransferDialogProps {
  open: boolean
  mode: 'copy' | 'move'
  items: FileItem[]
  sourceShare: string
  sourcePath: string
  shares: MyShare[]
  pending: boolean
  onClose: () => void
  onConfirm: (destination: { share: string; path: string }, conflict: 'rename' | 'replace' | 'skip') => void
}

export function TransferDialog({
  open,
  mode,
  items,
  sourceShare,
  sourcePath,
  shares,
  pending,
  onClose,
  onConfirm,
}: TransferDialogProps) {
  const writableShares = useMemo(
    () => shares.filter((s) => s.level === 'write' || s.level === 'upload'),
    [shares],
  )
  const initialShare = writableShares.some((s) => s.name === sourceShare)
    ? sourceShare
    : (writableShares[0]?.name ?? sourceShare)

  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="md"
      title={
        mode === 'copy'
          ? `Copy ${items.length} item${items.length === 1 ? '' : 's'} to…`
          : `Move ${items.length} item${items.length === 1 ? '' : 's'} to…`
      }
      description="Browse to any writable share and folder, or create a new folder on the spot."
    >
      {open && (
        <TransferPickerBody
          key={`${mode}-${sourceShare}-${sourcePath}`}
          mode={mode}
          items={items}
          initialShare={initialShare}
          initialPath={initialShare === sourceShare ? sourcePath : ''}
          writableShares={writableShares}
          pending={pending}
          onClose={onClose}
          onConfirm={onConfirm}
        />
      )}
    </Dialog>
  )
}

function TransferPickerBody({
  mode,
  items,
  initialShare,
  initialPath,
  writableShares,
  pending,
  onClose,
  onConfirm,
}: {
  mode: 'copy' | 'move'
  items: FileItem[]
  initialShare: string
  initialPath: string
  writableShares: MyShare[]
  pending: boolean
  onClose: () => void
  onConfirm: (destination: { share: string; path: string }, conflict: 'rename' | 'replace' | 'skip') => void
}) {
  const [destShare, setDestShare] = useState(initialShare)
  const [destPath, setDestPath] = useState(initialPath)
  const [folderFilter, setFolderFilter] = useState('')
  const [conflict, setConflict] = useState<'rename' | 'replace' | 'skip'>('rename')
  const [creatingFolder, setCreatingFolder] = useState(false)
  const [newFolderName, setNewFolderName] = useState('')

  const entries = useInfiniteQuery(fileEntriesInfiniteQuery(destShare, destPath))
  const createFolder = useCreateFolder()

  const dirs = useMemo(() => {
    const out = []
    for (const p of entries.data?.pages ?? []) {
      for (const e of p.entries ?? []) {
        if (e.isDir) out.push(e)
      }
    }
    const q = folderFilter.trim().toLowerCase()
    const filtered = q ? out.filter((d) => d.name.toLowerCase().includes(q)) : out
    return filtered.sort((a, b) => a.name.localeCompare(b.name))
  }, [entries.data, folderFilter])

  const breadcrumbs = useMemo(() => {
    if (!destPath) return []
    const parts = destPath.split('/').filter(Boolean)
    return parts.map((label, i) => ({ label, path: parts.slice(0, i + 1).join('/') }))
  }, [destPath])

  // Prevent moving a folder into itself or one of its descendants.
  const isInvalidSelfMove = useMemo(() => {
    if (mode !== 'move') return false
    const cleanDest = destPath.replace(/^\/+|\/+$/g, '')
    return items.some((it) => {
      if (it.share !== destShare) return false
      const cleanSrc = it.path.replace(/^\/+|\/+$/g, '')
      return cleanDest === cleanSrc || cleanDest.startsWith(cleanSrc + '/')
    })
  }, [mode, items, destShare, destPath])

  // Check if moving into the exact same folder (no-op).
  const isSameDirMove = useMemo(() => {
    if (mode !== 'move') return false
    const cleanDest = destPath.replace(/^\/+|\/+$/g, '')
    return items.every((it) => {
      if (it.share !== destShare) return false
      const parent = it.path.includes('/') ? it.path.slice(0, it.path.lastIndexOf('/')) : ''
      return parent === cleanDest
    })
  }, [mode, items, destShare, destPath])

  function handleCreateSubfolder(e: FormEvent) {
    e.preventDefault()
    const trimmed = newFolderName.trim()
    if (!trimmed || !destShare) return
    const nextPath = destPath ? `${destPath}/${trimmed}` : trimmed
    createFolder.mutate(
      { share: destShare, path: nextPath },
      {
        onSuccess: () => {
          setNewFolderName('')
          setCreatingFolder(false)
          setFolderFilter('')
          setDestPath(nextPath)
          notify.success('Folder created', `/${destShare}/${nextPath}`)
        },
        onError: (err) => notify.error(err),
      },
    )
  }

  return (
    <div className="flex flex-col gap-4">
      {/* Share switcher + filter */}
      <div className="grid gap-3 sm:grid-cols-2">
        <FormField label="Destination share" htmlFor="picker-share">
          <Select
            id="picker-share"
            value={destShare}
            onChange={(e) => {
              setDestShare(e.target.value)
              setDestPath('')
              setFolderFilter('')
            }}
          >
            {writableShares.map((s) => (
              <option key={s.id} value={s.name}>
                {s.name}
              </option>
            ))}
          </Select>
        </FormField>

        <FormField label="If a file already exists" htmlFor="picker-conflict">
          <Select
            id="picker-conflict"
            value={conflict}
            onChange={(e) => setConflict(e.target.value as 'rename' | 'replace' | 'skip')}
          >
            <option value="rename">Keep both (auto-rename)</option>
            <option value="replace">Replace existing</option>
            <option value="skip">Skip existing</option>
          </Select>
        </FormField>
      </div>

      {/* Live visual folder browser */}
      <div className="overflow-hidden rounded-xl border border-border bg-bg">
        {/* Breadcrumb bar + New folder button */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-border bg-surface-2/50 px-3 py-2">
          <nav className="flex min-w-0 flex-wrap items-center gap-1 text-xs">
            <button
              type="button"
              onClick={() => {
                setDestPath('')
                setFolderFilter('')
              }}
              className={cn(
                'inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 font-medium transition-colors',
                !destPath ? 'bg-primary-soft text-primary' : 'text-fg-muted hover:bg-surface-2 hover:text-fg',
              )}
            >
              <Home className="size-3.5" />
              <span>{destShare}</span>
            </button>
            {breadcrumbs.map((b, idx) => {
              const isLast = idx === breadcrumbs.length - 1
              return (
                <span key={b.path} className="inline-flex items-center gap-1">
                  <ChevronRight className="size-3 text-fg-subtle" />
                  <button
                    type="button"
                    onClick={() => {
                      setDestPath(b.path)
                      setFolderFilter('')
                    }}
                    className={cn(
                      'max-w-36 truncate rounded-md px-1.5 py-0.5 font-medium transition-colors',
                      isLast ? 'bg-primary-soft text-primary' : 'text-fg-muted hover:bg-surface-2 hover:text-fg',
                    )}
                  >
                    {b.label}
                  </button>
                </span>
              )
            })}
          </nav>

          <Button
            type="button"
            variant="ghost"
            size="sm"
            className="h-7 shrink-0 px-2 text-xs"
            onClick={() => setCreatingFolder((v) => !v)}
          >
            <FolderPlus className="size-3.5" />
            New folder
          </Button>
        </div>

        {/* Inline new folder input */}
        {creatingFolder && (
          <form
            onSubmit={handleCreateSubfolder}
            className="flex items-center gap-2 border-b border-border bg-surface/60 px-3 py-2"
          >
            <Input
              autoFocus
              value={newFolderName}
              onChange={(e) => setNewFolderName(e.target.value)}
              placeholder="New folder name…"
              className="h-8 text-xs"
              required
            />
            <Button type="submit" size="sm" className="h-8 px-2.5 text-xs" loading={createFolder.isPending}>
              Create
            </Button>
            <Button
              type="button"
              variant="ghost"
              size="sm"
              className="h-8 px-2 text-xs"
              onClick={() => {
                setCreatingFolder(false)
                setNewFolderName('')
              }}
            >
              Cancel
            </Button>
          </form>
        )}

        {/* Filter box when many folders */}
        {(dirs.length > 6 || folderFilter) && (
          <div className="border-b border-border px-3 py-2">
            <SearchInput value={folderFilter} onChange={setFolderFilter} placeholder="Filter folders…" />
          </div>
        )}

        {/* Folder list */}
        <div className="max-h-60 min-h-36 overflow-y-auto divide-y divide-border/60">
          {destPath && (
            <button
              type="button"
              onClick={() => {
                const parent = destPath.includes('/') ? destPath.slice(0, destPath.lastIndexOf('/')) : ''
                setDestPath(parent)
                setFolderFilter('')
              }}
              className="flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs text-fg-muted transition-colors hover:bg-surface-2/60 hover:text-fg"
            >
              <Folder className="size-4 text-fg-subtle" />
              <span className="font-mono">..</span>
              <span className="text-[0.68rem] text-fg-subtle">Up one level</span>
            </button>
          )}

          {entries.isLoading ? (
            <div className="flex justify-center py-10">
              <Spinner />
            </div>
          ) : dirs.length === 0 ? (
            <div className="py-10 text-center text-xs text-fg-subtle">
              {folderFilter ? 'No matching subfolders.' : 'No subfolders here — you can place items directly in this folder.'}
            </div>
          ) : (
            dirs.map((d) => {
              const nextPath = destPath ? `${destPath}/${d.name}` : d.name
              const isSelfSource =
                mode === 'move' &&
                items.some((it) => it.share === destShare && it.path.replace(/^\/+|\/+$/g, '') === nextPath)
              return (
                <button
                  key={d.name}
                  type="button"
                  disabled={isSelfSource}
                  onClick={() => {
                    setDestPath(nextPath)
                    setFolderFilter('')
                  }}
                  className={cn(
                    'flex w-full items-center justify-between gap-2 px-3 py-2 text-left text-xs transition-colors',
                    isSelfSource
                      ? 'cursor-not-allowed opacity-40'
                      : 'text-fg hover:bg-surface-2/70',
                  )}
                >
                  <span className="flex min-w-0 items-center gap-2.5">
                    <Folder className="size-4 shrink-0 text-primary" />
                    <span className="truncate font-medium">{d.name}</span>
                  </span>
                  <ChevronRight className="size-3.5 shrink-0 text-fg-subtle" />
                </button>
              )
            })
          )}
        </div>
      </div>

      {/* Live destination summary */}
      <div className="flex items-center justify-between gap-2 rounded-lg border border-border bg-surface-2/40 px-3 py-2 text-xs">
        <span className="flex min-w-0 items-center gap-1.5 text-fg-muted">
          <HardDrive className="size-3.5 shrink-0 text-primary" />
          <span className="shrink-0">Destination:</span>
          <code className="truncate font-medium text-fg">
            /{destShare}
            {destPath ? `/${destPath}` : ''}
          </code>
        </span>
        {isInvalidSelfMove && <span className="shrink-0 text-danger">Cannot move into itself</span>}
        {!isInvalidSelfMove && isSameDirMove && <span className="shrink-0 text-fg-subtle">Already in this folder</span>}
      </div>

      {/* Footer actions */}
      <div className="flex justify-end gap-2">
        <Button type="button" variant="secondary" onClick={onClose}>
          Cancel
        </Button>
        <Button
          type="button"
          loading={pending}
          disabled={!destShare || isInvalidSelfMove || isSameDirMove}
          onClick={() => onConfirm({ share: destShare, path: destPath }, conflict)}
        >
          {mode === 'copy' ? <CopyIcon className="size-3.5" /> : <MoveRight className="size-3.5" />}
          {mode === 'copy' ? 'Copy here' : 'Move here'}
        </Button>
      </div>
    </div>
  )
}
