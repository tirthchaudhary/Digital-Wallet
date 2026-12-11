import { Plus, RefreshCw, ShieldCheck, Wallet } from 'lucide-react';
import { formatINR } from '../api.js';

export default function HeaderBar({
  audit,
  showNewAccount,
  onToggleNewAccount,
  onRefresh,
}) {
  const isHealthy = audit?.allWalletsReconciled && audit?.moneyConserved;

  return (
    <header className="topbar">
      <div className="brand">
        <div className="brand-icon">
          <Wallet size={22} />
        </div>
        <div>
          <h1>Digital Wallet</h1>
          <p>Idempotent payments &amp; traceable double-entry ledger</p>
        </div>
      </div>

      <div className="topbar-actions">
        {audit && (
          <div
            className={`audit-pill ${isHealthy ? '' : 'warn'}`}
            title="End-of-day check: every wallet matches its ledger and total balances equal bank inflows"
          >
            <ShieldCheck size={16} />
            <span>
              {isHealthy
                ? `Ledger Reconciled • ${formatINR(audit.totalWalletBalancePaise)} Total`
                : 'Reconciliation Mismatch'}
            </span>
          </div>
        )}

        <button
          type="button"
          className="btn btn-secondary"
          onClick={onToggleNewAccount}
          aria-expanded={showNewAccount}
        >
          <Plus size={16} />
          New Account
        </button>

        <button
          type="button"
          className="btn btn-secondary"
          onClick={onRefresh}
          title="Refresh balances and history"
          aria-label="Refresh balances and history"
        >
          <RefreshCw size={16} />
        </button>
      </div>
    </header>
  );
}
