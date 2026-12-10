/**
 * Core EVM intelligence functions:
 * - getGasOracle() [FREE]
 * - decodeCalldata(hexData) [FREE]
 * - auditWallet(address) [PAID $0.01 USDC]
 * - scanContract(address, chainKey) [PAID $0.02 USDC]
 */

import crypto from "node:crypto";
import { CHAINS, EIP1967_SLOTS, KNOWN_SELECTORS } from "./chains.js";
import {
  buildAuditReceipt,
  decodeAbiString,
  formatUnits,
  hexToBigInt,
  isValidAddress,
  normalizeAddress,
  padAddress32,
  rpcCall,
} from "./rpc.js";

const MAX_UINT256_HEX = "f".repeat(64);
const ZERO_SLOT = "0x" + "0".repeat(64);

/**
 * Safely scan EVM runtime bytecode opcodes while skipping PUSH1..PUSH32 immediate data.
 */
export function inspectBytecodeOpcodes(bytecodeHex) {
  const clean = (bytecodeHex || "").replace(/^0x/i, "").toLowerCase();
  if (!clean || clean.length % 2 !== 0) {
    return {
      byteSize: 0,
      codeSha256: null,
      isEip7702Delegation: false,
      delegatedTarget: null,
      hasDelegatecall: false,
      hasSelfdestruct: false,
      hasCreate2: false,
      hasCreate: false,
    };
  }

  // EIP-7702 delegation designator: 0xef0100 || 20-byte address (23 bytes)
  if (clean.startsWith("ef0100") && clean.length === 46) {
    return {
      byteSize: 23,
      codeSha256: "sha256:" + crypto.createHash("sha256").update(Buffer.from(clean, "hex")).digest("hex"),
      isEip7702Delegation: true,
      delegatedTarget: "0x" + clean.slice(6),
      hasDelegatecall: false,
      hasSelfdestruct: false,
      hasCreate2: false,
      hasCreate: false,
    };
  }

  const bytes = Buffer.from(clean, "hex");
  let hasDelegatecall = false;
  let hasSelfdestruct = false;
  let hasCreate2 = false;
  let hasCreate = false;

  for (let i = 0; i < bytes.length; i++) {
    const op = bytes[i];
    if (op >= 0x60 && op <= 0x7f) {
      i += op - 0x5f; // Skip PUSH1 (1 byte) .. PUSH32 (32 bytes) immediate data
      continue;
    }
    if (op === 0xf4) hasDelegatecall = true;
    else if (op === 0xff) hasSelfdestruct = true;
    else if (op === 0xf5) hasCreate2 = true;
    else if (op === 0xf0) hasCreate = true;
  }

  return {
    byteSize: bytes.length,
    codeSha256: "sha256:" + crypto.createHash("sha256").update(bytes).digest("hex"),
    isEip7702Delegation: false,
    delegatedTarget: null,
    hasDelegatecall,
    hasSelfdestruct,
    hasCreate2,
    hasCreate,
  };
}

export async function getGasOracle() {
  const entries = await Promise.all(
    Object.entries(CHAINS).map(async ([key, cfg]) => {
      try {
        const [gasPriceHex, blockHex, priorityHex] = await Promise.all([
          rpcCall(key, "eth_gasPrice", []),
          rpcCall(key, "eth_blockNumber", []),
          rpcCall(key, "eth_maxPriorityFeePerGas", []).catch(() => null),
        ]);
        const gasPriceWei = hexToBigInt(gasPriceHex);
        const priorityWei = priorityHex ? hexToBigInt(priorityHex) : null;
        return [
          key,
          {
            chainId: cfg.chainId,
            name: cfg.name,
            nativeSymbol: cfg.symbol,
            blockNumber: Number(hexToBigInt(blockHex)),
            gasPriceGwei: Number(formatUnits(gasPriceWei, 9, 4)),
            priorityFeeGwei: priorityWei !== null ? Number(formatUnits(priorityWei, 9, 4)) : null,
            estTransferFeeNative: formatUnits(gasPriceWei * 21000n, 18, 8),
            estSwapFeeNative: formatUnits(gasPriceWei * 150000n, 18, 8),
            status: "ok",
          },
        ];
      } catch (err) {
        return [key, { chainId: cfg.chainId, name: cfg.name, status: "error", error: err.message }];
      }
    })
  );

  const chains = Object.fromEntries(entries);
  return {
    chains,
    audit_receipt: buildAuditReceipt(chains, Object.values(CHAINS).map((c) => c.rpcs[0])),
  };
}

