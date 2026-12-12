/**
 * Standards-compliant discovery documents: OpenAPI 3.1.0, /.well-known/x402(.json), and /llms.txt.
 */

import { ENS_NAME, PAYMENT_PORTAL, PAY_TO_ADDRESS } from "./chains.js";
import { MCP_TOOLS } from "./mcp.js";
import { buildPaymentRequirements } from "./x402.js";

export function buildX402Catalog(baseUrl) {
  return {
    version: "x402/2",
    x402Version: 2,
    service: "ChainPulse x402 — Multi-Chain EVM Security & Intelligence",
    provider: {
      name: "ChainPulse x402",
      description:
        "Multi-chain EVM wallet audit, smart contract & EIP-1967 proxy security scan, calldata risk decoder, and 5-chain live gas oracle. Pay per call via Base USDC (x402) or MCP.",
      ens: ENS_NAME,
      wallet: PAY_TO_ADDRESS,
      url: baseUrl,
      paymentPortal: PAYMENT_PORTAL,
    },
    mcp: {
      transport: "streamable-http",
      url: `${baseUrl}/mcp`,
      tools: MCP_TOOLS.map((t) => t.name),
    },
    resources: [
      {
        method: "GET",
        url: `${baseUrl}/api/gas`,
        pricing: "FREE",
        description: "Live 5-chain EVM gas oracle",
      },
      {
        method: "GET",
        url: `${baseUrl}/api/decode?data=0x...`,
        pricing: "FREE",
        description: "EVM calldata ABI selector & security risk decoder",
      },
      {
        method: "GET",
        url: `${baseUrl}/api/base-fee-oracle`,
        pricing: "$0.005 USDC (Base)",
        accepts: [
          buildPaymentRequirements({
            amountAtomic: "5000",
            resourceUrl: `${baseUrl}/api/base-fee-oracle`,
            description: "Base L2 fee market: next-block base fee, p25/p50/p90 priority tips & L1 data fee ($0.005 USDC)",
          }),
        ],
      },
      {
        method: "GET",
        url: `${baseUrl}/api/usdc-receipt`,
        pricing: "$0.005 USDC (Base)",
        accepts: [
          buildPaymentRequirements({
            amountAtomic: "5000",
            resourceUrl: `${baseUrl}/api/usdc-receipt`,
            description: "Base & multi-chain USDC/USDT transfer receipt verifier & settlement proof ($0.005 USDC)",
          }),
        ],
      },
      {
        method: "GET",
        url: `${baseUrl}/api/wallet-audit`,
        pricing: "$0.01 USDC (Base)",
        accepts: [
          buildPaymentRequirements({
            amountAtomic: "10000",
            resourceUrl: `${baseUrl}/api/wallet-audit`,
            description: "Multi-chain EVM wallet intelligence audit ($0.01 USDC)",
          }),
        ],
      },
      {
        method: "GET",
        url: `${baseUrl}/api/contract-scan`,
        pricing: "$0.02 USDC (Base)",
        accepts: [
          buildPaymentRequirements({
            amountAtomic: "20000",
            resourceUrl: `${baseUrl}/api/contract-scan`,
            description: "Deep EVM smart contract & proxy security scan ($0.02 USDC)",
          }),
        ],
      },
    ],
  };
}

