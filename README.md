# Digital Wallet

A full-stack Digital Wallet built with **React**, **Node.js / Express**, and **SQLite (`node:sqlite`)**, designed around strict financial correctness: idempotent payments, zero negative balances, concurrency-safe transfers, and an append-only double-entry ledger.

---

## Deliverable 1: Design Note (Scaling to 10M Users & 2,000 Payments/Sec)

**Target:** Support **10 million users** and **2,000 payments/sec at peak** while guaranteeing exact balances, zero duplicate charges, and full end-of-day traceability for every rupee. *(Also available standalone in [DESIGN.md](./DESIGN.md).)*

1. **Shard the ACID Database by `wallet_id` (PostgreSQL/Citus or CockroachDB)**
   - **Why:** A single SQLite node serializes all writes on one machine, which bottlenecks well before 2,000 concurrent TPS.
   - **How:** Partition `wallets`, `transactions`, and `ledger_entries` across horizontal shards by `hash(wallet_id)`. Same-shard transfers commit in a single ACID transaction using `SELECT ... FOR UPDATE` acquired in ascending `wallet_id` order (preventing deadlocks). Cross-shard transfers use a **Transactional Outbox + Idempotent Saga** (reserve/debit → credit → confirm) with automatic rollback/compensation if any step fails.

2. **Two-Layer Idempotency (Redis Cache + SQL `UNIQUE` Constraint)**
   - **Why:** Unreliable mobile networks cause burst retries of the exact same payment request.
   - **How:** Check a distributed Redis cluster (`SETNX idempotency_key PROCESSING EX 86400`) at the API layer to catch and return cached responses for duplicate retries in `< 1 ms` without hitting the database. Back it with a permanent `UNIQUE (idempotency_key)` constraint in SQL as the source of truth so no payment can ever run twice even if Redis evicts a key.

3. **Split Hot-Merchant Wallets into Sub-Wallets (Eliminate Lock Contention)**
   - **Why:** Popular shops (e.g., transit, food chains) receiving hundreds of payments per second create a row-lock bottleneck on a single `UPDATE wallets WHERE id = shop_id` row.
   - **How:** Shard high-traffic merchant accounts into *N* virtual sub-wallets (e.g., 32 buckets), route incoming credits randomly across buckets so writes execute in parallel without contention, and periodically sweep/aggregate bucket balances into the merchant's main settlement wallet.

4. **Separate Reads from Writes (CQRS via CDC + Read Replicas)**
   - **Why:** Heavy transaction-history queries and end-of-day reporting should never slow down the 2,000 TPS payment write path.
   - **How:** Keep the primary sharded DB strictly for balance checks and ledger appends. Stream `transactions` and `ledger_entries` via Change Data Capture (**Debezium → Kafka**) into read replicas or an analytics store so users viewing balances/history read from replicas without touching the write path.

5. **Offload Non-Critical Work & Protect with Backpressure (Kafka + Rate Limiting)**
   - **Why:** External bank top-up webhooks, SMS/push receipts, and fraud checks are slow and should not hold open database transactions.
   - **How:** Publish post-commit events to Kafka for async notifications, receipts, and bank settlement reconciliation. Enforce per-user/IP rate limiting, strict DB statement timeouts, and circuit breakers at the API gateway so traffic spikes or slow bank APIs degrade gracefully.

6. **Integer Money & Automated End-of-Day Reconciliation**
   - **Why:** Floating-point arithmetic causes rounding drift, and every rupee must remain auditable at scale.
   - **How:** Store all amounts strictly as integer paise (`1 INR = 100 paise`) with `CHECK (balance_paise >= 0)`, treat `ledger_entries` as append-only (`DEBIT` + `CREDIT` per transfer), and run hourly + end-of-day reconciliation jobs verifying `wallet.balance_paise == SUM(credits - debits)` and `SUM(all wallets) == total bank inflows - total bank outflows`, raising immediate alerts on any mismatch.

---

## Deliverable 2: Working Project