function medianBigInt(list) {
  if (!list.length) return 0n;
  const sorted = [...list].sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
  return sorted[Math.floor(sorted.length / 2)];
}

/**
 * Live Base L2 Fee Market Oracle: next-block base fee, p25/p50/p90 priority tips, and L1 data fee.
 */
export async function getBaseFeeOracle() {
  const cfg = CHAINS.base;
  const GAS_PRICE_ORACLE = "0x420000000000000000000000000000000000000F";
  const [feeHistory, gasPriceHex, blockHex, l1BaseFeeHex] = await Promise.all([
    rpcCall("base", "eth_feeHistory", ["0xa", "latest", [25, 50, 90]]).catch(() => null),
    rpcCall("base", "eth_gasPrice", []),
    rpcCall("base", "eth_blockNumber", []),
    rpcCall("base", "eth_call", [{ to: GAS_PRICE_ORACLE, data: "0x519b4bd3" }, "latest"]).catch(() => null),
  ]);

  const gasPriceWei = hexToBigInt(gasPriceHex);
  const blockNumber = Number(hexToBigInt(blockHex));
  const baseFees = Array.isArray(feeHistory?.baseFeePerGas) ? feeHistory.baseFeePerGas : [];
  const currentBaseWei = baseFees.length >= 2 ? hexToBigInt(baseFees[baseFees.length - 2]) : gasPriceWei;
  const nextBaseWei = baseFees.length >= 1 ? hexToBigInt(baseFees[baseFees.length - 1]) : gasPriceWei;

  const rewards = Array.isArray(feeHistory?.reward) ? feeHistory.reward : [];
  const p25 = medianBigInt(rewards.map((r) => hexToBigInt(r?.[0] || "0x0")));
  const p50 = medianBigInt(rewards.map((r) => hexToBigInt(r?.[1] || "0x0")));
  const p90 = medianBigInt(rewards.map((r) => hexToBigInt(r?.[2] || "0x0")));

  const l1BaseFeeWei = l1BaseFeeHex && l1BaseFeeHex !== "0x" ? hexToBigInt(l1BaseFeeHex) : 0n;
  const estTransferL1Wei = l1BaseFeeWei * 1600n;
  const estSwapL1Wei = l1BaseFeeWei * 3600n;
  const recMaxFeeWei = nextBaseWei * 2n + p50;

  const facts = {
    chain: "base",
    chainId: cfg.chainId,
    blockNumber,
    gasPriceGwei: Number(formatUnits(gasPriceWei, 9, 6)),
    currentBaseFeeGwei: Number(formatUnits(currentBaseWei, 9, 6)),
    nextBlockBaseFeeGwei: Number(formatUnits(nextBaseWei, 9, 6)),
    priorityFeePercentilesGwei: {
      p25: Number(formatUnits(p25, 9, 6)),
      p50: Number(formatUnits(p50, 9, 6)),
      p90: Number(formatUnits(p90, 9, 6)),
    },
    recommendedMaxFeeGwei: Number(formatUnits(recMaxFeeWei, 9, 6)),
    l1BaseFeeGwei: Number(formatUnits(l1BaseFeeWei, 9, 6)),
    estTransferL1FeeEth: formatUnits(estTransferL1Wei, 18, 9),
    estTransferTotalEth: formatUnits((nextBaseWei + p50) * 21000n + estTransferL1Wei, 18, 9),
    estSwapTotalEth: formatUnits((nextBaseWei + p50) * 150000n + estSwapL1Wei, 18, 9),
  };

  return {
    ...facts,
    audit_receipt: buildAuditReceipt(facts, [cfg.rpcs[0]]),
  };
}

