// Native: expo-secure-store as-is (Keychain / Keystore). The web build resolves index.web.ts
// instead, because expo-secure-store has no web implementation: its native module is an empty
// object there, so every call throws "... is not a function".
export { deleteItemAsync, getItemAsync, setItemAsync } from 'expo-secure-store';
export type { SecureStoreOptions } from 'expo-secure-store';
