import crypto from 'node:crypto';
import { getDb, initializeSchema, runInTransaction } from './connection.js';

const SEED_ACCOUNTS = [
  {
    name: 'Alice Sharma',
    email: 'alice@wallet.demo',
    account_type: 'USER',
    initial_paise: 500000, // ₹5,000.00
    seed_key: 'seed-topup-alice-v1',
  },
  {
    name: 'Bob Verma',
    email: 'bob@wallet.demo',
    account_type: 'USER',
    initial_paise: 250000, // ₹2,500.00
    seed_key: 'seed-topup-bob-v1',
  },
  {
    name: 'Priya Nair',
    email: 'priya@wallet.demo',
    account_type: 'USER',
    initial_paise: 100000, // ₹1,000.00
    seed_key: 'seed-topup-priya-v1',
  },
  {
    name: 'Chai Point (Shop)',
    email: 'chaipoint@shop.demo',
    account_type: 'SHOP',
    initial_paise: 0, // ₹0.00
    seed_key: null,
  },
];

/**
 * Idempotently seeds sample users, shops, wallets, and traceable initial top-ups.
 */
export function seedDatabase(db = getDb()) {
  initializeSchema(db);

  const existingCount = db.prepare('SELECT COUNT(*) AS count FROM users').get().count;
  if (existingCount > 0) {
    console.log(`Database already has ${existingCount} user(s); skipping seed.`);
    return;
  }

  runInTransaction(db, () => {
    const insertUser = db.prepare(
      'INSERT INTO users (name, email, account_type) VALUES (?, ?, ?)'
    );
    const insertWallet = db.prepare(
      'INSERT INTO wallets (user_id, balance_paise) VALUES (?, ?)'
    );
    const insertTx = db.prepare(`
      INSERT INTO transactions (id, idempotency_key, type, from_wallet_id, to_wallet_id, amount_paise, status, note)
      VALUES (?, ?, 'TOPUP', NULL, ?, ?, 'COMPLETED', ?)
    `);
    const insertLedger = db.prepare(`
      INSERT INTO ledger_entries (transaction_id, wallet_id, direction, amount_paise, balance_after_paise)
      VALUES (?, ?, 'CREDIT', ?, ?)
    `);

    for (const acc of SEED_ACCOUNTS) {
      const userResult = insertUser.run(acc.name, acc.email, acc.account_type);
      const userId = Number(userResult.lastInsertRowid);

      const walletResult = insertWallet.run(userId, acc.initial_paise);
      const walletId = Number(walletResult.lastInsertRowid);

      if (acc.initial_paise > 0) {
        const txId = crypto.randomUUID();
        insertTx.run(
          txId,
          acc.seed_key,
          walletId,
          acc.initial_paise,
          'Initial bank opening deposit'
        );
        insertLedger.run(txId, walletId, acc.initial_paise, acc.initial_paise);
      }
    }
  });

  console.log('Seeded 4 accounts (3 users, 1 shop) with traceable opening balances.');
}

// Run when invoked directly via `node src/db/seed.js`
if (process.argv[1] && process.argv[1].endsWith('seed.js')) {
  seedDatabase();
}
