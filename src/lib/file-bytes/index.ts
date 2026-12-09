import { File } from 'expo-file-system';

// A picked or rendered file's bytes, for a Supabase Storage upload (decode(base64) → ArrayBuffer).
// Native: expo-file-system reads the local file:// URI. The web build resolves index.web.ts,
// because expo-file-system is unsupported there and the picker hands back blob:/data: URIs.
export async function readFileBytes(uri: string): Promise<{ base64: string; size: number }> {
  const file = new File(uri);
  return { base64: await file.base64(), size: file.size };
}
