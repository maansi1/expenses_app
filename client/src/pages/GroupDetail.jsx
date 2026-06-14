import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { api, getCurrentUser } from '../api';
import AddExpenseForm from '../components/AddExpenseForm';
import ImportPanel from '../components/ImportPanel';

export default function GroupDetail() {
  const { id } = useParams();
  const me = getCurrentUser();

  const [group, setGroup] = useState(null);
  const [expenses, setExpenses] = useState([]);
  const [balanceData, setBalanceData] = useState({ balances: [], suggestions: [] });
  const [settlements, setSettlements] = useState([]);
  const [tab, setTab] = useState('expenses');
  const [newMemberEmail, setNewMemberEmail] = useState('');

  async function loadAll() {
    const [g, exp, bal, settle] = await Promise.all([
      api(`/groups/${id}`),
      api(`/groups/${id}/expenses`),
      api(`/groups/${id}/balances`),
      api(`/groups/${id}/settlements`),
    ]);
    setGroup(g);
    setExpenses(exp);
    setBalanceData(bal);
    setSettlements(settle);
  }

  useEffect(() => {
    loadAll();
  }, [id]);

  async function addMember(e) {
    e.preventDefault();
    await api(`/groups/${id}/members`, { method: 'POST', body: { email: newMemberEmail } });
    setNewMemberEmail('');
    loadAll();
  }

  async function markLeft(memberId) {
    const leftAt = prompt('Left date (YYYY-MM-DD)?');
    if (!leftAt) return;
    await api(`/groups/${id}/members/${memberId}`, { method: 'PATCH', body: { leftAt } });
    loadAll();
  }

  async function recordSettlement(toUserId, amount) {
    const date = prompt('Date of payment (YYYY-MM-DD)?', new Date().toISOString().slice(0, 10));
    if (!date) return;
    await api(`/groups/${id}/settlements`, {
      method: 'POST',
      body: { paidToId: toUserId, amount, date, notes: 'Recorded from settle-up suggestion' },
    });
    loadAll();
  }

  async function toggleIgnore(expense) {
    await api(`/expenses/${expense.id}`, { method: 'PATCH', body: { ignored: !expense.ignored } });
    loadAll();
  }

  if (!group) return <div className="container">Loading...</div>;

  return (
    <div className="container">
      <h2>{group.name}</h2>

      <div className="row" style={{ marginBottom: 16 }}>
        <button className={tab === 'expenses' ? '' : 'secondary'} onClick={() => setTab('expenses')}>
          Expenses
        </button>
        <button className={tab === 'balances' ? '' : 'secondary'} onClick={() => setTab('balances')}>
          Balances
        </button>
        <button className={tab === 'members' ? '' : 'secondary'} onClick={() => setTab('members')}>
          Members
        </button>
        <button className={tab === 'import' ? '' : 'secondary'} onClick={() => setTab('import')}>
          Import CSV
        </button>
      </div>

      {tab === 'members' && (
        <div className="card">
          <h3>Members</h3>
          <table>
            <thead>
              <tr>
                <th>Name</th>
                <th>Joined</th>
                <th>Left</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {group.members.map((m) => (
                <tr key={m.id}>
                  <td>{m.user.name}</td>
                  <td>{m.joinedAt.slice(0, 10)}</td>
                  <td>{m.leftAt ? m.leftAt.slice(0, 10) : '-'}</td>
                  <td>
                    {!m.leftAt && (
                      <button className="secondary" onClick={() => markLeft(m.id)}>
                        Mark as left
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <form onSubmit={addMember} className="row" style={{ marginTop: 12 }}>
            <input
              placeholder="New member email"
              value={newMemberEmail}
              onChange={(e) => setNewMemberEmail(e.target.value)}
            />
            <button type="submit">Add member</button>
          </form>
        </div>
      )}

      {tab === 'expenses' && (
        <>
          <AddExpenseForm group={group} onAdded={loadAll} />
          <div className="card">
            <h3>Expenses</h3>
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>Description</th>
                  <th>Paid by</th>
                  <th>Amount (INR)</th>
                  <th>Split</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {expenses.map((e) => (
                  <tr key={e.id} className={e.flagged ? 'flag' : ''} style={e.ignored ? { opacity: 0.4 } : {}}>
                    <td>{e.date.slice(0, 10)}</td>
                    <td title={e.flagReason || ''}>
                      {e.description} {e.flagged && '⚠️'}
                    </td>
                    <td>{e.paidBy.name}</td>
                    <td>
                      ₹{e.amountInr.toFixed(2)}
                      {e.currency !== 'INR' && (
                        <span className="muted">
                          {' '}
                          ({e.amount} {e.currency})
                        </span>
                      )}
                    </td>
                    <td className="muted">
                      {e.splitType} —{' '}
                      {e.splits
                        .map((s) => `${s.user.name}: ₹${s.amountInr.toFixed(2)}${s.excluded ? ' (excluded)' : ''}`)
                        .join(', ')}
                    </td>
                    <td>
                      <button className="secondary" onClick={() => toggleIgnore(e)}>
                        {e.ignored ? 'Restore' : 'Ignore'}
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="card">
            <h3>Settlements</h3>
            <table>
              <thead>
                <tr>
                  <th>Date</th>
                  <th>From</th>
                  <th>To</th>
                  <th>Amount (INR)</th>
                  <th>Notes</th>
                </tr>
              </thead>
              <tbody>
                {settlements.map((s) => (
                  <tr key={s.id}>
                    <td>{s.date.slice(0, 10)}</td>
                    <td>{s.paidBy.name}</td>
                    <td>{s.paidTo.name}</td>
                    <td>₹{s.amountInr.toFixed(2)}</td>
                    <td className="muted">{s.notes}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {tab === 'balances' && (
        <>
          <div className="card">
            <h3>Net balances</h3>
            <p className="muted">Positive = group owes this person. Negative = this person owes the group.</p>
            <table>
              <thead>
                <tr>
                  <th>Person</th>
                  <th>Balance (INR)</th>
                </tr>
              </thead>
              <tbody>
                {balanceData.balances.map((b) => (
                  <tr key={b.userId}>
                    <td>{b.name}</td>
                    <td className={b.balanceInr >= 0 ? 'balance-pos' : 'balance-neg'}>
                      ₹{b.balanceInr.toFixed(2)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          <div className="card">
            <h3>Who pays whom (simplified)</h3>
            {balanceData.suggestions.length === 0 && <p className="muted">All settled up!</p>}
            <table>
              <thead>
                <tr>
                  <th>From</th>
                  <th>To</th>
                  <th>Amount (INR)</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                {balanceData.suggestions.map((s, i) => (
                  <tr key={i}>
                    <td>{s.fromName}</td>
                    <td>{s.toName}</td>
                    <td>₹{s.amountInr.toFixed(2)}</td>
                    <td>
                      <button onClick={() => recordSettlement(s.toUserId, s.amountInr)}>
                        Mark as paid
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}

      {tab === 'import' && <ImportPanel groupId={id} onImported={loadAll} />}
    </div>
  );
}
