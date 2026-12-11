import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  createAccount,
  formatINR,
  generateIdempotencyKey,
  getAccounts,
  getSystemAudit,
  getWalletHistory,
  topUpWallet,
  transferFunds,
} from './api.js';
import AccountSwitcher from './components/AccountSwitcher.jsx';
import AddMoneyCard from './components/AddMoneyCard.jsx';
import BalanceHero from './components/BalanceHero.jsx';
import HeaderBar from './components/HeaderBar.jsx';
import HistoryTable from './components/HistoryTable.jsx';
import NewAccountForm from './components/NewAccountForm.jsx';
import PayCard from './components/PayCard.jsx';

export default function App() {
  const [accounts, setAccounts] = useState([]);
  const [selectedUserId, setSelectedUserId] = useState(null);
  const [historyData, setHistoryData] = useState(null);
  const [audit, setAudit] = useState(null);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [showNewAccount, setShowNewAccount] = useState(false);
  const [feedback, setFeedback] = useState(null);

  const loadAll = useCallback(async (targetUserId) => {
    const [acctList, auditData] = await Promise.all([
      getAccounts(),
      getSystemAudit(),
    ]);

    setAccounts(acctList);
    setAudit(auditData);

    const activeId =
      targetUserId && acctList.some((a) => a.userId === targetUserId)
        ? targetUserId
        : acctList[0]?.userId ?? null;

    setSelectedUserId(activeId);

    if (activeId) {
      const hist = await getWalletHistory(activeId);
      setHistoryData(hist);
    } else {
      setHistoryData(null);
    }
  }, []);

  useEffect(() => {
    (async () => {
      try {
        await loadAll(null);
      } catch (err) {
        setFeedback({ type: 'error', text: err.message });
      } finally {
        setLoading(false);
      }
    })();
  }, [loadAll]);

  const activeAccount = useMemo(
    () => accounts.find((a) => a.userId === selectedUserId) || null,
    [accounts, selectedUserId]
  );

  const recipientOptions = useMemo(
    () => accounts.filter((a) => a.userId !== selectedUserId),
    [accounts, selectedUserId]
  );

  async function handleSelectAccount(userId) {
    setSelectedUserId(userId);
    setFeedback(null);
    try {
      const hist = await getWalletHistory(userId);
      setHistoryData(hist);
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
    }
  }

  async function handleTopUp({ amount, note }) {
    if (!activeAccount) return false;

    setSubmitting(true);
    setFeedback(null);
    try {
      const idempotencyKey = generateIdempotencyKey('topup');
      const res = await topUpWallet({
        userId: activeAccount.userId,
        amount,
        note,
        idempotencyKey,
      });

      await loadAll(activeAccount.userId);
      setFeedback({
        type: 'success',
        text: `Added ${formatINR(res.data.transaction.amountPaise)} to ${activeAccount.name}'s wallet.`,
      });
      return true;
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
      return false;
    } finally {
      setSubmitting(false);
    }
  }

  async function handlePay({ toUserId, amount, note, simulateDoubleTap }) {
    if (!activeAccount || !toUserId) return false;

    setSubmitting(true);
    setFeedback(null);
    try {
      const idempotencyKey = generateIdempotencyKey('pay');
      const payload = {
        fromUserId: activeAccount.userId,
        toUserId,
        amount,
        note,
        idempotencyKey,
      };

      if (simulateDoubleTap) {
        const [r1, r2] = await Promise.all([
          transferFunds(payload),
          transferFunds(payload),
        ]);
        const replayCount = [r1, r2].filter((r) => r.data.idempotentReplay).length;

        await loadAll(activeAccount.userId);
        setFeedback({
          type: 'success',
          text: `Double-tap test: sent 2 identical requests with key ${idempotencyKey.slice(0, 14)}… → Executed ONCE (${replayCount} idempotent replay). Paid ${formatINR(r1.data.transaction.amountPaise)} to ${r1.data.toAccount.name}.`,
        });
      } else {
        const res = await transferFunds(payload);
        await loadAll(activeAccount.userId);
        setFeedback({
          type: 'success',
          text: `Paid ${formatINR(res.data.transaction.amountPaise)} to ${res.data.toAccount.name}.`,
        });
      }
      return true;
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
      return false;
    } finally {
      setSubmitting(false);
    }
  }

  async function handleCreateAccount({ name, email, accountType }) {
    setSubmitting(true);
    setFeedback(null);
    try {
      const created = await createAccount({ name, email, accountType });
      setShowNewAccount(false);
      await loadAll(created.userId);
      setFeedback({
        type: 'success',
        text: `Created ${created.accountType.toLowerCase()} wallet for ${created.name}.`,
      });
      return true;
    } catch (err) {
      setFeedback({ type: 'error', text: err.message });
      return false;
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <div className="container">
        <div className="card empty-state">Loading Digital Wallet...</div>
      </div>
    );
  }

  return (
    <div className="container">
      <HeaderBar
        audit={audit}
        showNewAccount={showNewAccount}
        onToggleNewAccount={() => setShowNewAccount((v) => !v)}
        onRefresh={() => loadAll(selectedUserId)}
      />

      {showNewAccount && (
        <NewAccountForm
          submitting={submitting}
          onCreateAccount={handleCreateAccount}
        />
      )}

      <AccountSwitcher
        accounts={accounts}
        selectedUserId={selectedUserId}
        onSelectAccount={handleSelectAccount}
      />

      {feedback && (
        <div
          className={`alert ${
            feedback.type === 'error' ? 'alert-error' : 'alert-success'
          }`}
          role="status"
        >
          <span>{feedback.text}</span>
          <button
            type="button"
            className="alert-close"
            onClick={() => setFeedback(null)}
            aria-label="Dismiss"
          >
            ×
          </button>
        </div>
      )}

      {activeAccount && (
        <>
          <BalanceHero
            account={activeAccount}
            reconciled={historyData?.reconciled}
          />

          <section className="actions-grid">
            <AddMoneyCard submitting={submitting} onTopUp={handleTopUp} />
            <PayCard
              recipientOptions={recipientOptions}
              submitting={submitting}
              onPay={handlePay}
            />
          </section>

          <HistoryTable
            accountName={activeAccount.name}
            history={historyData?.history || []}
          />
        </>
      )}
    </div>
  );
}
