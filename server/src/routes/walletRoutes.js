import express from 'express';
import {
  createAccount,
  getSystemAudit,
  getWalletHistory,
  listAccounts,
  topUpWallet,
  transferFunds,
} from '../services/walletService.js';

function extractIdempotencyKey(req) {
  return req.get('Idempotency-Key') ?? req.body?.idempotencyKey;
}

export function createWalletRouter(db) {
  const router = express.Router();

  router.get('/health', (_req, res) => {
    res.json({ ok: true, timestamp: new Date().toISOString() });
  });

  router.get('/users', (_req, res) => {
    const accounts = listAccounts(db);
    res.json({ accounts });
  });

  router.post('/users', (req, res) => {
    const account = createAccount(db, req.body || {});
    res.status(201).json({ account });
  });

  router.get('/wallets/:userId/history', (req, res) => {
    const data = getWalletHistory(db, req.params.userId);
    res.json(data);
  });

  router.post('/wallets/topup', (req, res) => {
    const idempotencyKey = extractIdempotencyKey(req);
    const result = topUpWallet(db, {
      ...(req.body || {}),
      idempotencyKey,
    });
    res.status(result.idempotentReplay ? 200 : 201).json(result);
  });

  router.post('/wallets/transfer', (req, res) => {
    const idempotencyKey = extractIdempotencyKey(req);
    const result = transferFunds(db, {
      ...(req.body || {}),
      idempotencyKey,
    });
    res.status(result.idempotentReplay ? 200 : 201).json(result);
  });

  router.get('/audit', (_req, res) => {
    const audit = getSystemAudit(db);
    res.json(audit);
  });

  return router;
}
