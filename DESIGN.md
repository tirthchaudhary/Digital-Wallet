# Design Note: Scaling to 10M Users & 2,000 Payments/Sec

**Target:** Support **10 million users** and **2,000 payments/sec at peak** while guaranteeing exact balances, zero duplicate charges, and full end-of-day traceability for every rupee.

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
