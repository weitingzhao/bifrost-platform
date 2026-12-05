import { type BriefNote, NOTE_CAVEAT, noteByline, noteWindow } from './briefNotes'

/** An agent's words, set apart from the system's blocks: its own frame, who wrote it and when, and that its numbers
 *  are the agent's say. The text is shown as text, never as markup. */
export function NoteView({ note, days }: { note: BriefNote; days: number }) {
  const window = noteWindow(note, days)
  return (
    <section className="brief-note-block" id={`brief-note-${note.id}`} data-testid="brief-note" aria-label={`Agent's note ${note.id}`}>
      <p className="brief-note-by">{noteByline(note)}</p>
      {'missing' in note ? null : (
        <>
          {window ? <p className="brief-note-window">{window}</p> : null}
          <p className="brief-note-text">{note.text}</p>
          <p className="brief-note-caveat">{NOTE_CAVEAT}</p>
        </>
      )}
    </section>
  )
}
