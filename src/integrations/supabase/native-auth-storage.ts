import { KeychainAccess } from "@aparajita/capacitor-secure-storage";

let storageInitialization: Promise<void> | undefined;

async function getSecureStorage() {
  const { SecureStorage } = await import("@aparajita/capacitor-secure-storage");
  storageInitialization ??= (async () => {
    await SecureStorage.setSynchronize(false);
    await SecureStorage.setKeyPrefix("payrollsheet-auth-v1");
  })();
  await storageInitialization;
  return SecureStorage;
}

export const nativeSupabaseAuthStorage = {
  async getItem(key: string) {
    const storage = await getSecureStorage();
    return storage.getItem(key);
  },
  async setItem(key: string, value: string) {
    const storage = await getSecureStorage();
    await storage.set(key, value, false, false, KeychainAccess.whenUnlockedThisDeviceOnly);
  },
  async removeItem(key: string) {
    const storage = await getSecureStorage();
    await storage.removeItem(key);
  },
};