export function buildOpenApiSpec(baseUrl) {
  return {
    openapi: "3.1.0",
    info: {
      title: "ChainPulse x402 API",
      version: "1.0.2",
      description:
        "Multi-chain EVM security & intelligence API + Streamable HTTP MCP server. Free gas oracle and calldata risk decoder; pay-per-call Base L2 fee market ($0.005 USDC), USDC/USDT receipt verifier ($0.005 USDC), wallet audits ($0.01 USDC) and deep smart contract/proxy security scans ($0.02 USDC) via Base USDC x402.",
      "x-guidance":
        "Use FREE GET /api/gas, /api/decode, or /api/sample/usdc-receipt first. Use PAID GET /api/base-fee-oracle ($0.005), /api/usdc-receipt ($0.005), /api/wallet-audit ($0.01), or /api/contract-scan ($0.02) via Base USDC x402.",
      contact: {
        name: "ChainPulse x402 (gewenbo.eth)",
        url: PAYMENT_PORTAL,
        email: "libertarianweb3@gmail.com",
      },
    },
    servers: [{ url: baseUrl, description: "Production server" }],
    paths: {
      "/api/health": {
        get: {
          tags: ["System"],
          summary: "Health check",
          operationId: "getHealth",
          security: [],
          responses: {
            200: {
              description: "Service health status",
              content: { "application/json": { schema: { type: "object" } } },
            },
          },
        },
      },
      "/api/gas": {
        get: {
          tags: ["Free Intelligence"],
          summary: "Live 5-chain EVM gas oracle",
          description:
            "Returns live block numbers, gas prices in Gwei, and estimated transfer/swap fees across Ethereum, Base, Arbitrum, Polygon, and Optimism.",
          operationId: "getGasOracle",
          security: [],
          responses: {
            200: {
              description: "Gas oracle snapshot",
              content: { "application/json": { schema: { type: "object" } } },
            },
          },
        },
      },
      "/api/decode": {
        get: {
          tags: ["Free Intelligence"],
          summary: "EVM calldata ABI selector & risk decoder",
          description:
            "Decodes 4-byte function selectors and ABI words, flagging unlimited approvals, setApprovalForAll, EIP-2612 permits, ownership transfers, and proxy upgrades.",
          operationId: "decodeCalldataGet",
          security: [],
          parameters: [
            {
              name: "data",
              in: "query",
              required: true,
              description: "0x-prefixed hex transaction calldata",
              schema: {
                type: "string",
                default:
                  "0x095ea7b30000000000000000000000001111111254fb6c44bac0bed2854e76f90643097dffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffffff",
              },
            },
          ],
          responses: {
            200: {
              description: "Decoded calldata and security flags",
              content: { "application/json": { schema: { type: "object" } } },
            },
          },
        },
      },
      "/api/base-fee-oracle": {
        get: {
          tags: ["Paid x402 Intelligence"],
          summary: "Base L2 fee market oracle ($0.005 USDC)",
          description:
            "Returns Base Mainnet next-block base fee, p25/p50/p90 priority fee percentiles, L1 data base fee, and estimated transfer/swap ETH totals.",
          operationId: "getBaseFeeOracleGet",
          "x-payment-info": {
            protocols: [{ x402: { network: "eip155:8453", asset: "USDC" } }],
            price: { mode: "fixed", amount: "0.005", currency: "USD" },
          },
          parameters: [
            {
              name: "blocks",
              in: "query",
              required: false,
              description: "Lookback block window for percentile estimation",
              schema: { type: "integer", default: 20 },
            },
          ],
          responses: {
            200: {
              description: "Base L2 fee market telemetry",
              content: { "application/json": { schema: { type: "object" } } },
            },
            402: {
              description: "x402 Payment Required ($0.005 USDC on Base)",
              content: { "application/json": { schema: { type: "object" } } },
            },
          },
        },
      },
      "/api/wallet-audit": {
        get: {
          tags: ["Paid x402 Intelligence"],
          summary: "Multi-chain EVM wallet intelligence audit ($0.01 USDC)",
          description:
            "Audits an EVM address across Ethereum, Base, Arbitrum, Polygon, and Optimism: native/USDC/USDT/WETH balances, nonces, EOA vs Smart Contract vs EIP-7702 delegation detection, and SHA-256 audit_receipt.",
          operationId: "auditWalletGet",
          "x-payment-info": {
            protocols: [{ x402: { network: "eip155:8453", asset: "USDC" } }],
            price: { mode: "fixed", amount: "0.01", currency: "USD" },
          },
          parameters: [
            {
              name: "address",
              in: "query",
              required: true,
              description: "0x-prefixed 40-hex EVM address",
              schema: {
                type: "string",
                default: PAY_TO_ADDRESS,
              },
            },
          ],
          responses: {
            200: {
              description: "Multi-chain wallet intelligence report",
              content: { "application/json": { schema: { type: "object" } } },
            },
            402: {
              description: "x402 Payment Required ($0.01 USDC on Base)",
              content: { "application/json": { schema: { type: "object" } } },
            },
          },
        },
      },
      "/api/contract-scan": {
        get: {
          tags: ["Paid x402 Intelligence"],
          summary: "Deep EVM smart contract & proxy security scan ($0.02 USDC)",
          description:
            "Inspects bytecode size/hash, PUSH-aware SELFDESTRUCT/DELEGATECALL/CREATE2 opcodes, EIP-1967 proxy slots, ERC-20 metadata, Sourcify verification status, and SHA-256 audit_receipt.",
          operationId: "scanContractGet",
          "x-payment-info": {
            protocols: [{ x402: { network: "eip155:8453", asset: "USDC" } }],
            price: { mode: "fixed", amount: "0.02", currency: "USD" },
          },
          parameters: [
            {
              name: "address",
              in: "query",
              required: true,
              description: "0x-prefixed smart contract address",
              schema: {
                type: "string",
                default: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
              },
            },
            {
              name: "chain",
              in: "query",
              required: false,
              description: "Target EVM chain",
              schema: {
                type: "string",
                enum: ["ethereum", "base", "arbitrum", "polygon", "optimism"],
                default: "base",
              },
            },
          ],
          responses: {
            200: {
              description: "Deep contract security scan report",
              content: { "application/json": { schema: { type: "object" } } },
            },
            402: {
              description: "x402 Payment Required ($0.02 USDC on Base)",
              content: { "application/json": { schema: { type: "object" } } },
            },
          },
        },
      },
      "/api/sample/usdc-receipt": {
        get: {
          tags: ["Free Intelligence"],
          summary: "Free sample Base USDC transfer receipt proof",
          description:
            "Returns a live verified Base Mainnet USDC transfer receipt using on-chain RPC logs and SHA-256 audit_receipt.",
          operationId: "getSampleUsdcReceipt",
          security: [],
          responses: {
            200: {
              description: "Sample verified Base USDC transfer receipt",
              content: { "application/json": { schema: { type: "object" } } },
            },
          },
        },
      },
      "/api/usdc-receipt": {
        get: {
          tags: ["Paid x402 Intelligence"],
          summary: "Base & multi-chain USDC/USDT transfer receipt verifier ($0.005 USDC)",
          description:
            "Verifies on-chain USDC/USDT ERC-20 Transfer logs, expected recipient/sender, minimum decimal amount, block confirmations, and emits a SHA-256 audit_receipt across Base, Ethereum, Arbitrum, Polygon, and Optimism.",
          operationId: "verifyUsdcReceiptGet",
          "x-payment-info": {
            protocols: [{ x402: { network: "eip155:8453", asset: "USDC" } }],
            price: { mode: "fixed", amount: "0.005", currency: "USD" },
          },
          parameters: [
            {
              name: "tx",
              in: "query",
              required: true,
              description: "0x-prefixed 64-hex EVM transaction hash",
              schema: {
                type: "string",
                default: "0xc877da5dfa7e9bb94e685d535ca1f68627dc97e1f3b0de59b3367784f7fe896f",
              },
            },
            {
              name: "chain",
              in: "query",
              required: false,
              schema: {
                type: "string",
                enum: ["base", "ethereum", "arbitrum", "polygon", "optimism"],
                default: "base",
              },
            },
            {
              name: "token",
              in: "query",
              required: false,
              schema: { type: "string", enum: ["USDC", "USDT"], default: "USDC" },
            },
            {
              name: "to",
              in: "query",
              required: false,
              schema: { type: "string", default: PAY_TO_ADDRESS },
            },
            {
              name: "min_usdc",
              in: "query",
              required: false,
              schema: { type: "string", default: "0.01" },
            },
            {
              name: "min_confirmations",
              in: "query",
              required: false,
              schema: { type: "integer", default: 1 },
            },
          ],
          responses: {
            200: {
              description: "Cryptographic USDC/USDT transfer receipt proof",
              content: { "application/json": { schema: { type: "object" } } },
            },
            402: {
              description: "x402 Payment Required ($0.005 USDC on Base)",
              content: { "application/json": { schema: { type: "object" } } },
            },
          },
        },
      },
      "/mcp": {
        post: {
          tags: ["MCP"],
          summary: "Streamable HTTP MCP server",
          security: [],
          responses: { 200: { description: "JSON-RPC 2.0 MCP response" } },
        },
      },
    },
  };
}

