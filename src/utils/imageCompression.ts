import { PhotoSlotData } from '../i18n';

/**
 * Compresses an uploaded/captured image File or Blob using HTML5 Canvas into an ultra-lightweight
 * JPEG Blob/File (max longest dimension 640px, image/jpeg, quality 0.45; ~20-60KB per image)
 * ready for immediate Telegram multipart/form-data upload.
 */
export async function compressImageFile(
  file: File | Blob,
  targetFileName: string = 'door.jpg',
  maxDimension = 640,
  quality = 0.45
): Promise<PhotoSlotData> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.onload = (event) => {
      const img = new Image();
      img.onerror = () => reject(new Error('Failed to decode image'));
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDimension || height > maxDimension) {
          if (width >= height) {
            height = Math.max(1, Math.round((height * maxDimension) / width));
            width = maxDimension;
          } else {
            width = Math.max(1, Math.round((width * maxDimension) / height));
            height = maxDimension;
          }
        }

        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas context unavailable'));
          return;
        }

        // Fill white background in case of transparent PNG
        ctx.fillStyle = '#FFFFFF';
        ctx.fillRect(0, 0, width, height);
        ctx.drawImage(img, 0, 0, width, height);

        canvas.toBlob(
          (blob) => {
            if (!blob) {
              reject(new Error('Failed to compress image to JPEG Blob'));
              return;
            }

            const compressedFile = new File([blob], targetFileName, {
              type: 'image/jpeg',
              lastModified: Date.now(),
            });

            const previewReader = new FileReader();
            previewReader.onerror = () =>
              reject(new Error('Failed to generate compressed image preview'));
            previewReader.onload = () => {
              const dataUrl = previewReader.result as string;
              const sizeBytes = compressedFile.size;
              const sizeKb = Math.max(0.1, Number((sizeBytes / 1024).toFixed(1)));
              const now = new Date();
              const timestamp = now.toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
                second: '2-digit',
              });

              resolve({
                dataUrl,
                blob: compressedFile,
                fileName: targetFileName,
                timestamp,
                width,
                height,
                sizeKb,
                sizeBytes,
              });
            };
            previewReader.readAsDataURL(compressedFile);
          },
          'image/jpeg',
          quality
        );
      };
      img.src = event.target?.result as string;
    };
    reader.readAsDataURL(file);
  });
}
