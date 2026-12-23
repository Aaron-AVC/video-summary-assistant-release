import { useState, useSyncExternalStore } from "react"
import { Bookmark, NotebookPen, Pencil, Play, Trash2 } from "lucide-react"

import { useI18n } from "@/lib/i18n/i18n-provider"
import {
  MAX_KNOWLEDGE_NOTE_LENGTH,
  createKnowledgePanelDraftStore,
  selectKnowledgeEditSubmission,
  selectKnowledgeNoteSubmission,
  syncKnowledgePanelDraft,
  type KnowledgePanelDraftAction,
  type KnowledgePanelDraftStore,
} from "@/features/knowledge/components/knowledge-panel-draft"
import { Button } from "@/components/ui/button"
import { Textarea } from "@/components/ui/textarea"
import type { KnowledgeItemEntity } from "@/lib/schemas/persistence"

export type KnowledgePanelHandlers = {
  onToggleBookmark: () => void | Promise<void>
  onCreateNote: (input: { text: string; attachTimestamp: boolean }) => void | Promise<void>
  onUpdateNote: (id: string, text: string) => void | Promise<void>
  onDeleteItem: (id: string) => void | Promise<void>
  onJump: (timestampSeconds: number) => void | Promise<void>
}

export type KnowledgePanelProps = {
  items: KnowledgeItemEntity[]
  /**
   * Canonical runtime `contentKey` the collection and the authoring draft are
   * bound to. A transition clears the draft so it can never be saved onto the
   * next video.
   */
  contentKey: string | null
  isLoading: boolean
  error: string | null
  /** Normalized playback point, or null when the runtime cannot report one. */
  currentTimestamp: number | null
  formatTimestamp: (timestampSeconds: number) => string
  handlers: KnowledgePanelHandlers
  /**
   * Optional externally owned draft store. Production renders use the panel's
   * own store; tests reuse one store across successive renders.
   */
  draftStore?: KnowledgePanelDraftStore
}

/**
 * Presentation-only Knowledge collection. It receives plain entities and
 * callbacks, so it never touches IndexedDB, provider state, or timestamps on
 * its own.
 */
