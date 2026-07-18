import { queryContractState, decodeVaultState } from './vault';
import { type WalletManager } from './wallet';

const activePollers = new Map<string, NodeJS.Timeout>();

function bytesToHex(bytes: Uint8Array): string {
  let hex = '';
  for (const b of bytes) {
    hex += b.toString(16).padStart(2, '0');
  }
  return hex;
}

async function checkAndExecute(contractAddress: string, walletManager: WalletManager) {
  try {
    const providers = await walletManager.vaultProviders();
    const rawState = await queryContractState(providers, contractAddress);
    if (!rawState) return;

    const decoded = decodeVaultState(rawState);
    const storageKey = `vault_processed_${contractAddress}`;
    
    const store = await chrome.storage.local.get(storageKey);
    const processedNonces = (store[storageKey] as number[]) ?? [];

    for (const proposal of decoded.proposals) {
      const nonceNum = Number(proposal.nonce);
      if (proposal.executed && !processedNonces.includes(nonceNum)) {
        const destHex = bytesToHex(proposal.destination);
        console.log(`[VaultExecutor] Found executed proposal: nonce=${nonceNum}, value=${proposal.value} tNIGHT, dest=${destHex}`);
        
        try {
          // Perform the actual NIGHT transfer via the wallet manager
          const txHash = await walletManager.sendNight(destHex, proposal.value);
          console.log(`[VaultExecutor] Successfully transferred NIGHT for proposal: nonce=${nonceNum}, txHash=${txHash}`);
          
          processedNonces.push(nonceNum);
          await chrome.storage.local.set({ [storageKey]: processedNonces });
        } catch (err: any) {
          console.error(`[VaultExecutor] Failed to send NIGHT for proposal: nonce=${nonceNum}`, err);
        }
      }
    }
  } catch (e: any) {
    console.error(`[VaultExecutor] Error in polling loop for ${contractAddress}:`, e);
  }
}

export function startVaultExecutor(contractAddress: string, walletManager: WalletManager, intervalMs = 10000) {
  if (activePollers.has(contractAddress)) {
    console.log(`[VaultExecutor] Executor already running for ${contractAddress}`);
    return;
  }

  console.log(`[VaultExecutor] Starting executor for ${contractAddress} with interval ${intervalMs}ms`);
  
  // Run once immediately
  void checkAndExecute(contractAddress, walletManager);

  const timer = setInterval(() => {
    void checkAndExecute(contractAddress, walletManager);
  }, intervalMs);

  activePollers.set(contractAddress, timer);
}

export function stopVaultExecutor(contractAddress: string) {
  const timer = activePollers.get(contractAddress);
  if (timer) {
    clearInterval(timer);
    activePollers.delete(contractAddress);
    console.log(`[VaultExecutor] Stopped executor for ${contractAddress}`);
  }
}

export function stopAllVaultExecutors() {
  console.log(`[VaultExecutor] Stopping all executors (${activePollers.size} active)`);
  for (const [address, timer] of activePollers.entries()) {
    clearInterval(timer);
  }
  activePollers.clear();
}
