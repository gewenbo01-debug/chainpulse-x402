/**
 * Shared HTTP router for both Vercel Serverless (api/index.js) and local Node server (server.js).
 */

import { ENS_NAME, PAY_TO_ADDRESS } from "./chains.js";
import { buildLlmsTxt, buildOpenApiSpec, buildX402Catalog } from "./discovery.js";
import { auditWallet, decodeCalldata, getBaseFeeOracle, getGasOracle, scanContract } from "./intel.js";
import { MCP_TOOLS, handleMcpRequest } from "./mcp.js";
import { getSampleUsdcReceipt, SAMPLE_USDC_TX, validateReceiptQuery, verifyUsdcReceipt } from "./receipt.js";
import {
  buildPaymentRequiredBody,
  encodeBase64Json,
  extractPaymentHeader,
  verifyAndSettleX402,
} from "./x402.js";

function corsHeaders(extra = {}) {
  return {
    "Access-Control-Allow-Origin": "*",
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type, PAYMENT-SIGNATURE, X-PAYMENT, Authorization",
    "Access-Control-Expose-Headers": "PAYMENT-REQUIRED, PAYMENT-RESPONSE, X-PAYMENT-RESPONSE",
    ...extra,
  };
}

function sendJson(res, statusCode, data, extraHeaders = {}) {
  const payload = JSON.stringify(data, null, 2);
  res.writeHead(statusCode, corsHeaders({ "Content-Type": "application/json; charset=utf-8", ...extraHeaders }));
  res.end(payload);
}

async function readJsonBody(req) {
  if (req.body && typeof req.body === "object") return req.body;
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  return JSON.parse(raw);
}

function getBaseUrl(req) {
  const proto = req.headers["x-forwarded-proto"] || "http";
  const host = req.headers["x-forwarded-host"] || req.headers.host || "localhost:3402";
  return `${proto}://${host}`;
}

async function handlePaidEndpoint({
  req,
  res,
  baseUrl,
  amountAtomic,
  description,
  bazaarMeta,
  validateInput,
  runner,
}) {
  const resourceUrl = `${baseUrl}${new URL(req.url, baseUrl).pathname}`;
  const paymentPayload = extractPaymentHeader(req.headers);

  if (!paymentPayload) {
    const body = buildPaymentRequiredBody({ amountAtomic, resourceUrl, description, bazaarMeta });
    const headerVal = encodeBase64Json(body);
    return sendJson(res, 402, body, { "PAYMENT-REQUIRED": headerVal });
  }

  const inputError = validateInput ? validateInput() : null;
  if (inputError) {
    return sendJson(res, 400, { error: inputError });
  }

  const settled = await verifyAndSettleX402({
    paymentPayload,
    amountAtomic,
    resourceUrl,
    description,
  });

  if (!settled.ok) {
    const body = {
      ...buildPaymentRequiredBody({ amountAtomic, resourceUrl, description, bazaarMeta }),
      verificationFailedReason: settled.reason,
      verificationDetail: settled.detail || null,
    };
    return sendJson(res, 402, body, { "PAYMENT-REQUIRED": encodeBase64Json(body) });
  }

  const result = await runner();
  const receiptHeader = encodeBase64Json({
    success: true,
    payer: settled.payer,
    settlement: settled.settlement,
  });
  return sendJson(
    res,
    200,
    { ...result, x402_settlement: settled.settlement },
    { "PAYMENT-RESPONSE": receiptHeader, "X-PAYMENT-RESPONSE": receiptHeader }
  );
}

