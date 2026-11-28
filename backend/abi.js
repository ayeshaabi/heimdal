// Minimal ShieldVault ABI (only what the gateway uses)
export const ABI = [
  "function checkPayment(address seller, uint256 amount) returns (bool allowed, uint8 reason)",
  "function addStrike(address seller)",
  "function freeze()",
  "function frozen() view returns (bool)",
  "function dailyCap() view returns (uint256)",
  "function spentInWindow() view returns (uint256)",
  "function windowStart() view returns (uint256)",
  "function owner() view returns (address)",
  "function guardian() view returns (address)",
  "event Decision(address indexed seller, uint256 amount, bool allowed, uint8 reason)",
  "event SellerAdded(address indexed seller, string label)",
  "event SellerRemoved(address indexed seller)",
  "event StrikeAdded(address indexed seller, uint8 strikes)",
  "event StrikesCleared(address indexed seller)",
];

export const USDC_ABI = [
  "function transfer(address to, uint256 amount) returns (bool)",
  "function balanceOf(address) view returns (uint256)",
];