async function lookup4ByteSignature(selector) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch(
      `https://www.4byte.directory/api/v1/signatures/?hex_signature=${encodeURIComponent(selector)}`,
      { headers: { "User-Agent": "ChainPulse-x402/1.0" }, signal: controller.signal }
    );
    if (!res.ok) return [];
    const data = await res.json();
    return (data.results || []).slice(0, 3).map((r) => r.text_signature);
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
  }
}

export async function decodeCalldata(rawHex) {
  if (typeof rawHex !== "string" || !/^0x[0-9a-fA-F]*$/.test(rawHex.trim())) {
    throw new Error("Invalid hex calldata: expected 0x-prefixed hex string.");
  }
  const clean = rawHex.trim().toLowerCase();
  if (clean.length < 10) {
    return {
      selector: null,
      byteLength: (clean.length - 2) / 2,
      signature: clean === "0x" ? "NATIVE_TRANSFER" : "RAW_BYTES",
      category: clean === "0x" ? "NATIVE_TRANSFER" : "RAW_DATA",
      riskLevel: "LOW",
      riskFlags: [],
      words: [],
    };
  }

  const selector = clean.slice(0, 10);
  const body = clean.slice(10);
  const words = [];
  for (let i = 0; i < body.length; i += 64) {
    words.push(body.slice(i, i + 64));
  }

  const known = KNOWN_SELECTORS[selector] || null;
  const remoteCandidates = known ? [known.sig] : await lookup4ByteSignature(selector);
  const signature = known?.sig || remoteCandidates[0] || "UNKNOWN_SELECTOR";
  const riskFlags = [];
  let riskLevel = known?.risk || "UNKNOWN";

  // Inspect common dangerous patterns in ABI words
  if ((selector === "0x095ea7b3" || selector === "0x39509351") && words.length >= 2) {
    const spender = "0x" + words[0].slice(24);
    const amountHex = words[1];
    if (amountHex === MAX_UINT256_HEX) {
      riskFlags.push(`UNLIMITED_APPROVAL to spender ${spender} (uint256.max)`);
      riskLevel = "HIGH";
    } else if (BigInt("0x" + amountHex) === 0n) {
      riskFlags.push(`REVOKE_APPROVAL for spender ${spender}`);
      riskLevel = "LOW";
    }
  }
  if (selector === "0xa22cb465" && words.length >= 2) {
    const operator = "0x" + words[0].slice(24);
    const approved = BigInt("0x" + words[1]) !== 0n;
    if (approved) {
      riskFlags.push(`FULL_COLLECTION_APPROVAL (setApprovalForAll=true) granted to ${operator}`);
      riskLevel = "CRITICAL";
    }
  }
  if (selector === "0xf2fde38b" && words.length >= 1) {
    riskFlags.push(`OWNERSHIP_TRANSFER to ${"0x" + words[0].slice(24)}`);
    riskLevel = "CRITICAL";
  }
  if (selector === "0x3659cfe6" || selector === "0x4f1ef286") {
    riskFlags.push("PROXY_IMPLEMENTATION_UPGRADE detected");
    riskLevel = "CRITICAL";
  }
  if (selector === "0xd505accf" || selector === "0x30f28b7a") {
    riskFlags.push("OFFCHAIN_PERMIT_SIGNATURE spending authorization");
    riskLevel = "HIGH";
  }

  const decodedWords = words.slice(0, 12).map((w, idx) => ({
    index: idx,
    raw: "0x" + w,
    asAddress: w.startsWith("000000000000000000000000") ? "0x" + w.slice(24) : null,
    asUint256: w.length === 64 ? BigInt("0x" + w).toString() : null,
  }));

  const result = {
    selector,
    byteLength: (clean.length - 2) / 2,
    signature,
    candidateSignatures: remoteCandidates,
    category: known?.category || "CUSTOM_OR_UNVERIFIED",
    riskLevel,
    riskFlags,
    wordsCount: words.length,
    words: decodedWords,
  };

  return {
    ...result,
    audit_receipt: buildAuditReceipt(result, known ? ["local-abi-registry"] : ["https://www.4byte.directory"]),
  };
}

