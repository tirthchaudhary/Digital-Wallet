import crypto from 'node:crypto';
import { runInTransaction } from '../db/connection.js';
import { badRequest, conflict, notFound } from '../utils/errors.js';

/**
 * Parses and validates a monetary amount strictly into positive integer paise.
 * Accepts either `amountPaise` (integer) or `amount` (INR with up to 2 decimals).
 */
export function parseAmountPaise({ amountPaise, amount }) {
  if (amountPaise !== undefined && amountPaise !== null) {
    if (!Number.isSafeInteger(amountPaise) || amountPaise <= 0) {
      throw badRequest(
        'INVALID_AMOUNT',
        'amountPaise must be a positive integer.'
      );
    }
    return amountPaise;
  }

  if (amount === undefined || amount === null || amount === '') {
    throw badRequest('INVALID_AMOUNT', 'Amount is required.');
  }

  const str = String(amount).trim();
  if (!/^\d+(\.\d{1,2})?$/.test(str)) {
    throw badRequest(
      'INVALID_AMOUNT',
      'Amount must be a positive number with at most 2 decimal places.'
    );
  }

  const parsedPaise = Math.round(Number(str) * 100);
  if (!Number.isSafeInteger(parsedPaise) || parsedPaise <= 0) {
    throw badRequest('INVALID_AMOUNT', 'Amount must be greater than zero.');
  }

  return parsedPaise;
}

export function parsePositiveIntId(value, fieldName) {
  const num = Number(value);
  if (!Number.isSafeInteger(num) || num <= 0) {
    throw badRequest('INVALID_ID', `${fieldName} must be a positive integer.`);
  }
  return num;
}

export function parseIdempotencyKey(key) {
  if (typeof key !== 'string' || key.trim().length < 4 || key.trim().length > 128) {
    throw badRequest(
      'INVALID_IDEMPOTENCY_KEY',
      'A valid Idempotency-Key (4-128 chars) is required.'
    );
  }
  return key.trim();
}

function formatWalletRow(row) {
  return {
    userId: row.user_id,
    walletId: row.wallet_id,
    name: row.name,
    email: row.email,
    accountType: row.account_type,
    balancePaise: row.balance_paise,
    currency: row.currency,
    updatedAt: row.updated_at,
  };
}

function formatTransactionRow(row) {
  return {
    id: row.id,
    idempotencyKey: row.idempotency_key,
    type: row.type,
    fromWalletId: row.from_wallet_id,
    toWalletId: row.to_wallet_id,
    amountPaise: row.amount_paise,
    status: row.status,
    note: row.note,
    createdAt: row.created_at,
  };
}

function getWalletByUserId(db, userId) {
  return db
    .prepare(
      `
      SELECT
        u.id AS user_id,
        u.name,
        u.email,
        u.account_type,
        w.id AS wallet_id,
        w.balance_paise,
        w.currency,
        w.updated_at
      FROM users u
      JOIN wallets w ON w.user_id = u.id
      WHERE u.id = ?
    `
    )
    .get(userId);
}

/**
 * Lists all user and shop accounts with their current wallet balances.
 */
export function listAccounts(db) {
  const rows = db
    .prepare(
      `
      SELECT
        u.id AS user_id,
        u.name,
        u.email,
        u.account_type,
        w.id AS wallet_id,
        w.balance_paise,
        w.currency,
        w.updated_at
      FROM users u
      JOIN wallets w ON w.user_id = u.id
      ORDER BY u.id ASC
    `
    )
    .all();

  return rows.map(formatWalletRow);
}

/**
 * Creates a new USER or SHOP account along with a zero-balance wallet.
 */
