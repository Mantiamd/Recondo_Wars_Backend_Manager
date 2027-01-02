import type { MissionView } from '../shared/api'
import { isRowKind, ROW_FIELDS, type DebriefAnswer, type DebriefAnswers, type DebriefQuestion, type DebriefRow } from '../shared/debriefForm'

// The team's debrief on return (docs/AFTERMATH_AND_DEBRIEF.md section 6): the questions, grouped by section, every
// one optional. The questions and what the form starts from come from the main process (MissionView.debrief); the
// pre-fill holds only the team's own tasks and counts, so the form is safe in Player mode.

type Form = NonNullable<MissionView['debrief']>

const addLabel = (q: DebriefQuestion): string => q.addRow ?? (q.kind === 'sightings' ? 'Add a Sighting' : q.kind === 'destroyed' ? 'Add Something Destroyed' : q.kind === 'points' ? 'Add a Point' : 'Add One')

function Rows({ question, rows, onChange, form }: { question: DebriefQuestion; rows: DebriefRow[]; onChange: (rows: DebriefRow[]) => void; form: Form }) {
  const fields = ROW_FIELDS[question.kind as keyof typeof ROW_FIELDS]
  const set = (i: number, key: string, value: string | number) => onChange(rows.map((r, j) => (j === i ? { ...r, [key]: value } : r)))
  const blank = (): DebriefRow => (question.kind === 'destroyed' ? { what: form.things[0]!.id, count: 1, how: 'unknown' } : {})
  return (
    <div className="debrief-rows">
      {rows.length > 0 && (
        <table>
          <thead>
            <tr>
              {fields.map((f) => (
                <th key={f.key}>{question.columns?.[f.key] ?? f.label}</th>
              ))}
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i}>
                {fields.map((f) => (
                  <td key={f.key}>
                    {question.kind === 'destroyed' && f.key === 'what' ? (
                      <select value={String(row.what ?? '')} onChange={(e) => set(i, 'what', e.target.value)}>
                        {form.things.map((t) => (
                          <option key={t.id} value={t.id}>
                            {t.label}
                          </option>
                        ))}
                      </select>
                    ) : question.kind === 'destroyed' && f.key === 'how' ? (
                      <select value={String(row.how ?? 'unknown')} onChange={(e) => set(i, 'how', e.target.value)}>
                        {form.hows.map((h) => (
                          <option key={h.id} value={h.id}>
                            {h.label}
                          </option>
                        ))}
                      </select>
                    ) : f.number ? (
                      <input type="number" min={1} max={99} value={Number(row[f.key] ?? 1)} onChange={(e) => set(i, f.key, Number(e.target.value))} />
                    ) : (
                      <input value={String(row[f.key] ?? '')} onChange={(e) => set(i, f.key, e.target.value)} placeholder={f.key === 'grid' ? '0452 1873' : f.key === 'time' ? '0530' : f.key === 'what' ? question.placeholder : undefined} />
                    )}
                  </td>
                ))}
                <td>
                  <button className="link" onClick={() => onChange(rows.filter((_, j) => j !== i))}>
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <button onClick={() => onChange([...rows, blank()])}>{addLabel(question)}</button>
    </div>
  )
}

function Question({ question, answer, onChange, form }: { question: DebriefQuestion; answer: DebriefAnswer; onChange: (answer: DebriefAnswer) => void; form: Form }) {
  return (
    <div className="debrief-question">
      <span className="debrief-ask">{question.question}</span>
      {question.kind === 'choice' && (
        <span className="check-row">
          {(question.choices ?? []).map((c) => (
            <label key={c}>
              <input type="radio" checked={answer.choice === c} onChange={() => onChange({ ...answer, choice: c })} /> {c}
            </label>
          ))}
          {answer.choice && (
            <button className="link" onClick={() => onChange({ ...answer, choice: undefined })}>
              Clear
            </button>
          )}
        </span>
      )}
      {question.kind === 'counts' && (
        <span className="check-row">
          {(question.counts ?? []).map((c) => (
            <label key={c.id}>
              {c.label}{' '}
              <input
                type="number"
                min={0}
                className="short"
                value={answer.counts?.[c.id] ?? ''}
                onChange={(e) => onChange({ ...answer, counts: { ...answer.counts, [c.id]: e.target.value === '' ? 0 : Number(e.target.value) } })}
              />
            </label>
          ))}
        </span>
      )}
      {isRowKind(question.kind) && <Rows question={question} rows={answer.rows ?? []} onChange={(rows) => onChange({ ...answer, rows })} form={form} />}
      {(question.kind === 'text' || question.kind === 'choice') && (
        <textarea rows={2} value={answer.text ?? ''} onChange={(e) => onChange({ ...answer, text: e.target.value })} placeholder={question.placeholder} />
      )}
    </div>
  )
}

// A few questions that take places, always in sight: a line each with its button, and the whole question with its rows
// once something is listed.
export function DebriefLines({ form, value, onChange }: { form: Form; value: DebriefAnswers; onChange: (value: DebriefAnswers) => void }) {
  return (
    <>
      {form.questions.map((q) => {
        const answer = value[q.id] ?? {}
        const set = (next: DebriefAnswer) => onChange({ ...value, [q.id]: next })
        return answer.rows?.length ? (
          <Question key={q.id} question={q} answer={answer} onChange={set} form={form} />
        ) : (
          <div key={q.id} className="debrief-line">
            <span title={q.question}>{q.short ?? q.question}: none</span>
            <button className="secondary" onClick={() => set({ ...answer, rows: [{}] })}>
              {addLabel(q)}
            </button>
          </div>
        )
      })}
    </>
  )
}

export function DebriefForm({ form, value, onChange }: { form: Form; value: DebriefAnswers; onChange: (value: DebriefAnswers) => void }) {
  const sections = [...new Set(form.questions.map((q) => q.section))]
  const answered = (section: string) => form.questions.filter((q) => q.section === section && value[q.id] && JSON.stringify(value[q.id]) !== '{}').length
  return (
    <div className="debrief-form">
      {sections.map((section, i) => (
        // The first sections open, and any already answered (what the app filled in is not hidden).
        <details key={section} open={i < 3 || answered(section) > 0}>
          <summary>
            {section}
            {answered(section) > 0 && <span className="muted"> · {answered(section)} answered</span>}
          </summary>
          {form.questions
            .filter((q) => q.section === section)
            .map((q) => (
              <Question key={q.id} question={q} answer={value[q.id] ?? {}} onChange={(a) => onChange({ ...value, [q.id]: a })} form={form} />
            ))}
        </details>
      ))}
    </div>
  )
}
