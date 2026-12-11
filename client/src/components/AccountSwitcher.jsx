import { Store, User } from 'lucide-react';
import { formatINR } from '../api.js';

export default function AccountSwitcher({
  accounts,
  selectedUserId,
  onSelectAccount,
}) {
  return (
    <section className="accounts-strip" aria-label="Accounts">
      {accounts.map((acc) => {
        const isShop = acc.accountType === 'SHOP';
        const isActive = acc.userId === selectedUserId;

        return (
          <button
            key={acc.userId}
            type="button"
            className={`account-tab ${isActive ? 'active' : ''}`}
            onClick={() => onSelectAccount(acc.userId)}
          >
            <div className="account-tab-top">
              <span className="account-name">{acc.name}</span>
              <span className={`badge ${isShop ? 'badge-shop' : 'badge-user'}`}>
                {isShop ? <Store size={11} /> : <User size={11} />}
                {acc.accountType}
              </span>
            </div>
            <div className="account-bal">{formatINR(acc.balancePaise)}</div>
          </button>
        );
      })}
    </section>
  );
}
