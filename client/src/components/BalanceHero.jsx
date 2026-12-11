import { CheckCircle2 } from 'lucide-react';
import { formatINR } from '../api.js';

export default function BalanceHero({ account, reconciled }) {
  if (!account) return null;

  return (
    <section className="card balance-hero">
      <div>
        <div className="label">
          {account.name} ({account.accountType})
        </div>
        <div className="amount">{formatINR(account.balancePaise)}</div>
        <div className="meta">{account.email}</div>
      </div>

      {reconciled !== undefined && (
        <div className="reconcile-chip">
          <CheckCircle2 size={16} />
          <span>
            {reconciled ? 'Balance matches ledger' : 'Ledger mismatch'}
          </span>
        </div>
      )}
    </section>
  );
}
