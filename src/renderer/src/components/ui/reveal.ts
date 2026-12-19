/** Opens a section of the Inspector by its title and scrolls to it (after the Inspector has drawn itself). */
const EVENT = 'filmflora:reveal'
export const revealSection = (title: string): void => void setTimeout(() => window.dispatchEvent(new CustomEvent(EVENT, { detail: title })), 60)

/** Calls `open` when somebody asks for the section called `title`. */
export function onReveal(title: string, open: () => void): () => void {
  const listen = (e: Event) => (e as CustomEvent<string>).detail === title && open()
  window.addEventListener(EVENT, listen)
  return () => window.removeEventListener(EVENT, listen)
}
