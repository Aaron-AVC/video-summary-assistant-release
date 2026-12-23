import { liveQuery } from "dexie"
import { useEffect, useState } from "react"
import { localTranscripts } from "@/features/history/lib/local-transcripts"

type Selection = Awaited<ReturnType<typeof localTranscripts.state>> & { ownerKey: string }

// undefined is still loading. A failed read must never imply the platform source.
export function useSources(ownerKey: string | null) {
  const [state, setState] = useState<Selection | null>()
  const [attempt, retry] = useState(0)
  useEffect(() => {
    setState(undefined)
    if (!ownerKey) return
    const sub = liveQuery(() => localTranscripts.state(ownerKey)).subscribe({
      next: value => setState({ownerKey, ...value}),
      error: () => setState(null),
    })
    return () => sub.unsubscribe()
  }, [ownerKey, attempt])
  return { sources: state && state.ownerKey !== ownerKey ? undefined : state, retry: () => retry(n => n + 1) }
}
