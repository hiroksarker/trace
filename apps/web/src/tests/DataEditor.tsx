import type { DataTable } from '../api';
import { Icon } from '../icons';
import { paste, pasted, unusedColumns } from './repeat';
import './repeat.css';

/** The table of test data in the case form: the steps repeat once for each row. */
export function DataEditor({ table, texts, onChange }: { table: DataTable | null; /** Everything the case says, to see which columns it uses. */ texts: string[]; onChange: (t: DataTable | null) => void }) {
  if (!table) {
    return (
      <p className="data-start">
        <button type="button" className="link" onClick={() => onChange({ columns: ['', ''], rows: [['', '']] })}>+ Add test data</button>{' '}
        <span className="meta">Same steps, different values? List the values once and the test repeats for each row.</span>
      </p>
    );
  }
  const cell = (r: number, c: number, v: string) => onChange({ ...table, rows: table.rows.map((row, i) => (i === r ? row.map((x, j) => (j === c ? v : x)) : row)) });
  const unused = unusedColumns(table.columns, texts);
  const example = table.columns.find((c) => c.trim())?.trim() || 'card';
  return (
    <section className="data-edit" aria-label="Test data">
      <div className="data-head">
        <h4>Test data</h4>
        <span className="spacer" />
        <button type="button" className="link" onClick={() => onChange(null)}>Remove test data</button>
      </div>
      <p className="meta">Write <code>{`{${example}}`}</code> in a step or expected result, and each row puts its own value there. You can paste rows from a spreadsheet.</p>
      <div className="data-scroll">
        <table>
          <thead>
            <tr>
              <th />
              {table.columns.map((c, i) => (
                <th key={i}>
                  <span className="data-col">
                    <input value={c} maxLength={40} placeholder={['card', 'result'][i] ?? 'name'} aria-label={`Column ${i + 1} name`} onChange={(e) => onChange({ ...table, columns: table.columns.map((x, j) => (j === i ? e.target.value : x)) })} />
                    {table.columns.length > 1 && (
                      <button type="button" className="icon-btn" aria-label={`Remove column ${c || i + 1}`} onClick={() => onChange({ columns: table.columns.filter((_, j) => j !== i), rows: table.rows.map((r) => r.filter((_, j) => j !== i)) })}><Icon name="close" /></button>
                    )}
                  </span>
                </th>
              ))}
              <th><button type="button" className="icon-btn" aria-label="Add a column" title="Add a column" onClick={() => onChange({ columns: [...table.columns, ''], rows: table.rows.map((r) => [...r, '']) })}><Icon name="plus" /></button></th>
            </tr>
          </thead>
          <tbody>
            {table.rows.map((row, r) => (
              <tr key={r}>
                <td className="num">{r + 1}</td>
                {row.map((v, c) => (
                  <td key={c}>
                    <input
                      value={v} maxLength={2000} aria-label={`Row ${r + 1}, ${table.columns[c] || `column ${c + 1}`}`}
                      onChange={(e) => cell(r, c, e.target.value)}
                      onPaste={(e) => {
                        const block = pasted(e.clipboardData.getData('text/plain'));
                        if (block) (e.preventDefault(), onChange(paste(table, r, c, block)));
                      }}
                    />
                  </td>
                ))}
                <td>{table.rows.length > 1 && <button type="button" className="icon-btn" aria-label={`Remove row ${r + 1}`} onClick={() => onChange({ ...table, rows: table.rows.filter((_, i) => i !== r) })}><Icon name="close" /></button>}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button type="button" className="link" onClick={() => onChange({ ...table, rows: [...table.rows, table.columns.map(() => '')] })}>+ Add row</button>
      {unused.length > 0 && table.rows.some((r) => r.some((v) => v.trim())) && (
        <p className="case-gaps">No step uses {unused.map((c) => `{${c}}`).join(', ')} yet, so {unused.length > 1 ? 'those values change' : 'that value changes'} nothing.</p>
      )}
    </section>
  );
}
