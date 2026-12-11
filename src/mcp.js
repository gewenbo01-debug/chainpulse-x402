/**
 * Streamable HTTP MCP Server (JSON-RPC 2.0) exposing free discovery + x402 paid intelligence tools.
 */

import { auditWallet, decodeCalldata, getBaseFeeOracle, getGasOracle, scanContract } from "./intel.js";
import { verifyUsdcReceipt } from "./receipt.js";
import { buildPaymentRequiredBody, extractPaymentHeader, verifyAndSettleX402 } from "./x402.js";

export const MCP_TOOLS = [
  {
    name: "evm_gas_oracle",
    description:
      "FREE. Real-time multi-chain EVM gas oracle across Ethereum, Base, Arbitrum, Polygon, and Optimism with block numbers and transfer/swap fee estimates.",
    annotations: {
      title: "Multi-Chain EVM Gas Oracle",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "decode_calldata",
    description:
      "FREE. Decode EVM transaction calldata (4-byte selector, signature, ABI words) and flag security risks such as unlimited ERC20 approvals, setApprovalForAll, proxy upgrades, or ownership transfers.",
    annotations: {
      title: "Decode EVM Calldata & Flag Risks",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: false,
    },
    inputSchema: {
      type: "object",
      properties: {
        data: {
          type: "string",
          description: "0x-prefixed hex calldata string",
        },
      },
      required: ["data"],
      additionalProperties: false,
    },
  },
  {
    name: "audit_evm_wallet",
    description:
      "PAID ($0.01 USDC on Base via x402). Multi-chain EVM wallet & account-type audit (Ethereum, Base, Arbitrum, Polygon, Optimism): native + USDC/USDT/WETH balances, nonces, EOA vs Smart Contract vs EIP-7702 delegation, and SHA-256 audit_receipt.",
    annotations: {
      title: "Audit Multi-Chain EVM Wallet",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    inputSchema: {
      type: "object",
      properties: {
        address: {
          type: "string",
          description: "0x-prefixed 40-hex EVM address",
        },
      },
      required: ["address"],
      additionalProperties: false,
    },
  },
  {
    name: "scan_evm_contract",
    description:
      "PAID ($0.02 USDC on Base via x402). Deep smart contract security & proxy inspection: bytecode size/hash, SELFDESTRUCT/DELEGATECALL/CREATE2 opcode scan, EIP-1967 proxy implementation/admin/beacon slots, ERC-20 metadata, Sourcify verification status, and SHA-256 audit_receipt.",
    annotations: {
      title: "Scan EVM Contract Security",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    inputSchema: {
      type: "object",
      properties: {
        address: {
          type: "string",
          description: "0x-prefixed contract address",
        },
        chain: {
          type: "string",
          enum: ["ethereum", "base", "arbitrum", "polygon", "optimism"],
          default: "base",
        },
      },
      required: ["address"],
      additionalProperties: false,
    },
  },
  {
    name: "base_l2_fee_market",
    description:
      "PAID ($0.005 USDC on Base via x402). Live Base Mainnet L2 fee market: next-block base fee, p25/p50/p90 priority tips, L1 data base fee, and estimated transfer/swap total ETH.",
    annotations: {
      title: "Base L2 Fee Market Oracle",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    inputSchema: {
      type: "object",
      properties: {},
      additionalProperties: false,
    },
  },
  {
    name: "verify_usdc_receipt",
    description:
      "PAID ($0.005 USDC on Base via x402). Verify an on-chain USDC/USDT transfer receipt across Base, Ethereum, Arbitrum, Polygon, or Optimism: checks tx success, ERC-20 Transfer logs, expected recipient/sender, min_usdc amount, block confirmations, and SHA-256 audit_receipt.",
    annotations: {
      title: "Verify USDC/USDT Transfer Receipt",
      readOnlyHint: true,
      destructiveHint: false,
      idempotentHint: true,
      openWorldHint: true,
    },
    inputSchema: {
      type: "object",
      properties: {
        tx: {
          type: "string",
          description: "0x-prefixed 64-hex EVM transaction hash",
        },
        chain: {
          type: "string",
          enum: ["base", "ethereum", "arbitrum", "polygon", "optimism"],
          default: "base",
        },
        token: {
          type: "string",
          enum: ["USDC", "USDT"],
          default: "USDC",
        },
        to: {
          type: "string",
          description: "Optional expected recipient 0x address",
        },
        from: {
          type: "string",
          description: "Optional expected sender 0x address",
        },
        min_usdc: {
          type: "string",
          description: "Optional minimum decimal token amount (e.g. '0.01')",
        },
        min_confirmations: {
          type: "integer",
          minimum: 0,
          default: 1,
        },
      },
      required: ["tx"],
      additionalProperties: false,
    },
  },
];

function okJsonRpc(id, result) {
  return { status: 200, body: { jsonrpc: "2.0", id: id ?? null, result } };
}

function errJsonRpc(id, code, message, data = undefined, httpStatus = 200) {
  return {
    status: httpStatus,
    body: {
      jsonrpc: "2.0",
      id: id ?? null,
      error: { code, message, ...(data !== undefined ? { data } : {}) },
    },
  };
}

export async function handleMcpRequest({ body, headers, baseUrl }) {
  if (!body || typeof body !== "object" || body.jsonrpc !== "2.0" || !body.method) {
    return errJsonRpc(body?.id, -32600, "Invalid JSON-RPC 2.0 Request", undefined, 400);
  }

  const { id, method, params } = body;

  if (method === "initialize") {
    return okJsonRpc(id, {
      protocolVersion: "2024-11-05",
      capabilities: { tools: { listChanged: false } },
      serverInfo: { name: "chainpulse-x402", version: "1.0.2" },
    });
  }

  if (method === "notifications/initialized" || method === "ping") {
    return okJsonRpc(id, {});
  }

  if (method === "tools/list") {
    return okJsonRpc(id, { tools: MCP_TOOLS });
  }

  if (method === "tools/call") {
    const toolName = params?.name;
    const args = params?.arguments || {};
    const meta = params?._meta || null;

    try {
      if (toolName === "evm_gas_oracle") {
        const data = await getGasOracle();
        return okJsonRpc(id, {
          content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
          structuredContent: data,
        });
      }

      if (toolName === "decode_calldata") {
        const data = await decodeCalldata(args.data);
        return okJsonRpc(id, {
          content: [{ type: "text", text: JSON.stringify(data, null, 2) }],
          structuredContent: data,
        });
      }

      const paidSpec =
        toolName === "audit_evm_wallet"
          ? {
              amountAtomic: "10000",
              resourceUrl: `${baseUrl}/api/wallet-audit`,
              description: "Multi-chain EVM wallet intelligence audit ($0.01 USDC)",
              run: () => auditWallet(args.address),
            }
          : toolName === "scan_evm_contract"
            ? {
                amountAtomic: "20000",
                resourceUrl: `${baseUrl}/api/contract-scan`,
                description: "Deep EVM smart contract & proxy security scan ($0.02 USDC)",
                run: () => scanContract(args.address, args.chain || "base"),
              }
            : toolName === "base_l2_fee_market"
              ? {
                  amountAtomic: "5000",
                  resourceUrl: `${baseUrl}/api/base-fee-oracle`,
                  description: "Base L2 fee market: next-block base fee, p25/p50/p90 tips & L1 data fee ($0.005 USDC)",
                  run: () => getBaseFeeOracle(),
                }
              : toolName === "verify_usdc_receipt"
                ? {
                    amountAtomic: "5000",
                    resourceUrl: `${baseUrl}/api/usdc-receipt`,
                    description: "Base & multi-chain USDC/USDT transfer receipt verifier & settlement proof ($0.005 USDC)",
                    run: () => verifyUsdcReceipt(args),
                  }
                : null;

      if (!paidSpec) {
        return errJsonRpc(id, -32601, `Unknown tool: ${toolName}`);
      }

      const paymentPayload = extractPaymentHeader(headers, meta);
      if (!paymentPayload) {
        const x402Body = buildPaymentRequiredBody(paidSpec);
        return errJsonRpc(id, 402, "Payment Required (x402 Base USDC)", x402Body, 402);
      }

      const settled = await verifyAndSettleX402({
        paymentPayload,
        amountAtomic: paidSpec.amountAtomic,
        resourceUrl: paidSpec.resourceUrl,
        description: paidSpec.description,
      });
      if (!settled.ok) {
        const x402Body = buildPaymentRequiredBody(paidSpec);
        return errJsonRpc(
          id,
          402,
          `Payment verification failed: ${settled.reason}`,
          { ...x402Body, verificationDetail: settled.detail || null },
          402
        );
      }

      const resultData = await paidSpec.run();
      return okJsonRpc(id, {
        content: [{ type: "text", text: JSON.stringify({ ...resultData, x402_settlement: settled.settlement }, null, 2) }],
        structuredContent: { ...resultData, x402_settlement: settled.settlement },
      });
    } catch (err) {
      return errJsonRpc(id, -32602, err.message);
    }
  }

  return errJsonRpc(id, -32601, `Method not found: ${method}`);
}
