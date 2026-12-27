# ChainPulse x402 — Multi-Chain EVM Security & Intelligence API + Remote MCP Server
[![Indexed on TensorBlock MCP Index](https://mcp-index.tensorblock.co/v1/servers/github-gewenbo01-debug-chainpulse-x402-81af63b8/badge.svg)](https://www.tensorblock.co/mcp/servers/github-gewenbo01-debug-chainpulse-x402-81af63b8)


Keyless, pay-per-call EVM security intelligence for AI agents and Web3 builders.
Settled directly in **USDC on Base (`eip155:8453`)** via **x402 v2** (`PayAI` facilitator) to `0x240C74A953Fc04Fe8cD713c68b53e94d9b449F8C` (`gewenbo.eth`).

- **Live API & Landing**: https://chainpulse-x402.vercel.app
- **x402scan Listing**: https://www.x402scan.com/server/929df71c-3daf-4963-97f1-328f895717c4
- **OpenAPI 3.1**: https://chainpulse-x402.vercel.app/openapi.json
- **x402 Discovery Catalog**: https://chainpulse-x402.vercel.app/.well-known/x402.json
- **LLM Guide**: https://chainpulse-x402.vercel.app/llms.txt
- **Streamable HTTP MCP**: https://chainpulse-x402.vercel.app/mcp
- **Human / Batch Payment Portal**: https://psyverse.fun/payment

## Endpoints & MCP Tools

| Endpoint | MCP Tool | Pricing | Capability |
| :--- | :--- | :--- | :--- |
| `GET /api/gas` | `evm_gas_oracle` | **FREE** | Live 5-chain gas prices (ETH, Base, Arbitrum, Polygon, Optimism) + block numbers |
| `GET /api/decode?data=0x...` | `decode_calldata` | **FREE** | 4-byte selector + ABI word decoder + critical risk flags (`MAX_UINT256`, `setApprovalForAll`, proxy upgrades) |
| `GET /api/wallet-audit?address=0x...` | `audit_evm_wallet` | **$0.01 USDC** (Base) | 5-chain native + USDC/USDT/WETH balances, nonces, EOA vs Smart Contract vs EIP-7702 delegation + SHA-256 `audit_receipt` |
| `GET /api/contract-scan?address=0x...&chain=base` | `scan_evm_contract` | **$0.02 USDC** (Base) | PUSH-aware EVM opcode scan (`SELFDESTRUCT`/`DELEGATECALL`/`CREATE2`), EIP-1967 proxy slots, ERC-20 probe, Sourcify match |
| `POST /mcp` | Streamable HTTP MCP | Free discovery (`tools/list`) | JSON-RPC 2.0 MCP server for Claude, Cursor, CrewAI, and autonomous agents |

## Local Run & Verification

```bash
npm test
npm start
```
