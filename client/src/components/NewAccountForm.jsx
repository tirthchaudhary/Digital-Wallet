import { useState } from 'react';

export default function NewAccountForm({ submitting, onCreateAccount }) {
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [accountType, setAccountType] = useState('USER');

  async function handleSubmit(e) {
    e.preventDefault();
    const ok = await onCreateAccount({ name, email, accountType });
    if (ok) {
      setName('');
      setEmail('');
      setAccountType('USER');
    }
  }

  return (
    <section className="card new-account-panel">
      <h2 className="card-title">Create New Wallet Account</h2>
      <form className="inline-form" onSubmit={handleSubmit}>
        <div className="form-group" style={{ marginBottom: 0 }}>
          <label>Name</label>
          <input
            className="input"
            type="text"
            placeholder="e.g. Rohan Mehta or Book Store"
            value={name}
            onChange={(e) => setName(e.target.value)}
            required
          />
        </div>

        <div className="form-group" style={{ marginBottom: 0 }}>
          <label>Email</label>
          <input
            className="input"
            type="email"
            placeholder="rohan@wallet.demo"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            required
          />
        </div>

        <div className="form-group" style={{ marginBottom: 0 }}>
          <label>Account Type</label>
          <select
            className="select"
            value={accountType}
            onChange={(e) => setAccountType(e.target.value)}
          >
            <option value="USER">User</option>
            <option value="SHOP">Shop / Merchant</option>
          </select>
        </div>

        <button type="submit" className="btn btn-primary" disabled={submitting}>
          Create Wallet
        </button>
      </form>
    </section>
  );
}
