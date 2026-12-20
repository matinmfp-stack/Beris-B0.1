export interface ImageUploadPrepOptions {
  maxDimension?: number;
  quality?: number;
}

export function computeScaledDimensions(
  width: number,
  height: number,
  maxDimension = 1600
): { width: number; height: number } {
  if (!Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
    return { width: maxDimension, height: maxDimension };
  }
  const longest = Math.max(width, height);
  if (longest <= maxDimension) {
    return { width: Math.round(width), height: Math.round(height) };
  }
  const scale = maxDimension / longest;
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
}

export function isHeicOrHeifFile(file: Pick<File, 'name' | 'type'>): boolean {
  const mime = (file.type || '').toLowerCase();
  return (
    mime === 'image/heic' ||
    mime === 'image/heif' ||
    mime === 'image/heic-sequence' ||
    mime === 'image/heif-sequence' ||
    /\.(heic|heif)$/i.test(file.name || '')
  );
}

function isSupportedImageCandidate(file: Pick<File, 'name' | 'type'>): boolean {
  const mime = (file.type || '').toLowerCase();
  if (mime.startsWith('image/')) return true;
  return /\.(jpe?g|png|webp|heic|heif|bmp|gif|avif)$/i.test(file.name || '');
}

function readFileAsDataUrl(file: Blob, fileName = 'image'): Promise<string> {
  return new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error(`خواندن فایل «${fileName}» ناموفق بود.`));
    reader.readAsDataURL(file);
  });
}

async function decodeImageForCanvas(file: File): Promise<{
  source: CanvasImageSource;
  width: number;
  height: number;
  cleanup: () => void;
}> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      if (bitmap.width > 0 && bitmap.height > 0) {
        return {
          source: bitmap,
          width: bitmap.width,
          height: bitmap.height,
          cleanup: () => {
            if (typeof bitmap.close === 'function') bitmap.close();
          },
        };
      }
      if (typeof bitmap.close === 'function') bitmap.close();
    } catch {
      // Fall through to HTMLImageElement decoding
    }
  }

  if (typeof Image === 'undefined') {
    throw new Error('امکان پردازش تصویر در این محیط وجود ندارد.');
  }

  const useObjectUrl = typeof URL !== 'undefined' && typeof URL.createObjectURL === 'function';
  const srcUrl = useObjectUrl ? URL.createObjectURL(file) : await readFileAsDataUrl(file, file.name);

  return await new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      const w = img.naturalWidth || img.width;
      const h = img.naturalHeight || img.height;
      resolve({
        source: img,
        width: w,
        height: h,
        cleanup: () => {
          if (useObjectUrl && typeof URL.revokeObjectURL === 'function') {
            URL.revokeObjectURL(srcUrl);
          }
        },
      });
    };
    img.onerror = () => {
      if (useObjectUrl && typeof URL.revokeObjectURL === 'function') {
        URL.revokeObjectURL(srcUrl);
      }
      if (isHeicOrHeifFile(file)) {
        reject(
          new Error(
            'فرمت عکس گوشی (HEIC/HEIF) در این مرورگر پشتیبانی نمی‌شود؛ لطفاً عکس را با فرمت JPG یا PNG انتخاب کنید یا از آن اسکرین‌شات بگیرید.'
          )
        );
      } else {
        reject(new Error(`تصویر «${file.name || 'انتخاب‌شده'}» قابل خواندن نیست. لطفاً عکس دیگری امتحان کنید.`));
      }
    };
    img.src = srcUrl;
  });
}

/**
 * Decodes a browser File onto a canvas, scales the longest edge down to ~1600px,
 * and re-encodes as JPEG (quality ~0.85) so 3–12 MB phone photos upload fast
 * and stay well under server payload limits. Also converts HEIC when supported by the browser.
 */
export async function prepareUploadImageDataUrl(
  file: File,
  options: ImageUploadPrepOptions = {}
): Promise<string> {
  const maxDimension = options.maxDimension ?? 1600;
  const quality = options.quality ?? 0.85;

  if (!isSupportedImageCandidate(file)) {
    throw new Error('فایل انتخاب‌شده تصویر معتبر نیست. لطفاً عکس JPG، PNG یا WebP انتخاب کنید.');
  }

  const heic = isHeicOrHeifFile(file);

  if (typeof document === 'undefined') {
    if (heic) {
      throw new Error(
        'فرمت عکس گوشی (HEIC/HEIF) در این مرورگر پشتیبانی نمی‌شود؛ لطفاً عکس را با فرمت JPG یا PNG انتخاب کنید.'
      );
    }
    return readFileAsDataUrl(file, file.name);
  }

  let decoded: Awaited<ReturnType<typeof decodeImageForCanvas>>;
  try {
    decoded = await decodeImageForCanvas(file);
  } catch (err) {
    if (heic) {
      throw new Error(
        'فرمت عکس گوشی (HEIC/HEIF) در این مرورگر قابل تبدیل نیست؛ لطفاً عکس را با فرمت JPG یا PNG انتخاب کنید یا از آن اسکرین‌شات بگیرید.'
      );
    }
    throw err;
  }

  try {
    const { width, height } = computeScaledDimensions(decoded.width, decoded.height, maxDimension);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      if (heic) {
        throw new Error(
          'مرورگر امکان تبدیل فرمت HEIC را ندارد؛ لطفاً عکس را با فرمت JPG یا PNG انتخاب کنید.'
        );
      }
      return await readFileAsDataUrl(file, file.name);
    }

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(decoded.source, 0, 0, width, height);

    const encoded = canvas.toDataURL('image/jpeg', quality);
    if (!encoded || !encoded.startsWith('data:image/')) {
      throw new Error('تبدیل تصویر به فرمت فشرده JPEG ناموفق بود.');
    }
    return encoded;
  } finally {
    decoded.cleanup();
  }
}

export function isPdfFile(file: Pick<File, 'name' | 'type'>): boolean {
  const mime = (file.type || '').toLowerCase();
  return mime === 'application/pdf' || /\.pdf$/i.test(file.name || '');
}

/**
 * Prepares either an image (resized JPEG) or a PDF document (raw base64 data URL, <= 6MB)
 * for the OCR review endpoint. Never fakes extraction in client code.
 */
export async function prepareUploadDocumentDataUrl(
  file: File,
  options: ImageUploadPrepOptions = {}
): Promise<string> {
  if (isPdfFile(file)) {
    if (file.size > 6 * 1024 * 1024) {
      throw new Error('حجم فایل PDF باید کمتر از ۶ مگابایت باشد.');
    }
    const dataUrl = await readFileAsDataUrl(file, file.name);
    if (!dataUrl.startsWith('data:application/pdf;base64,')) {
      const idx = dataUrl.indexOf('base64,');
      if (idx === -1) {
        throw new Error('ساختار فایل PDF قابل خواندن نیست.');
      }
      return `data:application/pdf;base64,${dataUrl.slice(idx + 7)}`;
    }
    return dataUrl;
  }
  return prepareUploadImageDataUrl(file, options);
}

