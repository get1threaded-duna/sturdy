/**
 * Client-side photo compression. Browser-only — uses canvas.
 *
 * Two jobs, one of which is easy to overlook: shrinking a modern phone photo
 * from ~5MB to something uploadable, and stripping EXIF as a side effect of the
 * canvas re-encode. That second part matters — phone photos carry GPS
 * coordinates, and a homeowner sending pictures of their house should not be
 * handing over its location.
 */
export function compressImage(file: File, maxPx = 1400): Promise<string> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    const url = URL.createObjectURL(file);
    img.onload = () => {
      const scale = Math.min(1, maxPx / Math.max(img.width, img.height));
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(img.width * scale);
      canvas.height = Math.round(img.height * scale);
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        URL.revokeObjectURL(url);
        reject(new Error('no canvas'));
        return;
      }
      ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
      URL.revokeObjectURL(url);
      resolve(canvas.toDataURL('image/jpeg', 0.8));
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('bad image'));
    };
    img.src = url;
  });
}
