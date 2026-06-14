import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '../api';

export default function Groups() {
  const [groups, setGroups] = useState([]);
  const [name, setName] = useState('');
  const [emails, setEmails] = useState('');
  const [error, setError] = useState('');

  async function load() {
    setGroups(await api('/groups'));
  }

  useEffect(() => {
    load();
  }, []);

  async function createGroup(e) {
    e.preventDefault();
    setError('');
    try {
      const memberEmails = emails.split(',').map((s) => s.trim()).filter(Boolean);
      await api('/groups', { method: 'POST', body: { name, memberEmails } });
      setName('');
      setEmails('');
      load();
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="container">
      <h2>Your Groups</h2>
      {groups.map((g) => (
        <div className="card" key={g.id}>
          <Link to={`/groups/${g.id}`}>{g.name}</Link>
        </div>
      ))}

      <div className="card">
        <h3>Create a new group</h3>
        <form onSubmit={createGroup}>
          <div className="row" style={{ marginBottom: 8 }}>
            <input placeholder="Group name" value={name} onChange={(e) => setName(e.target.value)} />
            <input
              placeholder="Member emails, comma separated"
              style={{ flex: 1 }}
              value={emails}
              onChange={(e) => setEmails(e.target.value)}
            />
            <button type="submit">Create</button>
          </div>
          {error && <p style={{ color: 'red' }}>{error}</p>}
        </form>
      </div>
    </div>
  );
}
