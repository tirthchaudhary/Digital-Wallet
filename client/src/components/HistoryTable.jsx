import { formatINR } from '../api.js';

export default function HistoryTable({ accountName, history = [] }) {
  return (
    <section className="card">
      <div className="history-header">
        <h2 className="card-title" style={{ margin: 0 }}>
          Transaction &amp; Ledger History
        </h2>
        <span className="mono">{history.length} ledger entries</span>
      </div>

      {history.length === 0 ? (
        <div className="empty-state">
          No transactions yet for {accountName}. Add money or send a payment to
          see entries here.
        </div>
      ) : (
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Type</th>
                <th>Details</th>
                <th>Amount</th>
                <th>Balance After</th>
                <th>Idempotency Key</th>
                <th>Time (UTC)</th>
              </tr>
            </thead>
            <tbody>
              {history.map((item) => {
                const isCredit = item.direction === 'CREDIT';
                const counterparty = isCredit
                  ? `From ${item.fromUser.name}`
                  : `To ${item.toUser.name}`;

                const badgeClass =
                  item.type === 'TOPUP'
                    ? 'badge-topup'
                    : item.type === 'MERCHANT_PAY'
                    ? 'badge-merchant'
                    : 'badge-transfer';

                return (
                  <tr key={item.ledgerId}>
                    <td>
                      <span className={`badge ${badgeClass}`}>{item.type}</span>
                    </td>
                    <td>
                      <div style={{ fontWeight: 600 }}>{counterparty}</div>
                      {item.note && (
                        <div style={{ fontSize: '0.8rem', color: '#64748b' }}>
                          {item.note}
                        </div>
                      )}
                    </td>
                    <td className={isCredit ? 'amt-credit' : 'amt-debit'}>
                      {isCredit ? '+' : '-'}
                      {formatINR(item.amountPaise)}
                    </td>
                    <td>{formatINR(item.balanceAfterPaise)}</td>
                    <td className="mono" title={item.idempotencyKey}>
                      {item.idempotencyKey.length > 18
                        ? `${item.idempotencyKey.slice(0, 18)}…`
                        : item.idempotencyKey}
                    </td>
                    <td className="mono">{item.createdAt}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