export function createAccount(db, { name, email, accountType = 'USER' }) {
  if (typeof name !== 'string' || name.trim().length < 2) {
    throw badRequest('INVALID_NAME', 'Name must be at least 2 characters.');
  }
  if (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
    throw badRequest('INVALID_EMAIL', 'A valid email address is required.');
  }
  if (!['USER', 'SHOP'].includes(accountType)) {
    throw badRequest('INVALID_ACCOUNT_TYPE', 'accountType must be USER or SHOP.');
  }

  const cleanName = name.trim();
  const cleanEmail = email.trim().toLowerCase();

  try {
    return runInTransaction(db, () => {
      const userRes = db
        .prepare('INSERT INTO users (name, email, account_type) VALUES (?, ?, ?)')
        .run(cleanName, cleanEmail, accountType);
      const userId = Number(userRes.lastInsertRowid);

      db.prepare('INSERT INTO wallets (user_id, balance_paise) VALUES (?, 0)').run(
        userId
      );

      return formatWalletRow(getWalletByUserId(db, userId));
    });
  } catch (err) {
    if (err.message && err.message.includes('UNIQUE constraint failed: users.email')) {
      throw conflict('EMAIL_EXISTS', 'An account with this email already exists.');
    }
    throw err;
  }
}

/**
 * Returns wallet balance, traceable ledger history, and reconciliation check for a user.
 */
export function getWalletHistory(db, rawUserId) {
  const userId = parsePositiveIntId(rawUserId, 'userId');
  const account = getWalletByUserId(db, userId);
  if (!account) {
    throw notFound('USER_NOT_FOUND', `User ${userId} was not found.`);
  }

  const entries = db
    .prepare(
      `
      SELECT
        l.id AS ledger_id,
        l.transaction_id,
        l.direction,
        l.amount_paise,
        l.balance_after_paise,
        l.created_at,
        t.idempotency_key,
        t.type,
        t.status,
        t.note,
        t.from_wallet_id,
        t.to_wallet_id,
        from_u.id AS from_user_id,
        from_u.name AS from_user_name,
        from_u.account_type AS from_account_type,
        to_u.id AS to_user_id,
        to_u.name AS to_user_name,
        to_u.account_type AS to_account_type
      FROM ledger_entries l
      JOIN transactions t ON t.id = l.transaction_id
      LEFT JOIN wallets from_w ON from_w.id = t.from_wallet_id
      LEFT JOIN users from_u ON from_u.id = from_w.user_id
      JOIN wallets to_w ON to_w.id = t.to_wallet_id
      JOIN users to_u ON to_u.id = to_w.user_id
      WHERE l.wallet_id = ?
      ORDER BY l.id DESC
    `
    )
    .all(account.wallet_id);

  const sumRow = db
    .prepare(
      `
      SELECT COALESCE(
        SUM(CASE WHEN direction = 'CREDIT' THEN amount_paise ELSE -amount_paise END),
        0
      ) AS ledger_sum
      FROM ledger_entries
      WHERE wallet_id = ?
    `
    )
    .get(account.wallet_id);

  return {
    account: formatWalletRow(account),
    reconciled: account.balance_paise === sumRow.ledger_sum,
    ledgerSumPaise: sumRow.ledger_sum,
    history: entries.map((e) => ({
      ledgerId: e.ledger_id,
      transactionId: e.transaction_id,
      idempotencyKey: e.idempotency_key,
      type: e.type,
      direction: e.direction,
      amountPaise: e.amount_paise,
      balanceAfterPaise: e.balance_after_paise,
      status: e.status,
      note: e.note,
      fromUser: e.from_user_id
        ? { id: e.from_user_id, name: e.from_user_name, accountType: e.from_account_type }
        : { id: null, name: 'Bank Deposit', accountType: 'BANK' },
      toUser: {
        id: e.to_user_id,
        name: e.to_user_name,
        accountType: e.to_account_type,
      },
      createdAt: e.created_at,
    })),
  };
}

/**
 * Adds money from a bank into a wallet inside an idempotent ACID transaction.
 */
