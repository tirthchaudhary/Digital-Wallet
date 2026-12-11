import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { Worker } from 'node:worker_threads';
import { createApp } from '../src/app.js';
import { initializeSchema, openDatabase } from '../src/db/connection.js';
import { seedDatabase } from '../src/db/seed.js';

async function startTestServer() {
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wallet-test-'));
  const dbPath = path.join(tempDir, 'test-wallet.db');
  const db = openDatabase(dbPath);
  initializeSchema(db);
  seedDatabase(db);

  const app = createApp(db);
  const server = await new Promise((resolve) => {
    const s = app.listen(0, '127.0.0.1', () => resolve(s));
  });

  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}/api`;

  return {
    db,
    dbPath,
    tempDir,
    baseUrl,
    async close() {
      await new Promise((resolve) => server.close(resolve));
      db.close();
      fs.rmSync(tempDir, { recursive: true, force: true });
    },
  };
}

async function apiJson(baseUrl, route, options = {}) {
  const res = await fetch(`${baseUrl}${route}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });
  const body = await res.json();
  return { status: res.status, body };
}

describe('Digital Wallet API - Idempotency, Overdraft & Concurrency', () => {
  let ctx;

  beforeEach(async () => {
    ctx = await startTestServer();
  });

  afterEach(async () => {
    await ctx.close();
  });

  it('seeds accounts and passes initial end-of-day audit reconciliation', async () => {
    const { status, body } = await apiJson(ctx.baseUrl, '/users');
    assert.equal(status, 200);
    assert.equal(body.accounts.length, 4);
    assert.equal(body.accounts[0].balancePaise, 500000); // Alice ₹5,000
    assert.equal(body.accounts[3].accountType, 'SHOP'); // Chai Point ₹0

    const audit = await apiJson(ctx.baseUrl, '/audit');
    assert.equal(audit.status, 200);
    assert.equal(audit.body.allWalletsReconciled, true);
    assert.equal(audit.body.moneyConserved, true);
    assert.equal(audit.body.totalWalletBalancePaise, 850000);
  });

  it('supports bank top-up and records traceable ledger history', async () => {
    const key = `topup-${crypto.randomUUID()}`;
    const res = await apiJson(ctx.baseUrl, '/wallets/topup', {
      method: 'POST',
      headers: { 'Idempotency-Key': key },
      body: JSON.stringify({ userId: 4, amount: '500.50', note: 'Register float' }),
    });

    assert.equal(res.status, 201);
    assert.equal(res.body.idempotentReplay, false);
    assert.equal(res.body.account.balancePaise, 50050);
    assert.equal(res.body.transaction.type, 'TOPUP');

    const hist = await apiJson(ctx.baseUrl, '/wallets/4/history');
    assert.equal(hist.status, 200);
    assert.equal(hist.body.reconciled, true);
    assert.equal(hist.body.history.length, 1);
    assert.equal(hist.body.history[0].direction, 'CREDIT');
    assert.equal(hist.body.history[0].amountPaise, 50050);
  });

  it('executes duplicate sequential and parallel idempotent requests exactly once', async () => {
    const key = `idem-${crypto.randomUUID()}`;
    const payload = {
      fromUserId: 1, // Alice ₹5,000
      toUserId: 4,   // Chai Point ₹0
      amount: 250,   // ₹250
      note: 'Morning chai & bun',
    };

    // Fire 10 simultaneous requests with the exact same Idempotency-Key
    const responses = await Promise.all(
      Array.from({ length: 10 }, () =>
        apiJson(ctx.baseUrl, '/wallets/transfer', {
          method: 'POST',
          headers: { 'Idempotency-Key': key },
          body: JSON.stringify(payload),
        })
      )
    );

    const createdCount = responses.filter((r) => r.status === 201).length;
    const replayCount = responses.filter(
      (r) => r.status === 200 && r.body.idempotentReplay === true
    ).length;

    assert.equal(createdCount, 1);
    assert.equal(replayCount, 9);

    const txIds = new Set(responses.map((r) => r.body.transaction.id));
    assert.equal(txIds.size, 1);

    // Also send one more sequential retry
    const lateRetry = await apiJson(ctx.baseUrl, '/wallets/transfer', {
      method: 'POST',
      headers: { 'Idempotency-Key': key },
      body: JSON.stringify(payload),
    });
    assert.equal(lateRetry.status, 200);
    assert.equal(lateRetry.body.idempotentReplay, true);
    assert.equal(lateRetry.body.transaction.id, responses[0].body.transaction.id);

    // Verify Alice lost ₹250 once and Chai Point gained ₹250 once
    const users = await apiJson(ctx.baseUrl, '/users');
    assert.equal(users.body.accounts[0].balancePaise, 475000);
    assert.equal(users.body.accounts[3].balancePaise, 25000);
  });

  it('rejects reusing an Idempotency-Key for a different payload with 409 Conflict', async () => {
    const key = `conflict-${crypto.randomUUID()}`;
    const first = await apiJson(ctx.baseUrl, '/wallets/transfer', {
      method: 'POST',
      headers: { 'Idempotency-Key': key },
      body: JSON.stringify({ fromUserId: 1, toUserId: 2, amount: 100 }),
    });
    assert.equal(first.status, 201);

    const second = await apiJson(ctx.baseUrl, '/wallets/transfer', {
      method: 'POST',
      headers: { 'Idempotency-Key': key },
      body: JSON.stringify({ fromUserId: 1, toUserId: 2, amount: 500 }),
    });
    assert.equal(second.status, 409);
    assert.equal(second.body.error.code, 'IDEMPOTENCY_CONFLICT');
  });

  it('prevents overdrafts, self-transfers, and invalid amounts', async () => {
    // Priya has ₹1,000 (100000 paise); try to spend ₹1,000.01
    const overdraft = await apiJson(ctx.baseUrl, '/wallets/transfer', {
      method: 'POST',
      headers: { 'Idempotency-Key': `overdraft-${crypto.randomUUID()}` },
      body: JSON.stringify({ fromUserId: 3, toUserId: 4, amount: '1000.01' }),
    });
    assert.equal(overdraft.status, 400);
    assert.equal(overdraft.body.error.code, 'INSUFFICIENT_BALANCE');

    const selfTx = await apiJson(ctx.baseUrl, '/wallets/transfer', {
      method: 'POST',
      headers: { 'Idempotency-Key': `self-${crypto.randomUUID()}` },
      body: JSON.stringify({ fromUserId: 1, toUserId: 1, amount: 50 }),
    });
    assert.equal(selfTx.status, 400);
    assert.equal(selfTx.body.error.code, 'SELF_TRANSFER');

    const badPrecision = await apiJson(ctx.baseUrl, '/wallets/topup', {
      method: 'POST',
      headers: { 'Idempotency-Key': `prec-${crypto.randomUUID()}` },
      body: JSON.stringify({ userId: 1, amount: '10.999' }),
    });
    assert.equal(badPrecision.status, 400);
    assert.equal(badPrecision.body.error.code, 'INVALID_AMOUNT');
  });

  it('leaves every balance accurate when 25 concurrent payments race on ₹1,000', async () => {
    // Priya (userId 3) starts with ₹1,000 (100000 paise).
    // Fire 25 concurrent ₹100 (10000 paise) payments to Chai Point (userId 4).
    const burst = await Promise.all(
      Array.from({ length: 25 }, (_, i) =>
        apiJson(ctx.baseUrl, '/wallets/transfer', {
          method: 'POST',
          headers: { 'Idempotency-Key': `race-${i}-${crypto.randomUUID()}` },
          body: JSON.stringify({
            fromUserId: 3,
            toUserId: 4,
            amountPaise: 10000,
            note: `Concurrent order #${i + 1}`,
          }),
        })
      )
    );

    const succeeded = burst.filter((r) => r.status === 201);
    const rejected = burst.filter(
      (r) => r.status === 400 && r.body.error.code === 'INSUFFICIENT_BALANCE'
    );

    assert.equal(succeeded.length, 10);
    assert.equal(rejected.length, 15);

    const audit = await apiJson(ctx.baseUrl, '/audit');
    assert.equal(audit.status, 200);
    assert.equal(audit.body.allWalletsReconciled, true);
    assert.equal(audit.body.moneyConserved, true);

    const priya = audit.body.wallets.find((w) => w.userId === 3);
    const shop = audit.body.wallets.find((w) => w.userId === 4);
    assert.equal(priya.balancePaise, 0);
    assert.equal(shop.balancePaise, 100000);
  });

  it('serializes concurrent writers across separate worker threads cleanly', async () => {
    const workerCode = `
      import { parentPort, workerData } from 'node:worker_threads';
      import { openDatabase } from ${JSON.stringify(
        new URL('../src/db/connection.js', import.meta.url).href
      )};
      import { transferFunds } from ${JSON.stringify(
        new URL('../src/services/walletService.js', import.meta.url).href
      )};

      const db = openDatabase(workerData.dbPath);
      let ok = 0;
      let rejected = 0;
      for (let i = 0; i < 12; i++) {
        try {
          transferFunds(db, {
            fromUserId: 3,
            toUserId: 4,
            amountPaise: 10000,
            idempotencyKey: workerData.prefix + '-' + i,
          });
          ok++;
        } catch (err) {
          if (err.code === 'INSUFFICIENT_BALANCE') {
            rejected++;
          } else {
            throw err;
          }
        }
      }
      db.close();
      parentPort.postMessage({ ok, rejected });
    `;

    const runWorker = (prefix) =>
      new Promise((resolve, reject) => {
        const w = new Worker(workerCode, {
          eval: true,
          workerData: { dbPath: ctx.dbPath, prefix },
        });
        w.on('message', resolve);
        w.on('error', reject);
      });

    // Two worker threads simultaneously try 12 x ₹100 each (24 total) against Priya's ₹1,000
    const [w1, w2] = await Promise.all([runWorker('w1'), runWorker('w2')]);
    assert.equal(w1.ok + w2.ok, 10);
    assert.equal(w1.rejected + w2.rejected, 14);

    const audit = await apiJson(ctx.baseUrl, '/audit');
    assert.equal(audit.body.allWalletsReconciled, true);
    assert.equal(audit.body.moneyConserved, true);
    assert.equal(audit.body.wallets.find((w) => w.userId === 3).balancePaise, 0);
    assert.equal(audit.body.wallets.find((w) => w.userId === 4).balancePaise, 100000);
  });
});
