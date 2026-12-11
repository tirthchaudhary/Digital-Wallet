import { useState } from 'react';
import { ArrowDownLeft, Plus } from 'lucide-react';

const PRESET_AMOUNTS = [100, 500, 1000];

export default function AddMoneyCard({ submitting, onTopUp }) {
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');

  async function handleSubmit(e) {
    e.preventDefault();
    const ok = await onTopUp({ amount, note });
    if (ok) {
      setAmount('');
      setNote('');
    }
  }

  return (
    <div className="card">
      <h2 className="card-title">
        <ArrowDownLeft size={18} color="#15803d" />
        Add Money from Bank
      </h2>
      <form onSubmit={handleSubmit}>
        <div className="form-group">
          <label>Amount (INR)</label>
          <input
            className="input"
            type="number"
            step="0.01"
            min="0.01"
            placeholder="e.g. 500"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            required
          />
          <div className="chips">
            {PRESET_AMOUNTS.map((preset) => (
              <button
                key={preset}
                type="button"
                className="chip-btn"
                onClick={() => setAmount(String(preset))}
              >
                +₹{preset}
              </button>
            ))}
          </div>
        </div>

        <div className="form-group">
          <label>Note (optional)</label>
          <input
            className="input"
            type="text"
            placeholder="e.g. HDFC Bank UPI"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>

        <button type="submit" className="btn btn-primary" disabled={submitting}>
          <Plus size={16} />
          Add Money
        </button>
      </form>
    </div>
  );
}
