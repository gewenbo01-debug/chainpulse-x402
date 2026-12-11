/**
 * Multi-chain USDC/USDT Transfer Receipt Evidence & Settlement Verifier.
 * Decodes ERC-20 Transfer logs directly from EVM JSON-RPC receipts and produces
 * deterministic SHA-256 settlement evidence without third-party indexer keys.
 */

import { CHAINS, PAY_TO_ADDRESS } from "./chains.js";
import {
  buildAuditReceipt,
  formatUnits,
  hexToBigInt,
  isValidAddress,
  normalizeAddress,
  rpcCall,
} from "./rpc.js";

export const ERC20_TRANSFER_TOPIC =
  "0xddf252ad1be2c89b69c2b068fc378daa952ba7f163c4a11628f55a4df523b3ef";

export const SAMPLE_USDC_TX =
  "0xc877da5dfa7e9bb94e685d535ca1f68627dc97e1f3b0de59b3367784f7fe896f";

export function isValidTxHash(tx) {
  return typeof tx === "string" && /^0x[0-9a-fA-F]{64}$/.test(tx.trim());
}

/**
 * Convert a non-negative decimal string or number into atomic BigInt units.
 */
export function parseDecimalToAtomic(amountInput, decimals = 6) {
  if (amountInput === undefined || amountInput === null || amountInput === "") {
    return 0n;
  }
  const str = String(amountInput).trim();
  if (!/^\d+(\.\d+)?$/.test(str)) {
    throw new Error(`Invalid numeric amount "${amountInput}".`);
  }
  const [whole, frac = ""] = str.split(".");
  if (frac.length > decimals) {
    throw new Error(`Amount "${amountInput}" exceeds ${decimals} token decimals.`);
  }
  const paddedFrac = frac.padEnd(decimals, "0");
  return BigInt(whole) * 10n ** BigInt(decimals) + BigInt(paddedFrac || "0");
}

function topicToAddress(topic) {
  if (typeof topic !== "string" || !/^0x[0-9a-fA-F]{64}$/.test(topic)) return null;
  return "0x" + topic.slice(26).toLowerCase();
}

/**
 * Decode matching ERC-20 Transfer(from, to, value) events from transaction logs.
 */
export function extractErc20Transfers(logs, tokenAddress, decimals = 6, filters = {}) {
  const targetToken = normalizeAddress(tokenAddress);
  const filterFrom = filters.from ? normalizeAddress(filters.from) : null;
  const filterTo = filters.to ? normalizeAddress(filters.to) : null;
  const transfers = [];

  for (const log of Array.isArray(logs) ? logs : []) {
    if (!log?.address || normalizeAddress(log.address) !== targetToken) continue;
    const topics = Array.isArray(log.topics) ? log.topics : [];
    if (topics.length < 3 || String(topics[0]).toLowerCase() !== ERC20_TRANSFER_TOPIC) continue;

    const from = topicToAddress(topics[1]);
    const to = topicToAddress(topics[2]);
    if (!from || !to) continue;
    if (filterFrom && from !== filterFrom) continue;
    if (filterTo && to !== filterTo) continue;

    const amountAtomic = hexToBigInt(log.data || "0x0");
    transfers.push({
      logIndex: log.logIndex ? Number(hexToBigInt(log.logIndex)) : transfers.length,
      from,
      to,
      amountAtomic: amountAtomic.toString(),
      amount: formatUnits(amountAtomic, decimals, decimals),
    });
  }
  return transfers;
}

/**
 * Validate receipt query parameters synchronously prior to x402 settlement.
 */
export function validateReceiptQuery(params = {}) {
  const tx = typeof params.tx === "string" ? params.tx.trim() : "";
  if (!tx) {
    return "Missing `tx` parameter (0x-prefixed 64-hex transaction hash).";
  }
  if (!isValidTxHash(tx)) {
    return "Invalid `tx` hash: expected 0x + 64 hex chars.";
  }

  const chainKey = String(params.chain || "base").toLowerCase();
  const cfg = CHAINS[chainKey];
  if (!cfg) {
    return `Unsupported chain "${chainKey}". Supported: ${Object.keys(CHAINS).join(", ")}.`;
  }

  const tokenSym = String(params.token || "USDC").toUpperCase();
  const tokenCfg = cfg.tokens?.[tokenSym];
  if (!tokenCfg || (tokenSym !== "USDC" && tokenSym !== "USDT")) {
    const supported = Object.keys(cfg.tokens || {}).filter((k) => k === "USDC" || k === "USDT");
    return `Token "${tokenSym}" not supported on ${chainKey}. Supported: ${supported.join(", ")}.`;
  }

  if (params.to && !isValidAddress(String(params.to).trim())) {
    return "Invalid `to` parameter: expected 0x + 40 hex EVM address.";
  }
  if (params.from && !isValidAddress(String(params.from).trim())) {
    return "Invalid `from` parameter: expected 0x + 40 hex EVM address.";
  }

  const rawMin = params.min_usdc ?? params.minUsdc ?? params.min_amount ?? params.minAmount;
  if (rawMin !== undefined && rawMin !== null && rawMin !== "") {
    try {
      parseDecimalToAtomic(rawMin, tokenCfg.decimals);
    } catch (err) {
      return err.message;
    }
  }

  const rawConf = params.min_confirmations ?? params.minConfirmations;
  if (rawConf !== undefined && rawConf !== null && rawConf !== "") {
    const n = Number(rawConf);
    if (!Number.isInteger(n) || n < 0 || n > 100000) {
      return "Invalid `min_confirmations`: expected non-negative integer <= 100000.";
    }
  }

  return null;
}

