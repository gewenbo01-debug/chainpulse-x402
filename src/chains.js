/**
 * Multi-chain RPC registry, token contracts, and known security selectors.
 */

export const PAY_TO_ADDRESS = "0x240C74A953Fc04Fe8cD713c68b53e94d9b449F8C";
export const ENS_NAME = "gewenbo.eth";
export const PAYMENT_PORTAL = "https://psyverse.fun/payment";
export const BASE_USDC_ADDRESS = "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913";
export const FACILITATOR_URL = "https://facilitator.payai.network";

export const EIP1967_SLOTS = {
  implementation: "0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc",
  beacon: "0xa3f0ad74e5423aebfd80d3ef4346578335a9a72aeaee59ff6cb3582b35133d50",
  admin: "0xb53127684a568b3173ae13b9f8a6016e243e63b6e8ee1178d6a717850b5d6103",
  zeppelinImplementation: "0x7050c9e0f4ca769c69bd3a8ef740bc37934f8e2c036e5a723fd8ee048ed3f8c3",
};

export const CHAINS = {
  ethereum: {
    chainId: 1,
    name: "Ethereum",
    symbol: "ETH",
    explorer: "https://etherscan.io",
    rpcs: [
      "https://ethereum-rpc.publicnode.com",
      "https://eth.llamarpc.com",
    ],
    tokens: {
      USDC: { address: "0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48", decimals: 6 },
      USDT: { address: "0xdAC17F958D2ee523a2206206994597C13D831ec7", decimals: 6 },
      WETH: { address: "0xC02aaA39b223FE8D0A0e5C4F27eAD9083C756Cc2", decimals: 18 },
    },
  },
  base: {
    chainId: 8453,
    name: "Base",
    symbol: "ETH",
    explorer: "https://basescan.org",
    rpcs: [
      "https://mainnet.base.org",
      "https://base-rpc.publicnode.com",
    ],
    tokens: {
      USDC: { address: "0x833589fCD6eDb6E08f4c7C32D4f71b54bdA02913", decimals: 6 },
      WETH: { address: "0x4200000000000000000000000000000000000006", decimals: 18 },
    },
  },
  arbitrum: {
    chainId: 42161,
    name: "Arbitrum",
    symbol: "ETH",
    explorer: "https://arbiscan.io",
    rpcs: [
      "https://arb1.arbitrum.io/rpc",
      "https://arbitrum-one-rpc.publicnode.com",
    ],
    tokens: {
      USDC: { address: "0xaf88d065e77c8cC2239327C5EDb3A432268e5831", decimals: 6 },
      USDT: { address: "0xFd086bC7CD5C481DCC9C85ebE478A1C0b69FCbb9", decimals: 6 },
      WETH: { address: "0x82aF49447D8a07e3bd95BD0d56f35241523fBab1", decimals: 18 },
    },
  },
  polygon: {
    chainId: 137,
    name: "Polygon",
    symbol: "POL",
    explorer: "https://polygonscan.com",
    rpcs: [
      "https://polygon-bor-rpc.publicnode.com",
      "https://polygon-rpc.com",
    ],
    tokens: {
      USDC: { address: "0x3c499c542cEF5E3811e1192ce70d8cC03d5c3359", decimals: 6 },
      USDT: { address: "0xc2132D05D31c914a87C6611C10748AEb04B58e8F", decimals: 6 },
      WETH: { address: "0x7ceB23fD6bC0adD59E62ac25578270cFf1b9f619", decimals: 18 },
    },
  },
  optimism: {
    chainId: 10,
    name: "Optimism",
    symbol: "ETH",
    explorer: "https://optimistic.etherscan.io",
    rpcs: [
      "https://mainnet.optimism.io",
      "https://optimism-rpc.publicnode.com",
    ],
    tokens: {
      USDC: { address: "0x0b2C639c533813f4Aa9D7837CAf62653d097Ff85", decimals: 6 },
      USDT: { address: "0x94b008aA00579c1307B0EF2c499aD98a8ce58e58", decimals: 6 },
      WETH: { address: "0x4200000000000000000000000000000000000006", decimals: 18 },
    },
  },
};

export const KNOWN_SELECTORS = {
  "0x095ea7b3": { sig: "approve(address,uint256)", category: "ERC20_APPROVAL", risk: "MEDIUM" },
  "0x39509351": { sig: "increaseAllowance(address,uint256)", category: "ERC20_APPROVAL", risk: "MEDIUM" },
  "0xa22cb465": { sig: "setApprovalForAll(address,bool)", category: "NFT_APPROVAL", risk: "HIGH" },
  "0xa9059cbb": { sig: "transfer(address,uint256)", category: "ERC20_TRANSFER", risk: "LOW" },
  "0x23b872dd": { sig: "transferFrom(address,address,uint256)", category: "TRANSFER_FROM", risk: "MEDIUM" },
  "0xd505accf": { sig: "permit(address,address,uint256,uint256,uint8,bytes32,bytes32)", category: "EIP2612_PERMIT", risk: "HIGH" },
  "0x30f28b7a": { sig: "permit(address,((address,uint160,uint48,uint48),address,uint256),bytes)", category: "PERMIT2", risk: "HIGH" },
  "0xf2fde38b": { sig: "transferOwnership(address)", category: "ADMIN_OWNERSHIP", risk: "CRITICAL" },
  "0x715018a6": { sig: "renounceOwnership()", category: "ADMIN_OWNERSHIP", risk: "HIGH" },
  "0x3659cfe6": { sig: "upgradeTo(address)", category: "PROXY_UPGRADE", risk: "CRITICAL" },
  "0x4f1ef286": { sig: "upgradeToAndCall(address,bytes)", category: "PROXY_UPGRADE", risk: "CRITICAL" },
  "0xac9650d8": { sig: "multicall(bytes[])", category: "MULTICALL", risk: "MEDIUM" },
  "0x3593564c": { sig: "execute(bytes,bytes[],uint256)", category: "UNIVERSAL_ROUTER", risk: "LOW" },
  "0x04e45aaf": { sig: "exactInputSingle((address,address,uint24,address,uint256,uint256,uint160))", category: "DEX_SWAP", risk: "LOW" },
  "0x38ed1739": { sig: "swapExactTokensForTokens(uint256,uint256,address[],address,uint256)", category: "DEX_SWAP", risk: "LOW" },
  "0x6a761202": { sig: "execTransaction(address,uint256,bytes,uint8,uint256,uint256,uint256,address,address,bytes)", category: "SAFE_EXEC", risk: "HIGH" },
  "0xd0e30db0": { sig: "deposit()", category: "WRAP_NATIVE", risk: "LOW" },
  "0x2e1a7d4d": { sig: "withdraw(uint256)", category: "UNWRAP_NATIVE", risk: "LOW" },
};
