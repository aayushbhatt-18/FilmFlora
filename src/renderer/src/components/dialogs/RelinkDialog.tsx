import { useState } from 'react'
import { CircleCheck, FileQuestion, FolderSearch } from 'lucide-react'
import { relink } from '@renderer/features/project'
import { ipcMessage } from '@renderer/features/tasks'
import { useEditor } from '@renderer/store/editorStore'
import { Button } from '@renderer/components/ui/primitives'
import { Shell } from './Shell'

/** Files a project refers to that are no longer where they were. */
export function RelinkDialog() {
  const media = useEditor((s) => s.media)
  const close = useEditor((s) => s.closeDialog)
  const toast = useEditor((s) => s.pushToast)
  const [busy, setBusy] = useState(false)
  const missing = media.filter((m) => m.missing)

  const find = async (id: string | null) => {
    setBusy(true)
    try {
      const n = await relink(id)
      if (n > 0) toast(n === 1 ? 'Found 1 file.' : `Found ${n} files.`, 'success')
      else if (id === null) toast('None of the missing files are in that folder.', 'info')
    } catch (err) {
      toast(`${ipcMessage(err)}.`, 'warning')
    } finally {
      setBusy(false)
    }
  }

  return (
    <Shell
      title={missing.length === 0 ? 'All Media Found' : missing.length === 1 ? '1 file is missing' : `${missing.length} files are missing`}
      width={620}
      footer={
        missing.length === 0 ? (
          <Button variant="primary" className="ml-auto" onClick={close}>
            Done
          </Button>
        ) : (
          <>
            <Button disabled={busy} onClick={() => void find(null)}>
              <FolderSearch size={14} /> Search a Folder…
            </Button>
            <Button className="ml-auto" onClick={close}>
              Continue Without Them
            </Button>
          </>
        )
      }
    >
      {missing.length === 0 ? (
        <div className="flex items-center gap-3 px-5 py-8 text-[12px] text-fg-muted">
          <CircleCheck size={22} className="text-accent" /> Everything in this project is connected again. Save the project to remember the new places.
        </div>
      ) : (
        <>
          <p className="border-b border-line-soft px-4 py-2.5 text-[12px] leading-relaxed text-fg-muted">
            These files were moved, renamed or deleted. Their clips keep their place on the timeline. When you find one file, others in the same folder are found with it.
          </p>
          <ul className="flex flex-col divide-y divide-line-soft">
            {missing.map((m) => (
              <li key={m.id} data-testid="missing-file" className="flex items-center gap-3 px-4 py-2">
                <FileQuestion size={18} className="shrink-0 text-warn" />
                <div className="min-w-0 flex-1">
                  <div className="truncate text-[12px] font-medium">{m.name}</div>
                  <div className="truncate text-[11px] text-fg-dim" title={m.path}>
                    {m.path}
                  </div>
                </div>
                <Button disabled={busy} onClick={() => void find(m.id)}>
                  Locate…
                </Button>
              </li>
            ))}
          </ul>
        </>
      )}
    </Shell>
  )
}
