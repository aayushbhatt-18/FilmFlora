import { AlertDialog } from 'radix-ui'
import { create } from 'zustand'
import { Button } from './primitives'

interface Question {
  title: string
  body: string
  /** Left to right; the last one is the main choice. */
  choices: { id: string; label: string }[]
}
const useQuestion = create<{ open: (Question & { answer: (id: string | null) => void }) | null }>()(() => ({ open: null }))

/** Asks the user something. Null when they close the question (treat it as the harmless choice). */
export function ask(q: Question): Promise<string | null> {
  useQuestion.getState().open?.answer(null)
  return new Promise((resolve) =>
    useQuestion.setState({
      open: {
        ...q,
        answer: (id) => {
          useQuestion.setState({ open: null })
          resolve(id)
        }
      }
    })
  )
}

export function Confirm() {
  const q = useQuestion((s) => s.open)
  return (
    <AlertDialog.Root open={!!q} onOpenChange={(o) => !o && q?.answer(null)}>
      {q && (
        <AlertDialog.Portal>
          <AlertDialog.Overlay className="fixed inset-0 z-[80] bg-black/55" />
          <AlertDialog.Content className="fixed left-1/2 top-1/2 z-[81] w-[440px] -translate-x-1/2 -translate-y-1/2 rounded-lg border border-line bg-panel p-5 shadow-2xl shadow-black/60 outline-none">
            <AlertDialog.Title className="text-[14px] font-semibold">{q.title}</AlertDialog.Title>
            <AlertDialog.Description className="mt-2 text-[12px] leading-relaxed text-fg-muted">{q.body}</AlertDialog.Description>
            <div className="mt-5 flex justify-end gap-2">
              {q.choices.map((c, i) => (
                <Button key={c.id} variant={i === q.choices.length - 1 ? 'primary' : 'secondary'} autoFocus={i === q.choices.length - 1} onClick={() => q.answer(c.id)}>
                  {c.label}
                </Button>
              ))}
            </div>
          </AlertDialog.Content>
        </AlertDialog.Portal>
      )}
    </AlertDialog.Root>
  )
}
