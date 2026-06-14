import { useState } from 'react';
import { api } from '../api';

export default function ImportPanel({ groupId, onImported }) {
  const [file, setFile] = useState(null);
  const [report, setReport] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function submit(e) {
    e.preventDefault();
    if (!file) return;
    setError('');
    setLoading(true);
    try {
      const form = new FormData();
      form.append('file', file);
      const result = await api(`/groups/${groupId}/import`, { method: 'POST', body: form, isForm: true });
      setReport(result);
      onImported();
    } catch (err) {
      setError(err.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="card">
      <h3>Import expenses_export.csv</h3>
      <p className="muted">
        Upload the CSV exactly as provided. Every row is checked for known data problems; problem
        rows are imported (or skipped) according to documented policies and listed below. Nothing
        is silently changed or deleted.
      </p>
      <form onSubmit={submit} className="row">
        <input type="file" accept=".csv" onChange={(e) => setFile(e.target.files[0])} />
        <button type="submit" disabled={loading || !file}>
          {loading ? 'Importing...' : 'Import'}
        </button>
      </form>
      {error && <p style={{ color: 'red' }}>{error}</p>}

      {report && (
        <div style={{ marginTop: 16 }}>
          <h4>Import report</h4>
          <p>
            {report.summary.totalRows} rows processed — {report.summary.expensesCreated} expenses,{' '}
            {report.summary.settlementsCreated} settlements created, {report.summary.skipped} rows
            skipped, {report.summary.flagged} rows flagged for review.
          </p>
          <table>
            <thead>
              <tr>
                <th>Row</th>
                <th>Description</th>
                <th>Anomalies</th>
              </tr>
            </thead>
            <tbody>
              {report.rows
                .filter((r) => r.anomalies.length > 0)
                .map((r) => (
                  <tr key={r.rowNumber} className={r.skipped ? 'skip' : 'flag'}>
                    <td>{r.rowNumber}</td>
                    <td>{r.rawRow.description}</td>
                    <td>
                      <ul style={{ margin: 0, paddingLeft: 16 }}>
                        {r.anomalies.map((a, i) => (
                          <li key={i}>
                            <strong>{a.type}</strong> ({a.action}): {a.description}
                          </li>
                        ))}
                      </ul>
                    </td>
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
