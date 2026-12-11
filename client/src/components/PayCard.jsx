import { useEffect, useState } from 'react';
import { ArrowUpRight, Send } from 'lucide-react';
import { formatINR } from '../api.js';

export default function PayCard({ recipientOptions, submitting, onPay }) {
  const [recipientId, setRecipientId] = useState('');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  const [simulateDoubleTap, setSimulateDoubleTap] = useState(false);

  useEffect(() => {
    if (
      recipientOptions.length > 0 &&
      !recipientOptions.some((r) => String(r.userId) === String(recipientId))
    ) {
      setRecipientId(String(recipientOptions[0].userId));
    }
  }, [recipientOptions, recipientId]);

  async function handleSubmit(e) {
    e.preventDefault();
    if (!recipientId) return;

    const ok = await onPay({
      toUserId: Number(recipientId),
      amount,
      note,
      simulateDoubleTap,
    });
    if (ok) {
      setAmount('');
      setNote('');
    }
  }

  return (
    <div className="card">
      <h2 className="card-title">
        <ArrowUpRight size={18} color="#2563eb" />
        Pay User or Shop
      </h2>
      <form onSubmit={handleSubmit}>
        <div className="form-group">
          <label>Recipient</label>
          <select
            className="select"
            value={recipientId}
            onChange={(e) => setRecipientId(e.target.value)}
            required
          >
            {recipientOptions.map((r) => (
              <option key={r.userId} value={r.userId}>
                {r.name} ({r.accountType}) — {formatINR(r.balancePaise)}
              </option>
            ))}
          </select>
        </div>

        <div className="form-group">
          <label>Amount (INR)</label>
          <input
            className="input"
            type="number"
            step="0.01"
            min="0.01"
            placeholder="e.g. 150"
            value={amount}
            onChange={(e) => setAmount(e.target.value)}
            required
          />
        </div>

        <div className="form-group">
          <label>Note (optional)</label>
          <input
            className="input"
            type="text"
            placeholder="e.g. Coffee & snacks"
            value={note}
            onChange={(e) => setNote(e.target.value)}
          />
        </div>

        <label className="checkbox-row">
          <input
            type="checkbox"
            checked={simulateDoubleTap}
            onChange={(e) => setSimulateDoubleTap(e.target.checked)}
          />
          <span>
            <strong>Simulate unreliable network (send twice)</strong> — fires 2
            concurrent requests with the same Idempotency-Key
          </span>
        </label>

        <button
          type="submit"
          className="btn btn-primary"
          disabled={submitting || recipientOptions.length === 0}
        >
          <Send size={16} />
          {simulateDoubleTap ? 'Pay Now (Send Twice)' : 'Pay Now'}
        </button>
      </form>
    </div>
  );
}
