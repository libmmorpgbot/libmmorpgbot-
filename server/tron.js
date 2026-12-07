'use strict';
// ── TRON (TRC-20 USDT) — только чтение ─────────────────────────────────────
// Входящие переводы USDT на адрес пополнения через TronGrid. Как и
// server/ton.js: у сервера нет ключа, он ничего не может отправить — только
// видит, что пришло. Правила те же:
//   * неудачный запрос ≠ «ничего нового» — fetchIncoming бросает, сканер
//     держит метку и пробует снова;
//   * только подтверждённые (only_confirmed) и только входящие (only_to);
//   * только контракт USDT — любой другой токен на тот же адрес не деньги;
//   * адрес проверяется до того, как попасть в путь URL.
const BASE = process.env.TRONGRID_BASE || 'https://api.trongrid.io';
const KEY = process.env.TRONGRID_API_KEY || '';
// USDT (Tether) в сети TRON. Подменить можно только явно — на тестовой сети.
const USDT_CONTRACT = process.env.USDT_TRC20_CONTRACT || 'TR7NHqjeKQxGTCi8q8ZY4pL8otSzgjLj6t';
const DECIMALS = 6;
const HTTP_TIMEOUT_MS = 15000;

// Base58, «T» и 34 символа — обычный адрес TRON.
const ADDR_RE = /^T[1-9A-HJ-NP-Za-km-z]{33}$/;
// Формат и контрольная сумма base58check (префикс 0x41): опечатка в одном
// символе адреса — деньги игроков уходят в никуда, поэтому сверяем всё.
const B58 = '123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz';
function validAddress(a) {
  if (typeof a !== 'string' || !ADDR_RE.test(a.trim())) return false;
  try {
    let n = 0n;
    for (const ch of a.trim()) n = n * 58n + BigInt(B58.indexOf(ch));
    let h = n.toString(16); if (h.length % 2) h = '0' + h;
    const b = Buffer.from(h, 'hex');
    if (b.length !== 25 || b[0] !== 0x41) return false;
    const crypto = require('crypto');
    const d = crypto.createHash('sha256').update(crypto.createHash('sha256').update(b.subarray(0, 21)).digest()).digest();
    return d.subarray(0, 4).equals(b.subarray(21));
  } catch { return false; }
}

// value — целое в минимальных единицах (6 знаков) строкой → десятичная строка
// без потерь через BigInt, никаких float.
function toAmount(value, decimals = DECIMALS) {
  let n;
  try { n = BigInt(String(value)); } catch { return null; }
  if (n <= 0n) return null;
  const d = 10n ** BigInt(decimals);
  return `${n / d}.${(n % d).toString().padStart(decimals, '0')}`;
}

// Одна запись TronGrid → перевод или null.
function parseTransfer(row, wallet) {
  if (!row || row.type !== 'Transfer') return null;
  const tok = row.token_info || {};
  if (tok.address !== USDT_CONTRACT) return null;
  if (String(row.to || '') !== wallet) return null;                // только входящие
  const dec = Number(tok.decimals);
  const amount = toAmount(row.value, Number.isInteger(dec) && dec >= 0 && dec <= 18 ? dec : DECIMALS);
  if (!amount || !row.transaction_id) return null;
  return {
    txId: String(row.transaction_id), amount,
    sender: row.from ? String(row.from) : null,
    ts: Number(row.block_timestamp || 0),
  };
}

async function _get(url) {
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), HTTP_TIMEOUT_MS);
  try {
    const res = await fetch(url, { headers: KEY ? { 'TRON-PRO-API-KEY': KEY } : {}, signal: ctl.signal });
    if (!res.ok) throw new Error(`TronGrid HTTP ${res.status}`);
    const j = await res.json();
    if (j && j.success === false) throw new Error('TronGrid: ' + (j.error || 'success=false'));
    return j;
  } finally { clearTimeout(timer); }
}

// Все подтверждённые входящие USDT на wallet с minTs (мс), по возрастанию.
async function fetchIncoming(wallet, minTs, { maxPages = 10 } = {}) {
  if (!validAddress(wallet)) throw new Error('tron: неверный адрес пополнения');
  const out = [];
  let fingerprint = null;
  for (let page = 0; page < maxPages; page++) {
    const q = new URLSearchParams({
      only_confirmed: 'true', only_to: 'true', limit: '200',
      contract_address: USDT_CONTRACT, order_by: 'block_timestamp,asc',
      min_timestamp: String(Math.max(0, Math.floor(minTs || 0))),
    });
    if (fingerprint) q.set('fingerprint', fingerprint);
    const j = await _get(`${BASE}/v1/accounts/${wallet}/transactions/trc20?${q}`);
    for (const row of (j.data || [])) { const t = parseTransfer(row, wallet); if (t) out.push(t); }
    fingerprint = j.meta && j.meta.fingerprint;
    if (!fingerprint || !(j.data || []).length) break;
  }
  return out;
}

function explorerLink(txId) { return txId ? `https://tronscan.org/#/transaction/${encodeURIComponent(txId)}` : null; }

module.exports = { validAddress, toAmount, parseTransfer, fetchIncoming, explorerLink, USDT_CONTRACT };
