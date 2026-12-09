// Web: expo-file-system is unsupported in a browser (new File() only logs a warning), and
// expo-image-picker / expo-image-manipulator return blob: or data: URIs. fetch() reads either.
export async function readFileBytes(uri: string): Promise<{ base64: string; size: number }> {
  const blob = await (await fetch(uri)).blob();
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(reader.error ?? new Error('Could not read the file.'));
    reader.readAsDataURL(blob);
  });
  return { base64: dataUrl.slice(dataUrl.indexOf(',') + 1), size: blob.size };
}
