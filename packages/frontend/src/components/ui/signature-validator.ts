/**
 * Validates that an uploaded image file is a clear, sharp handwritten signature
 * on a light/plain background (not blurry, blank, or a photo/document).
 * Returns an error message string if invalid, or null if valid.
 */
export async function validateSignatureImage(file: File): Promise<string | null> {
  if (!['image/png', 'image/jpeg'].includes(file.type)) {
    return 'Please upload a PNG or JPG image.';
  }

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return 'Could not read image file. Please upload a valid PNG or JPG.';
  }

  try {
    if (bitmap.width < 120 || bitmap.height < 40) {
      return 'Signature image is too small or low-resolution (minimum 120×40 px).';
    }

    const maxDim = 400;
    const scale = Math.min(1, maxDim / Math.max(bitmap.width, bitmap.height));
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));

    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;

    ctx.drawImage(bitmap, 0, 0, w, h);
    const { data } = ctx.getImageData(0, 0, w, h);
    const total = w * h;

    let lightPixels = 0;
    let inkPixels = 0;
    let colorfulPixels = 0;
    const gray = new Float32Array(total);

    for (let i = 0; i < total; i++) {
      const r = data[i * 4];
      const g = data[i * 4 + 1];
      const b = data[i * 4 + 2];
      const a = data[i * 4 + 3];

      // Treat transparent pixels as white background
      const effR = a < 128 ? 255 : r;
      const effG = a < 128 ? 255 : g;
      const effB = a < 128 ? 255 : b;

      const lum = 0.299 * effR + 0.587 * effG + 0.114 * effB;
      gray[i] = lum;

      if (lum > 155) lightPixels++;
      else if (lum < 130) inkPixels++;

      const maxC = Math.max(effR, effG, effB);
      const minC = Math.min(effR, effG, effB);
      if (maxC - minC > 85 && lum < 190) colorfulPixels++;
    }

    const lightRatio = lightPixels / total;
    const inkRatio = inkPixels / total;
    const colorfulRatio = colorfulPixels / total;

    if (inkRatio < 0.003) {
      return 'No signature detected. Please upload a clear signature on a plain background.';
    }
    if (colorfulRatio > 0.05 || lightRatio < 0.35 || inkRatio > 0.45) {
      return 'This does not look like a handwritten signature. Please upload only a signature on a white/plain background.';
    }

    // Laplacian variance on ink-adjacent pixels to detect blurriness
    let lapSum = 0;
    let lapSqSum = 0;
    let lapCount = 0;
    for (let y = 1; y < h - 1; y++) {
      for (let x = 1; x < w - 1; x++) {
        const idx = y * w + x;
        const lap =
          gray[idx - w] +
          gray[idx + w] +
          gray[idx - 1] +
          gray[idx + 1] -
          4 * gray[idx];
        lapSum += lap;
        lapSqSum += lap * lap;
        lapCount++;
      }
    }

    if (lapCount > 0) {
      const mean = lapSum / lapCount;
      const variance = lapSqSum / lapCount - mean * mean;
      if (variance < 8) {
        return 'Signature image is too blurry. Please upload a clear, sharp image.';
      }
    }

    return null;
  } finally {
    bitmap.close();
  }
}

/**
 * Downscales large phone photos or high-res signature images while preserving exact aspect ratio.
 */
export async function normalizeSignatureFile(file: File): Promise<File> {
  if (!['image/png', 'image/jpeg'].includes(file.type)) return file;
  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    return file;
  }
  try {
    const maxW = 800;
    const maxH = 400;
    const scale = Math.min(1, maxW / bitmap.width, maxH / bitmap.height);
    if (scale >= 1 && file.type === 'image/png') return file;
    const w = Math.max(1, Math.round(bitmap.width * scale));
    const h = Math.max(1, Math.round(bitmap.height * scale));
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, w, h);
    ctx.drawImage(bitmap, 0, 0, w, h);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob) return file;
    const base = file.name.replace(/\.[^.]+$/, '');
    return new File([blob], `${base}.png`, { type: 'image/png' });
  } finally {
    bitmap.close();
  }
}