export function topUpWallet(db, { userId, amountPaise, amount, idempotencyKey, note = '' }) {
  const cleanUserId = parsePositiveIntId(userId, 'userId');
  const cleanPaise = parseAmountPaise({ amountPaise, amount });
  const cleanKey = parseIdempotencyKey(idempotencyKey);
  const cleanNote = typeof note === 'string' ? note.trim().slice(0, 200) : '';

  return runInTransaction(db, () => {
    const target = getWalletByUserId(db, cleanUserId);
    if (!target) {
      throw notFound('USER_NOT_FOUND', `User ${cleanUserId} was not found.`);
    }

    const existingTx = db
      .prepare('SELECT * FROM transactions WHERE idempotency_key = ?')
      .get(cleanKey);

    if (existingTx) {
      const samePayload =
        existingTx.type === 'TOPUP' &&
        existingTx.from_wallet_id === null &&
        existingTx.to_wallet_id === target.wallet_id &&
        existingTx.amount_paise === cleanPaise;

      if (!samePayload) {
        throw conflict(
          'IDEMPOTENCY_CONFLICT',
          'Idempotency-Key was already used for a different request.'
        );
      }

      return {
        idempotentReplay: true,
        transaction: formatTransactionRow(existingTx),
        account: formatWalletRow(target),
      };
    }

    const updatedWallet = db
      .prepare(
        `
        UPDATE wallets
        SET balance_paise = balance_paise + ?, updated_at = datetime('now')
        WHERE id = ?
        RETURNING balance_paise, updated_at
      `
      )
      .get(cleanPaise, target.wallet_id);

    const txId = crypto.randomUUID();
    const txNote = cleanNote || 'Bank top-up';

    const insertedTx = db
      .prepare(
        `
        INSERT INTO transactions (id, idempotency_key, type, from_wallet_id, to_wallet_id, amount_paise, status, note)
        VALUES (?, ?, 'TOPUP', NULL, ?, ?, 'COMPLETED', ?)
        RETURNING *
      `
      )
      .get(txId, cleanKey, target.wallet_id, cleanPaise, txNote);

    db.prepare(
      `
      INSERT INTO ledger_entries (transaction_id, wallet_id, direction, amount_paise, balance_after_paise)
      VALUES (?, ?, 'CREDIT', ?, ?)
    `
    ).run(txId, target.wallet_id, cleanPaise, updatedWallet.balance_paise);

    return {
      idempotentReplay: false,
      transaction: formatTransactionRow(insertedTx),
      account: formatWalletRow({
        ...target,
        balance_paise: updatedWallet.balance_paise,
        updated_at: updatedWallet.updated_at,
      }),
    };
  });
}

/**
 * Atomically transfers money between users or to a shop with idempotency and overdraft protection.
 */
export function transferFunds(
  db,
  { fromUserId, toUserId, amountPaise, amount, idempotencyKey, note = '' }
) {
  const cleanFromId = parsePositiveIntId(fromUserId, 'fromUserId');
  const cleanToId = parsePositiveIntId(toUserId, 'toUserId');
  if (cleanFromId === cleanToId) {
    throw badRequest('SELF_TRANSFER', 'Cannot transfer money to the same wallet.');
  }

  const cleanPaise = parseAmountPaise({ amountPaise, amount });
  const cleanKey = parseIdempotencyKey(idempotencyKey);
  const cleanNote = typeof note === 'string' ? note.trim().slice(0, 200) : '';

  return runInTransaction(db, () => {
    const sender = getWalletByUserId(db, cleanFromId);
    if (!sender) {
      throw notFound('SENDER_NOT_FOUND', `Sender user ${cleanFromId} was not found.`);
    }

    const receiver = getWalletByUserId(db, cleanToId);
    if (!receiver) {
      throw notFound('RECEIVER_NOT_FOUND', `Receiver user ${cleanToId} was not found.`);
    }

    const txType = receiver.account_type === 'SHOP' ? 'MERCHANT_PAY' : 'TRANSFER';

    const existingTx = db
      .prepare('SELECT * FROM transactions WHERE idempotency_key = ?')
      .get(cleanKey);

    if (existingTx) {
      const samePayload =
        existingTx.type === txType &&
        existingTx.from_wallet_id === sender.wallet_id &&
        existingTx.to_wallet_id === receiver.wallet_id &&
        existingTx.amount_paise === cleanPaise;

      if (!samePayload) {
        throw conflict(
          'IDEMPOTENCY_CONFLICT',
          'Idempotency-Key was already used for a different request.'
        );
      }

      return {
        idempotentReplay: true,
        transaction: formatTransactionRow(existingTx),
        fromAccount: formatWalletRow(sender),
        toAccount: formatWalletRow(receiver),
      };
    }

    // Atomic conditional debit prevents negative balances even under concurrency
    const updatedSender = db
      .prepare(
        `
        UPDATE wallets
        SET balance_paise = balance_paise - ?, updated_at = datetime('now')
        WHERE id = ? AND balance_paise >= ?
        RETURNING balance_paise, updated_at
      `
      )
      .get(cleanPaise, sender.wallet_id, cleanPaise);

    if (!updatedSender) {
      throw badRequest(
        'INSUFFICIENT_BALANCE',
        `Insufficient balance in ${sender.name}'s wallet.`,
        { availablePaise: sender.balance_paise, requestedPaise: cleanPaise }
      );
    }

    const updatedReceiver = db
      .prepare(
        `
        UPDATE wallets
        SET balance_paise = balance_paise + ?, updated_at = datetime('now')
        WHERE id = ?
        RETURNING balance_paise, updated_at
      `
      )
      .get(cleanPaise, receiver.wallet_id);

    const txId = crypto.randomUUID();
    const txNote =
      cleanNote ||
      (txType === 'MERCHANT_PAY'
        ? `Paid shop ${receiver.name}`
        : `Transfer to ${receiver.name}`);

    const insertedTx = db
      .prepare(
        `
        INSERT INTO transactions (id, idempotency_key, type, from_wallet_id, to_wallet_id, amount_paise, status, note)
        VALUES (?, ?, ?, ?, ?, ?, 'COMPLETED', ?)
        RETURNING *
      `
      )
      .get(
        txId,
        cleanKey,
        txType,
        sender.wallet_id,
        receiver.wallet_id,
        cleanPaise,
        txNote
      );

    const insertLedger = db.prepare(
      `
      INSERT INTO ledger_entries (transaction_id, wallet_id, direction, amount_paise, balance_after_paise)
      VALUES (?, ?, ?, ?, ?)
    `
    );

    insertLedger.run(
      txId,
      sender.wallet_id,
      'DEBIT',
      cleanPaise,
      updatedSender.balance_paise
    );
    insertLedger.run(
      txId,
      receiver.wallet_id,
      'CREDIT',
      cleanPaise,
      updatedReceiver.balance_paise
    );

    return {
      idempotentReplay: false,
      transaction: formatTransactionRow(insertedTx),
      fromAccount: formatWalletRow({
        ...sender,
        balance_paise: updatedSender.balance_paise,
        updated_at: updatedSender.updated_at,
      }),
      toAccount: formatWalletRow({
        ...receiver,
        balance_paise: updatedReceiver.balance_paise,
        updated_at: updatedReceiver.updated_at,
      }),
    };
  });
}

