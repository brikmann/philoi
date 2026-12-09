// Native never calls these (share.ts branches on Platform.OS first); the web build resolves
// share-image.web.ts. Kept so the import type-checks and bundles on every platform.
export async function shareImageWeb(_dataUri: string, _title: string): Promise<'shared' | 'downloaded' | 'cancelled'> {
  return 'cancelled';
}

export function downloadImageWeb(_dataUri: string, _filename: string): void {}
