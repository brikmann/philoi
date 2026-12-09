// Web hand-off for a captured card (react-native-view-shot returns a PNG data: URI on web).
//
// Share: the Web Share API with the PNG attached as a file, where the browser can share files
// (phones, Safari, Chrome on Windows/ChromeOS). Elsewhere, and if sharing fails, it downloads
// instead, so the button always leaves them holding the image.

function filenameFor(title: string): string {
  const slug = title.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'philoi';
  return `${slug}.png`;
}

export function downloadImageWeb(dataUri: string, filename: string): void {
  const a = document.createElement('a');
  a.href = dataUri;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export async function shareImageWeb(dataUri: string, title: string): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const filename = filenameFor(title);
  try {
    const blob = await (await fetch(dataUri)).blob();
    const file = new File([blob], filename, { type: blob.type || 'image/png' });
    const nav = navigator as Navigator & { canShare?: (data: ShareData) => boolean };
    if (typeof nav.share === 'function' && nav.canShare?.({ files: [file] })) {
      await nav.share({ files: [file], title });
      return 'shared';
    }
  } catch (e) {
    // They closed the share sheet: done, not a failure, and no surprise download.
    if (e instanceof DOMException && e.name === 'AbortError') return 'cancelled';
    console.warn('[share] Web Share failed, downloading instead:', e);
  }
  downloadImageWeb(dataUri, filename);
  return 'downloaded';
}
