import { useState } from 'react';
import { api } from '../api';

const SPLIT_TYPES = ['EQUAL', 'UNEQUAL', 'PERCENTAGE', 'SHARE'];

export default function AddExpenseForm({ group, onAdded }) {
  const activeMembers = group.members.filter((m) => !m.leftAt);

  const [description, setDescription] = useState('');
  const [date, setDate] = useState(new Date().toISOString().slice(0, 10));
  const [amount, setAmount] = useState('');
  const [currency, setCurrency] = useState('INR');
  const [exchangeRate, setExchangeRate] = useState(1);
  const [paidById, setPaidById] = useState(activeMembers[0]?.userId || '');
  const [splitType, setSplitType] = useState('EQUAL');
  const [selected, setSelected] = useState(new Set(activeMembers.map((m) => m.userId)));
  const [shareValues, setShareValues] = useState({});
  const [error, setError] = useState('');

  function toggleSelected(userId) {
    const next = new Set(selected);
    if (next.has(userId)) next.delete(userId);
    else next.add(userId);
    setSelected(next);
  }

  async function submit(e) {
    e.preventDefault();
    setError('');
    try {
      const participants = activeMembers
        .filter((m) => selected.has(m.userId))
        .map((m) => ({
          userId: m.userId,
          shareValue: shareValues[m.userId] ? parseFloat(shareValues[m.userId]) : undefined,
        }));

      await api(`/groups/${group.id}/expenses`, {
        method: 'POST',
        body: {
          description,
          date,
          amount: parseFloat(amount),
          currency,
          exchangeRate: currency === 'USD' ? parseFloat(exchangeRate) : 1,
          paidById,
          splitType,
          participants,
        },
      });

      setDescription('');
      setAmount('');
      setShareValues({});
      onAdded();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="card">
      <h3>Add expense</h3>
      <form onSubmit={submit}>
        <div className="row" style={{ marginBottom: 8 }}>
          <input
            placeholder="Description"
            value={description}
            onChange={(e) => setDescription(e.target.value)}
            style={{ flex: 1 }}
          />
          <input type="date" value={date} onChange={(e) => setDate(e.target.value)} />
        </div>
        <div className="row" style={{ marginBottom: 8 }}>
          <input
            placeholder="Amount"
            type="number"
            step="0.01"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
          />
          <select value={currency} onChange={(e) => setCurrency(e.target.value)}>
            <option value="INR">INR</option>
            <option value="USD">USD</option>
          </select>
          {currency === 'USD' && (
            <input
              placeholder="Exchange rate to INR"
              type="number"
              step="0.01"
              value={exchangeRate}
              onChange={(e) => setExchangeRate(e.target.value)}
              style={{ width: 160 }}
            />
          )}
          <select value={paidById} onChange={(e) => setPaidById(e.target.value)}>
            {activeMembers.map((m) => (
              <option key={m.userId} value={m.userId}>
                Paid by {m.user.name}
              </option>
            ))}
          </select>
          <select value={splitType} onChange={(e) => setSplitType(e.target.value)}>
            {SPLIT_TYPES.map((t) => (
              <option key={t} value={t}>
                {t}
              </option>
            ))}
          </select>
        </div>

        <p className="muted">
          {splitType === 'EQUAL' && 'Select who shares this expense equally.'}
          {splitType === 'UNEQUAL' && 'Enter the exact amount (INR) each person owes.'}
          {splitType === 'PERCENTAGE' && 'Enter the % each person owes (should sum to 100).'}
          {splitType === 'SHARE' && 'Enter the number of shares each person gets.'}
        </p>

        <div className="row" style={{ marginBottom: 8 }}>
          {activeMembers.map((m) => (
            <label key={m.userId} className="row" style={{ gap: 4 }}>
              <input type="checkbox" checked={selected.has(m.userId)} onChange={() => toggleSelected(m.userId)} />
              {m.user.name}
              {splitType !== 'EQUAL' && selected.has(m.userId) && (
                <input
                  type="number"
                  step="0.01"
                  style={{ width: 70 }}
                  placeholder={splitType === 'PERCENTAGE' ? '%' : splitType === 'SHARE' ? 'shares' : '₹'}
                  value={shareValues[m.userId] || ''}
                  onChange={(e) => setShareValues({ ...shareValues, [m.userId]: e.target.value })}
                />
              )}
            </label>
          ))}
        </div>

        {error && <p style={{ color: 'red' }}>{error}</p>}
        <button type="submit">Add expense</button>
      </form>
    </div>
  );
}