export async function auditWallet(address) {
  if (!isValidAddress(address)) {
    throw new Error("Invalid EVM address: expected 0x + 40 hex chars.");
  }
  const normalized = normalizeAddress(address);
  const padded = padAddress32(normalized);
  const callData = "0x70a08231" + padded; // balanceOf(address)

  const chainEntries = await Promise.all(
    Object.entries(CHAINS).map(async ([key, cfg]) => {
      try {
        const [nativeHex, nonceHex, codeHex, blockHex] = await Promise.all([
          rpcCall(key, "eth_getBalance", [normalized, "latest"]),
          rpcCall(key, "eth_getTransactionCount", [normalized, "latest"]),
          rpcCall(key, "eth_getCode", [normalized, "latest"]),
          rpcCall(key, "eth_blockNumber", []),
        ]);

        const tokenEntries = await Promise.all(
          Object.entries(cfg.tokens).map(async ([sym, tCfg]) => {
            try {
              const res = await rpcCall(key, "eth_call", [{ to: tCfg.address, data: callData }, "latest"]);
              return [sym, formatUnits(hexToBigInt(res), tCfg.decimals, 6)];
            } catch {
              return [sym, null];
            }
          })
        );

        const codeInfo = inspectBytecodeOpcodes(codeHex);
        const accountType = codeInfo.isEip7702Delegation
          ? "EIP7702_DELEGATED_EOA"
          : codeInfo.byteSize > 0
            ? "SMART_CONTRACT"
            : "EOA";

        return [
          key,
          {
            chainId: cfg.chainId,
            blockNumber: Number(hexToBigInt(blockHex)),
            accountType,
            delegatedTarget: codeInfo.delegatedTarget,
            bytecodeBytes: codeInfo.byteSize,
            nonce: Number(hexToBigInt(nonceHex)),
            nativeSymbol: cfg.symbol,
            nativeBalance: formatUnits(hexToBigInt(nativeHex), 18, 6),
            tokens: Object.fromEntries(tokenEntries),
            status: "ok",
          },
        ];
      } catch (err) {
        return [key, { chainId: cfg.chainId, status: "error", error: err.message }];
      }
    })
  );

  const chains = Object.fromEntries(chainEntries);
  const activeChains = Object.entries(chains)
    .filter(([, v]) => {
      if (v.status !== "ok") return false;
      const hasToken = Object.values(v.tokens || {}).some((bal) => Number(bal || 0) > 0);
      return v.nonce > 0 || Number(v.nativeBalance) > 0 || v.bytecodeBytes > 0 || hasToken;
    })
    .map(([k]) => k);

  const facts = {
    address: normalized,
    activeChains,
    chains,
  };

  return {
    ...facts,
    audit_receipt: buildAuditReceipt(facts, Object.values(CHAINS).map((c) => c.rpcs[0])),
  };
}

async function fetchSourcifyStatus(chainId, address) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const res = await fetch(
      `https://sourcify.dev/server/v2/contract/${chainId}/${address}`,
      { headers: { "User-Agent": "ChainPulse-x402/1.0" }, signal: controller.signal }
    );
    if (res.status === 404) return { verified: false, matchType: "unverified" };
    if (!res.ok) return { verified: false, matchType: `http_${res.status}` };
    const data = await res.json();
    const match = data?.match || data?.runtimeMatch || "unknown";
    return {
      verified: match === "exact_match" || match === "match",
      matchType: match,
      verifiedAt: data?.verifiedAt || null,
    };
  } catch {
    return { verified: false, matchType: "unreachable" };
  } finally {
    clearTimeout(timer);
  }
}

