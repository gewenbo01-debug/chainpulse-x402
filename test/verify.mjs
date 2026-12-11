import assert from "node:assert/strict";
import { createAppServer } from "../server.js";
import { inspectBytecodeOpcodes, decodeCalldata, getBaseFeeOracle } from "../src/intel.js";
import {
  ERC20_TRANSFER_TOPIC,
  SAMPLE_USDC_TX,
  extractErc20Transfers,
  parseDecimalToAtomic,
  validateReceiptQuery,
} from "../src/receipt.js";

async function runTests() {
  console.log("1) Unit test: PUSH-aware bytecode opcode scanner...");
  // 0x60ff = PUSH1 0xff (must NOT be flagged as SELFDESTRUCT), followed by 0x00 (STOP)
  const safePush = inspectBytecodeOpcodes("0x60ff00");
  assert.equal(safePush.hasSelfdestruct, false, "PUSH1 0xff immediate byte should not trigger SELFDESTRUCT");
  assert.equal(safePush.byteSize, 3);

  // Real SELFDESTRUCT (0xff) outside PUSH data
  const realSelfdestruct = inspectBytecodeOpcodes("0x6000ff");
  assert.equal(realSelfdestruct.hasSelfdestruct, true, "Unmasked 0xff should trigger SELFDESTRUCT");

  // EIP-7702 delegation designator
  const eip7702 = inspectBytecodeOpcodes("0xef01001111111111111111111111111111111111111111");
  assert.equal(eip7702.isEip7702Delegation, true);
  assert.equal(eip7702.delegatedTarget, "0x1111111111111111111111111111111111111111");

  console.log("2) Unit test: Calldata security risk decoder...");
  const maxApprove = await decodeCalldata(
    "0x095ea7b30000000000000000000000001111111254fb6c44bac0bed2854e76f90643097d" + "f".repeat(64)
  );
  assert.equal(maxApprove.selector, "0x095ea7b3");
  assert.equal(maxApprove.riskLevel, "HIGH");
  assert.ok(maxApprove.riskFlags.some((f) => f.includes("UNLIMITED_APPROVAL")));

  console.log("2b) Unit test: USDC receipt parser & query validator...");
  assert.equal(parseDecimalToAtomic("0.01", 6), 10000n);
  assert.equal(parseDecimalToAtomic("12.345678", 6), 12345678n);
  assert.throws(() => parseDecimalToAtomic("0.0000001", 6));
  const mockTransfers = extractErc20Transfers(
    [
      {
        address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
        topics: [
          ERC20_TRANSFER_TOPIC,
          "0x0000000000000000000000001111111111111111111111111111111111111111",
          "0x000000000000000000000000240c74a953fc04fe8cd713c68b53e94d9b449f8c",
        ],
        data: "0x0000000000000000000000000000000000000000000000000000000000002710",
        logIndex: "0x1",
      },
    ],
    "0x833589fcd6edb6e08f4c7c32d4f71b54bda02913",
    6,
    { to: "0x240C74A953Fc04Fe8cD713c68b53e94d9b449F8C" }
  );
  assert.equal(mockTransfers.length, 1);
  assert.equal(mockTransfers[0].amount, "0.01");
  assert.ok(validateReceiptQuery({ tx: "bad" }).includes("Invalid"));
  assert.ok(validateReceiptQuery({ tx: SAMPLE_USDC_TX, chain: "base", token: "USDT" }).includes("not supported"));
  assert.equal(validateReceiptQuery({ tx: SAMPLE_USDC_TX, chain: "base", token: "USDC", min_usdc: "0.01" }), null);

  console.log("3) Integration test: Boot local HTTP server...");
  const server = createAppServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const { port } = server.address();
  const baseUrl = `http://127.0.0.1:${port}`;

  try {
    // Health
    const healthRes = await fetch(`${baseUrl}/api/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.payTo, "0x240C74A953Fc04Fe8cD713c68b53e94d9b449F8C");

    // HTML landing page
    const homeRes = await fetch(`${baseUrl}/`);
    assert.equal(homeRes.status, 200);
    const html = await homeRes.text();
    assert.ok(html.includes("ChainPulse x402"));

    // x402 catalog + mcp.json + openapi.json + llms.txt
    const catRes = await fetch(`${baseUrl}/.well-known/x402.json`);
    assert.equal(catRes.status, 200);
    const cat = await catRes.json();
    assert.equal(cat.x402Version, 2);
    assert.equal(cat.resources.length, 6);

    const mcpJsonRes = await fetch(`${baseUrl}/.well-known/mcp.json`);
    assert.equal(mcpJsonRes.status, 200);
    const robotsRes = await fetch(`${baseUrl}/robots.txt`);
    assert.equal(robotsRes.status, 200);
    const sitemapRes = await fetch(`${baseUrl}/sitemap.xml`);
    assert.equal(sitemapRes.status, 200);

    const openApiRes = await fetch(`${baseUrl}/openapi.json`);
    assert.equal(openApiRes.status, 200);
    const openApi = await openApiRes.json();
    assert.equal(openApi.openapi, "3.1.0");
    assert.ok(openApi.info.contact.email);
    assert.ok(openApi.paths["/api/wallet-audit"]);
    assert.ok(openApi.paths["/api/usdc-receipt"]);

    const llmsRes = await fetch(`${baseUrl}/llms.txt`);
    assert.equal(llmsRes.status, 200);
    const llmsTxt = await llmsRes.text();
    assert.ok(llmsTxt.includes("/api/wallet-audit"));
    assert.ok(llmsTxt.includes("/api/usdc-receipt"));

    // Live 5-chain gas oracle
    const gasRes = await fetch(`${baseUrl}/api/gas`);
    assert.equal(gasRes.status, 200);
    const gas = await gasRes.json();
    assert.equal(gas.chains.base.status, "ok");
    assert.ok(gas.audit_receipt.facts_hash.startsWith("sha256:"));
    console.log(`   -> Live Base block: #${gas.chains.base.blockNumber}, gas: ${gas.chains.base.gasPriceGwei} Gwei`);

    // Live Base L2 fee market sample + paid 402 check
    const baseSampleRes = await fetch(`${baseUrl}/api/sample/base-fee-oracle`);
    assert.equal(baseSampleRes.status, 200);
    const baseSample = await baseSampleRes.json();
    assert.equal(baseSample.chainId, 8453);
    assert.ok("p50" in baseSample.priorityFeePercentilesGwei);

    const baseFee402 = await fetch(`${baseUrl}/api/base-fee-oracle`);
    assert.equal(baseFee402.status, 402);
    assert.ok(baseFee402.headers.get("payment-required"));

    // Live Base USDC transfer receipt sample + paid 402 check (GET & POST)
    const sampleReceiptRes = await fetch(`${baseUrl}/api/sample/usdc-receipt`);
    assert.equal(sampleReceiptRes.status, 200);
    const sampleReceipt = await sampleReceiptRes.json();
    assert.equal(sampleReceipt.verified, true);
    assert.equal(sampleReceipt.chainId, 8453);
    assert.equal(sampleReceipt.totalAmount, "0.01");
    assert.ok(sampleReceipt.audit_receipt.facts_hash.startsWith("sha256:"));
    console.log(`   -> Live Base USDC receipt verified: ${sampleReceipt.totalAmount} USDC (${sampleReceipt.confirmations} confs)`);

    const usdcReceipt402 = await fetch(`${baseUrl}/api/usdc-receipt`);
    assert.equal(usdcReceipt402.status, 402);
    const usdcHeader = usdcReceipt402.headers.get("payment-required");
    assert.ok(usdcHeader);
    const decodedUsdc402 = JSON.parse(Buffer.from(usdcHeader, "base64").toString("utf8"));
    assert.equal(decodedUsdc402.accepts[0].amount, "5000");
    assert.equal(decodedUsdc402.extensions?.bazaar?.discoverable, true);

    const usdcPost402 = await fetch(`${baseUrl}/api/usdc-receipt`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ tx: SAMPLE_USDC_TX, chain: "base" }),
    });
    assert.equal(usdcPost402.status, 402);

    // Bare paid endpoint probe (no query params, no payment) -> must return HTTP 402 with extensions.bazaar
    const bareUnpaidRes = await fetch(`${baseUrl}/api/wallet-audit`);
    assert.equal(bareUnpaidRes.status, 402);
    const bareHeader = bareUnpaidRes.headers.get("payment-required");
    assert.ok(bareHeader, "Missing PAYMENT-REQUIRED header on bare 402 probe");
    const decodedBare = JSON.parse(Buffer.from(bareHeader, "base64").toString("utf8"));
    assert.equal(decodedBare.extensions?.bazaar?.discoverable, true);

    // Paid endpoint without payment -> must return HTTP 402 with PAYMENT-REQUIRED header
    const unpaidRes = await fetch(`${baseUrl}/api/wallet-audit?address=0x240C74A953Fc04Fe8cD713c68b53e94d9b449F8C`);
    assert.equal(unpaidRes.status, 402);
    const payHeader = unpaidRes.headers.get("payment-required");
    assert.ok(payHeader, "Missing PAYMENT-REQUIRED header on 402 response");
    const decoded402 = JSON.parse(Buffer.from(payHeader, "base64").toString("utf8"));
    assert.equal(decoded402.accepts[0].network, "eip155:8453");
    assert.equal(decoded402.accepts[0].payTo, "0x240C74A953Fc04Fe8cD713c68b53e94d9b449F8C");
    assert.equal(decoded402.accepts[0].amount, "10000");

    // Paid endpoint with invalid x402 signature -> must verify via live PayAI facilitator and return 402
    const fakeSigPayload = {
      x402Version: 2,
      accepted: decoded402.accepts[0],
      payload: {
        signature: "0x" + "11".repeat(65),
        authorization: {
          from: "0x0000000000000000000000000000000000000001",
          to: "0x240C74A953Fc04Fe8cD713c68b53e94d9b449F8C",
          value: "10000",
          validAfter: "0",
          validBefore: "9999999999",
          nonce: "0x" + "11".repeat(32),
        },
      },
    };
    const fakeRes = await fetch(`${baseUrl}/api/wallet-audit?address=0x240C74A953Fc04Fe8cD713c68b53e94d9b449F8C`, {
      headers: { "PAYMENT-SIGNATURE": Buffer.from(JSON.stringify(fakeSigPayload)).toString("base64") },
    });
    assert.equal(fakeRes.status, 402);
    const fakeJson = await fakeRes.json();
    assert.equal(fakeJson.verificationFailedReason, "invalid_exact_evm_signature");
    console.log("   -> Live PayAI facilitator rejected invalid signature as expected:", fakeJson.verificationFailedReason);

    // MCP initialize + tools/list + free tools/call + paid 402 challenge
    const mcpInit = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize" }),
    });
    assert.equal(mcpInit.status, 200);
    const mcpList = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 2, method: "tools/list" }),
    });
    const listJson = await mcpList.json();
    assert.equal(listJson.result.tools.length, 6);

    const mcpDecode = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: { name: "decode_calldata", arguments: { data: "0xf2fde38b0000000000000000000000001111111111111111111111111111111111111111" } },
      }),
    });
    assert.equal(mcpDecode.status, 200);
    const decodeRpc = await mcpDecode.json();
    assert.equal(decodeRpc.result.structuredContent.riskLevel, "CRITICAL");

    const mcpPaid = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "scan_evm_contract", arguments: { address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", chain: "base" } },
      }),
    });
    assert.equal(mcpPaid.status, 402);

    const mcpReceiptPaid = await fetch(`${baseUrl}/mcp`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: { name: "verify_usdc_receipt", arguments: { tx: SAMPLE_USDC_TX, chain: "base" } },
      }),
    });
    assert.equal(mcpReceiptPaid.status, 402);

    console.log("ALL TESTS PASSED!");
  } finally {
    server.close();
  }
}

runTests().catch((err) => {
  console.error("TEST FAILED:", err);
  process.exit(1);
});
