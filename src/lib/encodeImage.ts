type AnyCanvas = HTMLCanvasElement | OffscreenCanvas;

function toBlob(canvas: AnyCanvas, type: string, quality: number): Promise<Blob> {
  if ('convertToBlob' in canvas) return canvas.convertToBlob({ type, quality });
  return new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('canvas.toBlob returned null'))),
      type,
      quality,
    );
  });
}

function isOpaque(canvas: AnyCanvas): boolean {
  const ctx = canvas.getContext('2d') as
    CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D | null;
  if (!ctx) return true;
  const { data } = ctx.getImageData(0, 0, canvas.width, canvas.height);
  for (let i = 3; i < data.length; i += 4) if (data[i] < 255) return false;
  return true;
}

/** The canvas as a WebP. Safari can't write WebP and quietly hands back a much bigger PNG: there,
 * a JPEG when nothing is see-through (previews are read by their content, not by their name). */
export async function encodeCanvas(canvas: AnyCanvas, quality: number): Promise<Blob> {
  const webp = await toBlob(canvas, 'image/webp', quality);
  if (webp.type === 'image/webp' || !isOpaque(canvas)) return webp;
  return toBlob(canvas, 'image/jpeg', quality);
}
