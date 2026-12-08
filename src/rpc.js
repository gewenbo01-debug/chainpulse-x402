/**
 * Lightweight EVM JSON-RPC client with multi-endpoint fallback and deterministic receipt hashing.
 */

import crypto from "node:crypto";
import { CHAINS } from "./chains.js";

const DEFAULT_TIMEOUT_MS = 5000;

export function isValidAddress(addr) {
  return typeof addr === "string" && /^0x[0-9a-fA-F]{40}$/.test(addr);
}

export function normalizeAddress(addr) {
  return addr.toLowerCase();
}

export function padAddress32(addr) {
  return "000000000000000000000000" + addr.toLowerCase().replace(/^0x/, "");
}

export async function rpcCall(chainKey, method, params = []) {
  const chain = CHAINS[chainKey];
  if (!chain) throw new Error(`Unsupported chain: ${chainKey}`);

  let lastErr = null;
  for (const rpcUrl of chain.rpcs) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), DEFAULT_TIMEOUT_MS);
    try {
      const resp = await fetch(rpcUrl, {
        method: "POST",
        headers: { "Content-Type": "application/json", "User-Agent": "ChainPulse-x402/1.0" },
        body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
        signal: controller.signal,
      });
      if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
      const json = await resp.json();
      if (json.error) throw new Error(json.error.message || "RPC error");
      return json.result;
    } catch (err) {
      lastErr = err;
    } finally {
      clearTimeout(timer);
    }
  }
  throw new Error(`All RPCs failed for ${chainKey}: ${lastErr?.message || "unknown"}`);
}

export function hexToBigInt(hex) {
  if (!hex || hex === "0x") return 0n;
  return BigInt(hex);
}

export function formatUnits(valueBigInt, decimals, precision = 6) {
  const negative = valueBigInt < 0n;
  const v = negative ? -valueBigInt : valueBigInt;
  const base = 10n ** BigInt(decimals);
  const whole = v / base;
  const frac = v % base;
  if (precision === 0) return `${negative ? "-" : ""}${whole}`;
  const fracStr = frac.toString().padStart(decimals, "0").slice(0, precision).replace(/0+$/, "");
  return `${negative ? "-" : ""}${whole}${fracStr ? "." + fracStr : ""}`;
}

export function decodeAbiString(hex) {
  if (!hex || hex === "0x" || hex.length < 66) return null;
  const clean = hex.replace(/^0x/, "");
  try {
    // Dynamic string (offset + length + utf8 bytes)
    if (clean.length >= 128) {
      const offset = parseInt(clean.slice(0, 64), 16) * 2;
      if (offset + 64 <= clean.length) {
        const len = parseInt(clean.slice(offset, offset + 64), 16);
        if (len > 0 && len <= 128 && offset + 64 + len * 2 <= clean.length) {
          const strHex = clean.slice(offset + 64, offset + 64 + len * 2);
          return Buffer.from(strHex, "hex").toString("utf8").replace(/\0/g, "").trim();
        }
      }
    }
    // Fixed bytes32 fallback (e.g., MKR)
    if (clean.length === 64) {
      return Buffer.from(clean, "hex").toString("utf8").replace(/\0/g, "").trim() || null;
    }
  } catch {
    return null;
  }
  return null;
}

export function buildAuditReceipt(factsObj, sources) {
  const canonical = JSON.stringify(factsObj);
  const factsHash = "sha256:" + crypto.createHash("sha256").update(canonical).digest("hex");
  return {
    facts_hash: factsHash,
    timestamp_utc: new Date().toISOString(),
    sources,
    verifiable: true,
  };
}