/**
 * End-of-day audit verifying total balances, net inflows, and ledger reconciliation across all wallets.
 */
export function getSystemAudit(db) {
  const walletChecks = db
    .prepare(
      `
      SELECT
        w.id AS wallet_id,
        u.id AS user_id,
        u.name,
        u.account_type,
        w.balance_paise,
        COALESCE(SUM(CASE WHEN l.direction = 'CREDIT' THEN l.amount_paise ELSE -l.amount_paise END), 0) AS ledger_sum_paise
      FROM wallets w
      JOIN users u ON u.id = w.user_id
      LEFT JOIN ledger_entries l ON l.wallet_id = w.id
      GROUP BY w.id
      ORDER BY w.id ASC
    `
    )
    .all();

  const totalTopups = db
    .prepare(
      "SELECT COALESCE(SUM(amount_paise), 0) AS total FROM transactions WHERE type = 'TOPUP' AND status = 'COMPLETED'"
    )
    .get().total;

  const totalTxCount = db
    .prepare('SELECT COUNT(*) AS count FROM transactions')
    .get().count;

  const totalWalletBalancePaise = walletChecks.reduce(
    (sum, w) => sum + w.balance_paise,
    0
  );
  const allWalletsReconciled = walletChecks.every(
    (w) => w.balance_paise === w.ledger_sum_paise && w.balance_paise >= 0
  );

  return {
    allWalletsReconciled,
    moneyConserved: totalWalletBalancePaise === totalTopups,
    totalWalletBalancePaise,
    totalBankInflowsPaise: totalTopups,
    totalTransactionCount: totalTxCount,
    wallets: walletChecks.map((w) => ({
      userId: w.user_id,
      walletId: w.wallet_id,
      name: w.name,
      accountType: w.account_type,
      balancePaise: w.balance_paise,
      ledgerSumPaise: w.ledger_sum_paise,
      reconciled: w.balance_paise === w.ledger_sum_paise,
    })),
  };
}