/**
 * Verify an EVM USDC/USDT transfer receipt on-chain and return cryptographic evidence.
 */
export async function verifyUsdcReceipt(params = {}) {
  const err = validateReceiptQuery(params);
  if (err) throw new Error(err);

  const txHash = params.tx.trim().toLowerCase();
  const chainKey = String(params.chain || "base").toLowerCase();
  const tokenSym = String(params.token || "USDC").toUpperCase();
  const cfg = CHAINS[chainKey];
  const tokenCfg = cfg.tokens[tokenSym];
  const filterTo = params.to ? normalizeAddress(String(params.to).trim()) : null;
  const filterFrom = params.from ? normalizeAddress(String(params.from).trim()) : null;
  const rawMin = params.min_usdc ?? params.minUsdc ?? params.min_amount ?? params.minAmount;
  const minRequiredAtomic = parseDecimalToAtomic(rawMin, tokenCfg.decimals);
  const minConfRaw = params.min_confirmations ?? params.minConfirmations;
  const minConfirmations =
    minConfRaw !== undefined && minConfRaw !== null && minConfRaw !== "" ? Number(minConfRaw) : 1;

  const [receipt, latestBlockHex] = await Promise.all([
    rpcCall(chainKey, "eth_getTransactionReceipt", [txHash]),
    rpcCall(chainKey, "eth_blockNumber", []),
  ]);

  const latestBlock = Number(hexToBigInt(latestBlockHex));
  const receiptFound = Boolean(receipt && receipt.blockNumber);
  const blockNumber = receiptFound ? Number(hexToBigInt(receipt.blockNumber)) : null;
  const confirmations = receiptFound ? Math.max(0, latestBlock - blockNumber + 1) : 0;
  const txSucceeded = receiptFound && receipt.status === "0x1";

  let blockTimestampUtc = null;
  if (receiptFound) {
    const block = await rpcCall(chainKey, "eth_getBlockByNumber", [receipt.blockNumber, false]).catch(
      () => null
    );
    if (block?.timestamp) {
      blockTimestampUtc = new Date(Number(hexToBigInt(block.timestamp)) * 1000).toISOString();
    }
  }

  const transfers = receiptFound
    ? extractErc20Transfers(receipt.logs, tokenCfg.address, tokenCfg.decimals, {
        from: filterFrom,
        to: filterTo,
      })
    : [];

  const totalAmountAtomic = transfers.reduce((acc, t) => acc + BigInt(t.amountAtomic), 0n);
  const totalAmount = formatUnits(totalAmountAtomic, tokenCfg.decimals, tokenCfg.decimals);
  const hasMatchingTransfer = transfers.length > 0;
  const meetsMinAmount = totalAmountAtomic >= minRequiredAtomic;
  const meetsMinConfirmations = confirmations >= minConfirmations;
  const verified =
    receiptFound && txSucceeded && hasMatchingTransfer && meetsMinAmount && meetsMinConfirmations;

  const facts = {
    verified,
    chain: chainKey,
    chainId: cfg.chainId,
    token: tokenSym,
    tokenContract: normalizeAddress(tokenCfg.address),
    txHash,
    txStatus: receiptFound ? (txSucceeded ? "success" : "reverted") : "not_found",
    blockNumber,
    latestBlock,
    blockTimestampUtc,
    confirmations,
    filters: {
      from: filterFrom,
      to: filterTo,
      minAmount: formatUnits(minRequiredAtomic, tokenCfg.decimals, tokenCfg.decimals),
      minConfirmations,
    },
    checks: {
      receiptFound,
      txSucceeded,
      hasMatchingTransfer,
      meetsMinAmount,
      meetsMinConfirmations,
    },
    totalAmount,
    totalAmountAtomic: totalAmountAtomic.toString(),
    transferCount: transfers.length,
    transfers,
    explorerUrl: `${cfg.explorer}/tx/${txHash}`,
  };

  return {
    ...facts,
    audit_receipt: buildAuditReceipt(facts, [cfg.rpcs[0]]),
  };
}

export async function getSampleUsdcReceipt() {
  return verifyUsdcReceipt({
    tx: SAMPLE_USDC_TX,
    chain: "base",
    token: "USDC",
    to: PAY_TO_ADDRESS,
    minUsdc: "0.01",
    minConfirmations: 1,
  });
}