export function buildLlmsTxt(baseUrl) {
  return `# ChainPulse x402

> Multi-chain EVM wallet audit, smart contract & EIP-1967 proxy security scan, calldata decoder, and 5-chain gas oracle. Monetized per-call via HTTP 402 (x402 Base USDC) and Streamable HTTP MCP.

## Provider
- ENS: ${ENS_NAME}
- Wallet (Base USDC): ${PAY_TO_ADDRESS}
- Human / Batch Payment Portal: ${PAYMENT_PORTAL}
- OpenAPI: ${baseUrl}/openapi.json
- x402 Catalog: ${baseUrl}/.well-known/x402.json
- MCP Endpoint (Streamable HTTP): ${baseUrl}/mcp

## Free Endpoints
- GET ${baseUrl}/api/gas — Live 5-chain EVM gas oracle (Ethereum, Base, Arbitrum, Polygon, Optimism)
- GET ${baseUrl}/api/sample/base-fee-oracle — Free sample Base L2 fee market oracle
- GET ${baseUrl}/api/sample/usdc-receipt — Free sample Base USDC transfer receipt proof
- GET ${baseUrl}/api/decode?data=0x... — Calldata 4-byte selector & security risk decoder

## Paid Endpoints (x402 Base Mainnet USDC, eip155:8453)
- GET ${baseUrl}/api/base-fee-oracle — $0.005 USDC (5000 atomic). Base L2 next-block base fee, p25/p50/p90 priority tips, L1 data fee & SHA-256 receipt.
- GET ${baseUrl}/api/usdc-receipt?tx=0x...&chain=base&to=0x...&min_usdc=0.01 — $0.005 USDC (5000 atomic). On-chain USDC/USDT Transfer log verifier, confirmations check & SHA-256 receipt.
- GET ${baseUrl}/api/wallet-audit?address=0x... — $0.01 USDC (10000 atomic). Balances, nonces, EOA/Contract/EIP-7702 status, SHA-256 receipt.
- GET ${baseUrl}/api/contract-scan?address=0x...&chain=base — $0.02 USDC (20000 atomic). Bytecode opcode scan, EIP-1967 proxy slots, Sourcify status, SHA-256 receipt.
`;
}