export function KnowledgePanel({
  items,
  contentKey,
  isLoading,
  error,
  currentTimestamp,
  formatTimestamp,
  handlers,
  draftStore,
}: KnowledgePanelProps) {
  const { t } = useI18n()
  const [ownedDraftStore] = useState(() => createKnowledgePanelDraftStore(contentKey))
  const activeDraftStore = draftStore ?? ownedDraftStore
  const storedDraft = useSyncExternalStore(
    activeDraftStore.subscribe,
    activeDraftStore.getSnapshot,
    activeDraftStore.getSnapshot,
  )
  // Identity sync happens during render, so an A draft is already gone before
  // any B interaction can read it.
  const draft = syncKnowledgePanelDraft(storedDraft, contentKey)
  const noteText = draft.noteText

  const canBookmark = currentTimestamp !== null
  const noteSubmission = selectKnowledgeNoteSubmission(draft, contentKey, currentTimestamp)
  const canSaveNote = noteSubmission !== null

  function updateDraft(action: KnowledgePanelDraftAction) {
    activeDraftStore.update({ action, identityKey: contentKey })
  }

  async function saveNote() {
    const submission = selectKnowledgeNoteSubmission(draft, contentKey, currentTimestamp)
    if (!submission) return
    await handlers.onCreateNote(submission)
    updateDraft({ type: "note-text", value: "" })
  }

  async function saveEdit() {
    const submission = selectKnowledgeEditSubmission(draft, contentKey)
    if (!submission) return
    await handlers.onUpdateNote(submission.id, submission.text)
    updateDraft({ type: "end-edit" })
  }

  return (
    <section
      className="flex min-w-0 flex-col gap-3 border-t border-border pt-4"
      data-layout-check="knowledge-panel"
    >
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              {t("knowledge.title")}
            </h3>
            {items.length > 0 ? (
              <span className="font-mono text-[11px] text-muted-foreground">
                {t("knowledge.itemCount", { count: items.length })}
              </span>
            ) : null}
          </div>
          <p className="text-[11px] text-muted-foreground">{t("knowledge.description")}</p>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <Button
            type="button"
            size="xs"
            variant="outline"
            disabled={!canBookmark}
            title={canBookmark ? undefined : t("knowledge.bookmarkUnavailable")}
            onClick={() => void handlers.onToggleBookmark()}
            className="gap-1.5"
          >
            <Bookmark className="h-3.5 w-3.5" aria-hidden />
            {t("knowledge.bookmarkCurrent")}
          </Button>
          <span
            className="font-mono text-[11px] tabular-nums text-muted-foreground"
            title={canBookmark ? undefined : t("knowledge.bookmarkUnavailable")}
          >
            {canBookmark ? formatTimestamp(currentTimestamp) : t("knowledge.bookmarkUnavailable")}
          </span>
        </div>
      </div>

      <div className="flex min-w-0 flex-col gap-2">
        <label className="sr-only" htmlFor="knowledge-note-input">
          {t("knowledge.noteLabel")}
        </label>
        <Textarea
          id="knowledge-note-input"
          rows={2}
          className="min-h-[60px] text-xs leading-relaxed"
          value={noteText}
          maxLength={MAX_KNOWLEDGE_NOTE_LENGTH}
          placeholder={t("knowledge.notePlaceholder")}
          onChange={(event) => updateDraft({ type: "note-text", value: event.target.value })}
        />
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <input
              type="checkbox"
              checked={draft.attachTimestamp}
              disabled={!canBookmark}
              onChange={(event) => updateDraft({ type: "attach-timestamp", value: event.target.checked })}
              className="rounded border-input accent-primary"
            />
            {t("knowledge.attachCurrentTime")}
          </label>
          <Button type="button" size="xs" disabled={!canSaveNote} onClick={() => void saveNote()}>
            {t("knowledge.saveNote")}
          </Button>
        </div>
      </div>

      {isLoading ? (
        <p className="text-xs text-muted-foreground">{t("knowledge.loading")}</p>
      ) : null}
      {error ? (
        <p className="text-xs text-destructive" role="alert">
          {error || t("knowledge.error")}
        </p>
      ) : null}

      {!isLoading && items.length === 0 ? (
        <p className="rounded-md border border-dashed border-border px-3 py-2 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">{t("knowledge.emptyTitle")}</span>
          {" · "}
          <span>{t("knowledge.emptyDescription")}</span>
        </p>
      ) : null}

      {items.length > 0 ? (
        <ul className="divide-y divide-border/70 rounded-lg border border-border bg-card">
          {items.map((item) => {
            const anchored = item.startSec !== null
            const isEditing = draft.editingId === item.id
            return (
              <li
                key={item.id}
                className="flex min-w-0 flex-col gap-1.5 px-3 py-2.5"
                data-knowledge-kind={item.kind}
              >
                <div className="flex min-w-0 items-center justify-between gap-2">
                  <div className="flex min-w-0 items-center gap-1.5 text-[11px] text-muted-foreground">
                    {item.kind === "bookmark" ? (
                      <Bookmark className="h-3.5 w-3.5 shrink-0" aria-hidden />
                    ) : (
                      <NotebookPen className="h-3.5 w-3.5 shrink-0" aria-hidden />
                    )}
                    <span className="font-medium text-foreground">
                      {item.kind === "bookmark" ? t("knowledge.bookmarkKind") : t("knowledge.noteKind")}
                    </span>
                    {anchored ? (
                      <span className="font-mono tabular-nums">{formatTimestamp(item.startSec!)}</span>
                    ) : null}
                  </div>
                  {!isEditing ? (
                    <div className="flex shrink-0 items-center gap-0.5">
                      {anchored ? (
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          className="h-6 gap-1 px-1.5 text-[11px]"
                          onClick={() => void handlers.onJump(item.startSec!)}
                        >
                          <Play className="h-3 w-3" aria-hidden />
                          {t("knowledge.jump")}
                        </Button>
                      ) : null}
                      {item.kind === "note" ? (
                        <Button
                          type="button"
                          size="icon-sm"
                          variant="ghost"
                          className="h-6 w-6 text-muted-foreground hover:text-foreground"
                          aria-label={t("knowledge.edit")}
                          onClick={() => updateDraft({ type: "begin-edit", id: item.id, text: item.text ?? "" })}
                        >
                          <Pencil className="h-3.5 w-3.5" aria-hidden />
                        </Button>
                      ) : null}
                      <Button
                        type="button"
                        size="icon-sm"
                        variant="ghost"
                        className="h-6 w-6 text-muted-foreground hover:text-destructive"
                        aria-label={t("knowledge.delete")}
                        onClick={() => void handlers.onDeleteItem(item.id)}
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden />
                      </Button>
                    </div>
                  ) : null}
                </div>

                {item.kind === "note" ? (
                  isEditing ? (
                    <div className="flex min-w-0 flex-col gap-2 pt-1">
                      <Textarea
                        rows={2}
                        className="min-h-[56px] text-xs"
                        value={draft.editingText}
                        maxLength={MAX_KNOWLEDGE_NOTE_LENGTH}
                        onChange={(event) => updateDraft({ type: "edit-text", value: event.target.value })}
                      />
                      <div className="flex flex-wrap gap-1.5">
                        <Button type="button" size="xs" onClick={() => void saveEdit()}>
                          {t("knowledge.saveEdit")}
                        </Button>
                        <Button
                          type="button"
                          size="xs"
                          variant="ghost"
                          onClick={() => updateDraft({ type: "end-edit" })}
                        >
                          {t("knowledge.cancelEdit")}
                        </Button>
                      </div>
                    </div>
                  ) : (
                    <p className="whitespace-pre-wrap break-words text-[13px] leading-relaxed text-foreground/90">
                      {item.text}
                    </p>
                  )
                ) : null}
              </li>
            )
          })}
        </ul>
      ) : null}
    </section>
  )
}
