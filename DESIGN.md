📐 Design Note: Scaling to 10M Users

Target: 10 million users and 2,000 payments/sec at peak, with exact balances and every rupee traceable. (Also available standalone in DESIGN.md.)

1. Sharded ACID database by wallet_id

Replace single-node SQLite with sharded PostgreSQL (Citus) or distributed SQL (CockroachDB), partitioned by hash(wallet_id). Intra-shard transfers run in one ACID transaction with SELECT ... FOR UPDATE taken in deterministic wallet_id order (no deadlocks). Cross-shard transfers use a Transactional Outbox plus an idempotent Saga (reserve/debit → credit → confirm) with automatic compensation on failure.

2. Two-layer idempotency (Redis + DB UNIQUE)

Cache in-flight and completed idempotency_key results in Redis (SET NX EX) at the API tier to absorb mobile retry storms in under 1 ms. A permanent UNIQUE (idempotency_key) constraint in SQL guarantees no payment executes twice, even after cache eviction.

3. Hot-merchant sub-wallet sharding

Popular shops receiving hundreds of payments per second cause row-lock contention on UPDATE wallets. Split them into N virtual sub-wallets (e.g. 32 buckets), spread incoming credits across buckets, and sweep into the master balance asynchronously.

4. CQRS: separate writes from history reads

Keep the primary DB dedicated to balance checks and ledger writes. Stream transactions and ledger_entries via CDC (Debezium + Kafka) to read replicas so history queries and analytics never compete with peak payment throughput.

5. Async side effects & backpressure

Move bank webhooks, SMS/push notifications and receipts to Kafka consumers. Enforce per-user/IP rate limits and strict timeouts at the API gateway so spikes and slow bank APIs degrade gracefully.

6. Integer paise + continuous reconciliation

Store balances as integer paise with CHECK (balance_paise >= 0), keep ledger_entries strictly append-only, and run hourly / end-of-day reconciliation comparing SUM(wallet balances) against bank inflows - outflows and per-wallet SUM(credits - debits).