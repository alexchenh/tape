/** Pictures are shrunk here, before they are sent: the server stores them with the message and takes little more than this. */
export const MAX_PICTURES = 3;
const MAX_CHARS = 450_000;
const ATTEMPTS = [[1600, 0.85], [1280, 0.8], [1024, 0.75], [768, 0.7], [512, 0.6]] as const;

export async function shrinkPicture(file: Blob): Promise<string> {
  const bitmap = await createImageBitmap(file);
  try {
    for (const [side, quality] of ATTEMPTS) {
      const scale = Math.min(1, side / Math.max(bitmap.width, bitmap.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.round(bitmap.width * scale));
      canvas.height = Math.max(1, Math.round(bitmap.height * scale));
      const context = canvas.getContext('2d')!;
      // JPEG has no transparency, and a clear background would come out black.
      context.fillStyle = '#fff';
      context.fillRect(0, 0, canvas.width, canvas.height);
      context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      const url = canvas.toDataURL('image/jpeg', quality);
      if (url.length <= MAX_CHARS) return url;
    }
    throw new Error('picture_too_large');
  } finally {
    bitmap.close();
  }
}