export async function routeRequest(req, res) {
  if (req.method === "OPTIONS") {
    res.writeHead(204, corsHeaders());
    res.end();
    return;
  }

  const baseUrl = getBaseUrl(req);
  const parsedUrl = new URL(req.url, baseUrl);
  const path = parsedUrl.pathname;

  try {
    if (path === "/api/health") {
      return sendJson(res, 200, {
        status: "ok",
        service: "chainpulse-x402",
        version: "1.0.2",
        payTo: PAY_TO_ADDRESS,
        ens: ENS_NAME,
        network: "eip155:8453",
        timestamp: new Date().toISOString(),
      });
    }

    if (
      path === "/api/x402/catalog" ||
      path === "/.well-known/x402" ||
      path === "/.well-known/x402.json"
    ) {
      return sendJson(res, 200, buildX402Catalog(baseUrl));
    }

    if (path === "/openapi.json") {
      return sendJson(res, 200, buildOpenApiSpec(baseUrl));
    }

    if (path === "/.well-known/mcp.json") {
      return sendJson(res, 200, {
        $schema: "https://static.modelcontextprotocol.io/schemas/2025-12-11/server.schema.json",
        name: "io.github.gewenbo01-debug/chainpulse-x402",
        title: "ChainPulse x402",
        version: "1.0.2",
        description: "Multi-chain EVM wallet audit, smart contract scanner, Base L2 fee market, USDC/USDT receipt verifier & calldata decoder.",
        url: baseUrl,
        remotes: [{ type: "streamable-http", url: `${baseUrl}/mcp` }],
      });
    }

    if (path === "/robots.txt") {
      res.writeHead(200, corsHeaders({ "Content-Type": "text/plain; charset=utf-8" }));
      res.end(`User-agent: *\nAllow: /\nSitemap: ${baseUrl}/sitemap.xml\n`);
      return;
    }

    if (path === "/sitemap.xml") {
      res.writeHead(200, corsHeaders({ "Content-Type": "application/xml; charset=utf-8" }));
      res.end(`<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n  <url><loc>${baseUrl}/</loc></url>\n</urlset>\n`);
      return;
    }

    if (path === "/llms.txt") {
      res.writeHead(200, corsHeaders({ "Content-Type": "text/plain; charset=utf-8" }));
      res.end(buildLlmsTxt(baseUrl));
      return;
    }

    if (path === "/api/gas" && (req.method === "GET" || req.method === "HEAD")) {
      const data = await getGasOracle();
      return sendJson(res, 200, data);
    }

    if (path === "/api/sample/base-fee-oracle" && (req.method === "GET" || req.method === "HEAD")) {
      const data = await getBaseFeeOracle();
      return sendJson(res, 200, data);
    }

    if (path === "/api/base-fee-oracle") {
      return await handlePaidEndpoint({
        req,
        res,
        baseUrl,
        amountAtomic: "5000",
        description: "Base L2 fee market: next-block base fee, p25/p50/p90 priority tips & L1 data fee ($0.005 USDC)",
        bazaarMeta: {
          requireQueryParams: false,
          queryParams: {},
          querySchema: { type: "object", properties: {} },
          outputExample: {
            chain: "base",
            chainId: 8453,
            nextBlockBaseFeeGwei: 0.004,
            priorityFeePercentilesGwei: { p25: 0.0001, p50: 0.001, p90: 0.01 },
            l1BaseFeeGwei: 1.5,
            audit_receipt: { facts_hash: "sha256:..." },
          },
        },
        runner: () => getBaseFeeOracle(),
      });
    }

    if (path === "/api/decode") {
      let hexData = parsedUrl.searchParams.get("data");
      if (!hexData && req.method === "POST") {
        const body = await readJsonBody(req);
        hexData = body.data;
      }
      if (!hexData) {
        return sendJson(res, 400, { error: "Missing `data` parameter (0x-prefixed hex calldata)." });
      }
      const data = await decodeCalldata(hexData);
      return sendJson(res, 200, data);
    }

    if (path === "/api/wallet-audit") {
      let address = parsedUrl.searchParams.get("address");
      if (!address && req.method === "POST") {
        const body = await readJsonBody(req);
        address = body.address;
      }
      return await handlePaidEndpoint({
        req,
        res,
        baseUrl,
        amountAtomic: "10000",
        description: "Multi-chain EVM wallet intelligence audit ($0.01 USDC)",
        bazaarMeta: {
          queryParams: { address: PAY_TO_ADDRESS },
          querySchema: {
            type: "object",
            properties: {
              address: { type: "string", description: "0x-prefixed 40-hex EVM address" },
            },
            required: ["address"],
          },
          outputExample: {
            address: PAY_TO_ADDRESS,
            accountType: "EOA",
            chains: { base: { nativeBalance: "0.000000", usdc: "0.00" } },
            audit_receipt: { facts_hash: "sha256:..." },
          },
        },
        validateInput: () =>
          !address ? "Missing `address` parameter (0x-prefixed EVM address)." : null,
        runner: () => auditWallet(address),
      });
    }

    if (path === "/api/contract-scan") {
      let address = parsedUrl.searchParams.get("address");
      let chain = parsedUrl.searchParams.get("chain") || "base";
      if (req.method === "POST") {
        const body = await readJsonBody(req);
        address = address || body.address;
        chain = body.chain || chain;
      }
      return await handlePaidEndpoint({
        req,
        res,
        baseUrl,
        amountAtomic: "20000",
        description: "Deep EVM smart contract & proxy security scan ($0.02 USDC)",
        bazaarMeta: {
          queryParams: {
            address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
            chain: "base",
          },
          querySchema: {
            type: "object",
            properties: {
              address: { type: "string", description: "0x-prefixed smart contract address" },
              chain: {
                type: "string",
                enum: ["ethereum", "base", "arbitrum", "polygon", "optimism"],
                default: "base",
              },
            },
            required: ["address"],
          },
          outputExample: {
            address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913",
            chain: "base",
            isProxy: true,
            audit_receipt: { facts_hash: "sha256:..." },
          },
        },
        validateInput: () =>
          !address ? "Missing `address` parameter (0x-prefixed contract address)." : null,
        runner: () => scanContract(address, chain),
      });
    }

    if (path === "/api/sample/usdc-receipt" && (req.method === "GET" || req.method === "HEAD")) {
      const data = await getSampleUsdcReceipt();
      return sendJson(res, 200, data);
    }

    if (path === "/api/usdc-receipt") {
      let receiptParams = {
        tx: parsedUrl.searchParams.get("tx") || "",
        chain: parsedUrl.searchParams.get("chain") || "base",
        token: parsedUrl.searchParams.get("token") || "USDC",
        to: parsedUrl.searchParams.get("to") || "",
        from: parsedUrl.searchParams.get("from") || "",
        min_usdc: parsedUrl.searchParams.get("min_usdc") || parsedUrl.searchParams.get("min_amount") || "",
        min_confirmations: parsedUrl.searchParams.get("min_confirmations") || "",
      };
      if (req.method === "POST") {
        const body = await readJsonBody(req);
        receiptParams = {
          tx: receiptParams.tx || body.tx || "",
          chain: body.chain || receiptParams.chain,
          token: body.token || receiptParams.token,
          to: receiptParams.to || body.to || "",
          from: receiptParams.from || body.from || "",
          min_usdc: receiptParams.min_usdc || body.min_usdc || body.minUsdc || body.min_amount || "",
          min_confirmations:
            receiptParams.min_confirmations || body.min_confirmations || body.minConfirmations || "",
        };
      }
      return await handlePaidEndpoint({
        req,
        res,
        baseUrl,
        amountAtomic: "5000",
        description: "Base & multi-chain USDC/USDT transfer receipt verifier & settlement proof ($0.005 USDC)",
        bazaarMeta: {
          queryParams: {
            tx: SAMPLE_USDC_TX,
            chain: "base",
            token: "USDC",
            to: PAY_TO_ADDRESS,
            min_usdc: "0.01",
            min_confirmations: "1",
          },
          querySchema: {
            type: "object",
            properties: {
              tx: { type: "string", description: "0x-prefixed 64-hex EVM transaction hash" },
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
              to: { type: "string", description: "Optional expected recipient 0x address" },
              from: { type: "string", description: "Optional expected sender 0x address" },
              min_usdc: { type: "string", description: "Optional minimum decimal token amount" },
              min_confirmations: { type: "string", description: "Minimum block confirmations (default 1)" },
            },
            required: ["tx"],
          },
          outputExample: {
            verified: true,
            chain: "base",
            token: "USDC",
            totalAmount: "0.01",
            confirmations: 1200,
            audit_receipt: { facts_hash: "sha256:..." },
          },
        },
        validateInput: () => validateReceiptQuery(receiptParams),
        runner: () => verifyUsdcReceipt(receiptParams),
      });
    }

    if (path === "/mcp") {
      if (req.method === "GET") {
        return sendJson(res, 200, {
          name: "chainpulse-x402",
          transport: "streamable-http",
          protocolVersion: "2024-11-05",
          endpoint: `${baseUrl}/mcp`,
          tools: MCP_TOOLS,
        });
      }
      if (req.method === "POST") {
        const body = await readJsonBody(req);
        const result = await handleMcpRequest({ body, headers: req.headers, baseUrl });
        return sendJson(res, result.status, result.body);
      }
    }

    return sendJson(res, 404, { error: "Not Found", path });
  } catch (err) {
    return sendJson(res, 400, { error: err.message || "Bad Request" });
  }
}