export async function scanContract(address, chainKey = "base") {
  if (!isValidAddress(address)) {
    throw new Error("Invalid contract address: expected 0x + 40 hex chars.");
  }
  const key = String(chainKey || "base").toLowerCase();
  const cfg = CHAINS[key];
  if (!cfg) {
    throw new Error(`Unsupported chain "${chainKey}". Supported: ${Object.keys(CHAINS).join(", ")}`);
  }

  const normalized = normalizeAddress(address);
  const [codeHex, implSlot, beaconSlot, adminSlot, zeppelinSlot, blockHex, sourcify] = await Promise.all([
    rpcCall(key, "eth_getCode", [normalized, "latest"]),
    rpcCall(key, "eth_getStorageAt", [normalized, EIP1967_SLOTS.implementation, "latest"]).catch(() => ZERO_SLOT),
    rpcCall(key, "eth_getStorageAt", [normalized, EIP1967_SLOTS.beacon, "latest"]).catch(() => ZERO_SLOT),
    rpcCall(key, "eth_getStorageAt", [normalized, EIP1967_SLOTS.admin, "latest"]).catch(() => ZERO_SLOT),
    rpcCall(key, "eth_getStorageAt", [normalized, EIP1967_SLOTS.zeppelinImplementation, "latest"]).catch(() => ZERO_SLOT),
    rpcCall(key, "eth_blockNumber", []),
    fetchSourcifyStatus(cfg.chainId, normalized),
  ]);

  const opcodes = inspectBytecodeOpcodes(codeHex);
  const slotToAddr = (slotHex) => {
    if (!slotHex || slotHex === ZERO_SLOT || /^0x0+$/.test(slotHex)) return null;
    const clean = slotHex.replace(/^0x/, "").padStart(64, "0");
    const addr = "0x" + clean.slice(24);
    return /^0x0{40}$/.test(addr) ? null : addr;
  };

  const eip1967 = {
    implementation: slotToAddr(implSlot) || slotToAddr(zeppelinSlot),
    beacon: slotToAddr(beaconSlot),
    admin: slotToAddr(adminSlot),
  };
  const isProxy = Boolean(eip1967.implementation || eip1967.beacon || opcodes.hasDelegatecall);

  // Probe optional ERC-20 metadata
  let erc20 = null;
  if (opcodes.byteSize > 0 && !opcodes.isEip7702Delegation) {
    const [nameHex, symbolHex, decimalsHex, supplyHex] = await Promise.all([
      rpcCall(key, "eth_call", [{ to: normalized, data: "0x06fdde03" }, "latest"]).catch(() => null),
      rpcCall(key, "eth_call", [{ to: normalized, data: "0x95d89b41" }, "latest"]).catch(() => null),
      rpcCall(key, "eth_call", [{ to: normalized, data: "0x313ce567" }, "latest"]).catch(() => null),
      rpcCall(key, "eth_call", [{ to: normalized, data: "0x18160ddd" }, "latest"]).catch(() => null),
    ]);
    const name = decodeAbiString(nameHex);
    const symbol = decodeAbiString(symbolHex);
    const decimals = decimalsHex && decimalsHex !== "0x" ? Number(hexToBigInt(decimalsHex)) : null;
    if (symbol || (decimals !== null && decimals <= 36)) {
      erc20 = {
        name,
        symbol,
        decimals,
        totalSupplyFormatted:
          supplyHex && decimals !== null && decimals <= 36
            ? formatUnits(hexToBigInt(supplyHex), decimals, 4)
            : null,
      };
    }
  }

  const riskSignals = [];
  if (opcodes.byteSize === 0) riskSignals.push("NO_BYTECODE_EOA_OR_SELFDESTRUCTED");
  if (opcodes.hasSelfdestruct) riskSignals.push("CONTAINS_SELFDESTRUCT_OPCODE");
  if (isProxy) riskSignals.push("UPGRADEABLE_OR_DELEGATECALL_PROXY");
  if (opcodes.isEip7702Delegation) riskSignals.push("EIP7702_DELEGATED_ACCOUNT");
  if (!sourcify.verified && opcodes.byteSize > 0) riskSignals.push("UNVERIFIED_ON_SOURCIFY");

  const facts = {
    address: normalized,
    chain: key,
    chainId: cfg.chainId,
    blockNumber: Number(hexToBigInt(blockHex)),
    isContract: opcodes.byteSize > 0 && !opcodes.isEip7702Delegation,
    opcodes,
    eip1967Proxy: eip1967,
    isProxy,
    sourcify,
    erc20,
    riskSignals,
  };

  return {
    ...facts,
    audit_receipt: buildAuditReceipt(facts, [cfg.rpcs[0], "https://sourcify.dev"]),
  };
}