### Core Guarantees
- **Integer Paise Precision**: All money is stored as `INTEGER` paise (`1 INR = 100 paise`) to eliminate floating-point rounding bugs.
- **Idempotency (`Idempotency-Key`)**: Every top-up and payment requires a unique `Idempotency-Key`. Retried requests return the original transaction (`200 OK`, `idempotentReplay: true`) without moving money twice; reusing a key for a different payload returns `409 Conflict`.
- **No Negative Balances**: Enforced at both the query level (`UPDATE wallets SET balance_paise = balance_paise - ? WHERE id = ? AND balance_paise >= ?`) and the SQL schema level (`CHECK (balance_paise >= 0)`).
- **Concurrency Safety**: SQLite runs in `WAL` mode with `PRAGMA busy_timeout = 5000` and `BEGIN IMMEDIATE` transactions so concurrent writers serialize cleanly without stale reads or deadlocks.
- **Full Traceability**: Every `TOPUP`, `TRANSFER`, and `MERCHANT_PAY` transaction appends immutable `DEBIT` / `CREDIT` rows with `balance_after_paise` to `ledger_entries`. `GET /api/audit` verifies system-wide ledger reconciliation and money conservation.

### Project Structure
```text
Digital-Wallet/
├── client/                         # React + Vite frontend
│   ├── src/
│   │   ├── components/             # Modular UI components
│   │   │   ├── AccountSwitcher.jsx
│   │   │   ├── AddMoneyCard.jsx
│   │   │   ├── BalanceHero.jsx
│   │   │   ├── HeaderBar.jsx
│   │   │   ├── HistoryTable.jsx
│   │   │   ├── NewAccountForm.jsx
│   │   │   └── PayCard.jsx
│   │   ├── api.js                  # Fetch wrapper & INR formatting
│   │   ├── App.jsx
│   │   └── index.css
│   └── vite.config.js              # Proxies /api -> http://localhost:4000
├── server/                         # Node.js + Express + SQLite backend
│   ├── src/
│   │   ├── db/
│   │   │   ├── connection.js       # WAL mode, foreign_keys, BEGIN IMMEDIATE helper
│   │   │   ├── schema.sql          # users, wallets, transactions, ledger_entries
│   │   │   ├── init.js
│   │   │   └── seed.js             # Seeds 3 users + 1 shop with traceable deposits
│   │   ├── routes/walletRoutes.js
│   │   ├── services/walletService.js
│   │   ├── utils/errors.js
│   │   ├── app.js
│   │   └── server.js
│   └── tests/wallet.test.js        # Idempotency, overdraft & concurrency test suite
├── DESIGN.md
└── README.md
```

### API Endpoints
| Method | Endpoint | Description |
|---|---|---|
| `GET` | `/api/health` | Health check |
| `GET` | `/api/users` | List all user and shop wallets |
| `POST` | `/api/users` | Create a new `USER` or `SHOP` wallet |
| `GET` | `/api/wallets/:userId/history` | Wallet balance, ledger history, and reconciliation check |
| `POST` | `/api/wallets/topup` | Add money from bank (requires `Idempotency-Key`) |
| `POST` | `/api/wallets/transfer` | Pay a user or shop (requires `Idempotency-Key`) |
| `GET` | `/api/audit` | End-of-day audit verifying all wallets match the ledger |

---

## Setup & Run Locally

**Prerequisite:** Node.js `v22+` (uses built-in `node:sqlite`).

### 1. Start the Backend (`http://localhost:4000`)
```bash
cd server
npm install
npm run dev
```
The database (`server/data/wallet.db`) is automatically initialized and seeded on first startup.

### 2. Start the Frontend (`http://localhost:5173`)
```bash
cd client
npm install
npm run dev
```

### 3. Run Automated Idempotency & Concurrency Tests
```bash
cd server
npm test
```
Tests verify:
- Sequential and parallel (`Promise.all`) idempotent retries execute **exactly once**
- `409 Conflict` when an `Idempotency-Key` is reused with different parameters
- Overdraft, self-transfer, and invalid decimal precision rejections
- 25 concurrent transfers racing against ₹1,000 balance (exactly 10 succeed, 15 rejected, zero negative balances)
- Cross-worker-thread concurrent database writes via `BEGIN IMMEDIATE`
