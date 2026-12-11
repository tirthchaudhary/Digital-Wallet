const API_BASE = '/api';

async function request(path, options = {}) {
  const res = await fetch(`${API_BASE}${path}`, {
    ...options,
    headers: {
      'Content-Type': 'application/json',
      ...(options.headers || {}),
    },
  });

  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    const message = data?.error?.message || `Request failed (${res.status})`;
    const err = new Error(message);
    err.code = data?.error?.code || 'REQUEST_ERROR';
    err.status = res.status;
    throw err;
  }

  return { status: res.status, data };
}

export function formatINR(paise) {
  const rupees = Number(paise || 0) / 100;
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    minimumFractionDigits: 2,
  }).format(rupees);
}

export function generateIdempotencyKey(prefix = 'req') {
  return `${prefix}-${crypto.randomUUID()}`;
}

export async function getAccounts() {
  const { data } = await request('/users');
  return data.accounts;
}

export async function createAccount({ name, email, accountType }) {
  const { data } = await request('/users', {
    method: 'POST',
    body: JSON.stringify({ name, email, accountType }),
  });
  return data.account;
}

export async function getWalletHistory(userId) {
  const { data } = await request(`/wallets/${userId}/history`);
  return data;
}

export async function topUpWallet({ userId, amount, note, idempotencyKey }) {
  return request('/wallets/topup', {
    method: 'POST',
    headers: { 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify({ userId, amount, note }),
  });
}

export async function transferFunds({
  fromUserId,
  toUserId,
  amount,
  note,
  idempotencyKey,
}) {
  return request('/wallets/transfer', {
    method: 'POST',
    headers: { 'Idempotency-Key': idempotencyKey },
    body: JSON.stringify({ fromUserId, toUserId, amount, note }),
  });
}

export async function getSystemAudit() {
  const { data } = await request('/audit');
  return data;
}
