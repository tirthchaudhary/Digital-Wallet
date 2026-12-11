# Digital Wallet

A full-stack Digital Wallet built with **React**, **Node.js / Express**, and **SQLite (`node:sqlite`)**, designed around strict financial correctness: idempotent payments, zero negative balances, concurrency-safe transfers, and an append-only double-entry ledger.

---

## Deliverable 1: Design Note (Scaling to 10M Users & 2,000 Payments/Sec)

To scale from this single-node SQLite prototype to **10 million users** and **2,000 payments/sec at peak** while keeping balances exact and every rupee traceable:

- **Sharded ACID Database by `wallet_id`**: Replace single-node SQLite with horizontally sharded PostgreSQL (Citus) or distributed SQL (CockroachDB) partitioned by `hash(wallet_id)`. Intra-shard transfers execute in a single ACID transaction with `SELECT ... FOR UPDATE` acquired in deterministic `wallet_id` order (preventing deadlocks), while cross-shard transfers use a Transactional Outbox + idempotent Saga (reserve/debit → credit → confirm) with automatic compensation on failure.
- **Two-Layer Idempotency (Redis + DB `UNIQUE` Constraint)**: Cache in-flight and completed `idempotency_key` results in a Redis cluster (`SET NX EX`) at the API tier to absorb mobile network retry storms in `< 1 ms`, backed by a permanent `UNIQUE (idempotency_key)` constraint in SQL so no payment can ever execute twice even on cache eviction.
- **Hot-Merchant Sub-Wallet Sharding**: Popular shops receiving hundreds of payments per second create single-row lock contention on `UPDATE wallets`. Split high-volume merchant wallets into *N* virtual sub-wallets (e.g., 32 buckets), distribute incoming credits across buckets to eliminate lock contention, and sweep/aggregate into the merchant's master balance asynchronously.
- **CQRS (Separate Write Path from History Reads)**: Keep the primary transactional DB dedicated to balance checks and ledger writes. Stream `transactions` and `ledger_entries` via CDC (Debezium + Kafka) to dedicated read replicas so history queries and analytics never compete with peak payment throughput.
- **Async Side Effects & Backpressure**: Isolate the synchronous payment path from bank webhooks, SMS/push notifications, and receipt generation via Kafka consumers; enforce per-user/IP rate limits and strict timeouts at the API gateway so traffic spikes or slow bank APIs degrade gracefully.
- **Integer Paise + Continuous Reconciliation**: Store all balances strictly as integer paise with DB-level `CHECK (balance_paise >= 0)`, treat `ledger_entries` as strictly append-only, and run automated hourly/end-of-day reconciliation comparing `SUM(wallet balances)` against `bank inflows - outflows` and per-wallet `SUM(credits - debits)`.

*(Also available standalone in [DESIGN.md](./DESIGN.md).)*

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
