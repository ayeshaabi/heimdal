import { ethers } from "ethers";

export const API = import.meta.env.VITE_API_URL;
export const VAULT = import.meta.env.VITE_VAULT_ADDRESS;
export const FUJI = "0xa869"; // Avalanche Fuji testnet, chain id 43113
export const EXPLORER = "https://testnet.snowtrace.io";

const ABI = [
  "function freeze()", "function unfreeze()",
  "function raiseCap(uint256)", "function lowerCap(uint256)",
  "function addSeller(address,string)", "function removeSeller(address)", "function addStrike(address)",
];

// Core and MetaMask both inject window.ethereum. Ask installed wallets to announce themselves and prefer MetaMask.
let eth = window.ethereum;
window.addEventListener("eip6963:announceProvider", (e) => { if (e.detail.info.rdns === "io.metamask") eth = e.detail.provider; });
window.dispatchEvent(new Event("eip6963:requestProvider"));

export const hasWallet = () => !!eth;
export const currentChain = () => eth.request({ method: "eth_chainId" });
export const currentAccounts = () => (eth ? eth.request({ method: "eth_accounts" }) : Promise.resolve([]));

export async function switchToFuji() {
  try {
    await eth.request({ method: "wallet_switchEthereumChain", params: [{ chainId: FUJI }] });
  } catch {
    await eth.request({
      method: "wallet_addEthereumChain",
      params: [{ chainId: FUJI, chainName: "Avalanche Fuji", rpcUrls: ["https://api.avax-test.network/ext/bc/C/rpc"],
        nativeCurrency: { name: "AVAX", symbol: "AVAX", decimals: 18 }, blockExplorerUrls: [EXPLORER] }],
    });
  }
}

export async function connectWallet() {
  if (!eth) throw new Error("No wallet found. Install the MetaMask extension in Chrome.");
  const [account] = await eth.request({ method: "eth_requestAccounts" });
  if ((await currentChain()) !== FUJI) await switchToFuji();
  return account;
}

const signer = () => new ethers.BrowserProvider(eth).getSigner();
export const signText = async (text) => (await signer()).signMessage(text);

// Sends a transaction to the Heimdal vault contract and waits for the blockchain to confirm it.
export async function vaultTx(fn, args, onSent) {
  if ((await currentChain()) !== FUJI) await switchToFuji();
  const tx = await new ethers.Contract(VAULT, ABI, await signer())[fn](...args);
  onSent?.(tx.hash);
  await tx.wait();
  return tx.hash;
}

export function onWalletChange(cb) {
  if (!eth?.on) return () => {};
  eth.on("accountsChanged", cb); eth.on("chainChanged", cb);
  return () => { eth.removeListener("accountsChanged", cb); eth.removeListener("chainChanged", cb); };
}

export const usdc = (units, d = 2) => Number(ethers.formatUnits(units || "0", 6)).toLocaleString(undefined, { maximumFractionDigits: d });
export const short = (a = "") => `${a.slice(0, 6)}…${a.slice(-4)}`;
export const isAddress = ethers.isAddress;
export const toUnits = (n) => ethers.parseUnits(String(n), 6).toString();
export const ago = (t) => {
  const s = Math.max(0, Math.round((Date.now() - t) / 1000));
  if (s < 60) return `${s}s ago`; if (s < 3600) return `${Math.round(s / 60)} min ago`;
  return new Date(t).toLocaleString();
};
