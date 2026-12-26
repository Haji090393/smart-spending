// Reads text from an image on this device. The image is never uploaded.
let worker;

async function getWorker() {
  worker ??= (async () => {
    const { default: Tesseract } = await import('../vendor/tesseract.esm.min.js');
    const vendor = new URL('../vendor', import.meta.url).href;
    return Tesseract.createWorker('vie', 1, {
      workerPath: `${vendor}/worker.min.js`, corePath: vendor, langPath: vendor, workerBlobURL: false,
    });
  })();
  try { return await worker; } catch (error) { worker = undefined; throw error; }
}

// Phone photos are far larger than the reader needs, and small screenshots
// read better when enlarged.
async function prepare(file) {
  const image = await createImageBitmap(file);
  const scale = Math.min(2200 / Math.max(image.width, image.height), Math.max(1, 1000 / image.width));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(image.width * scale);
  canvas.height = Math.round(image.height * scale);
  const context = canvas.getContext('2d');
  context.filter = 'grayscale(1)';
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  image.close();
  return canvas;
}

export async function readImage(file) {
  const canvas = await prepare(file);
  const { data } = await (await getWorker()).recognize(canvas, { rotateAuto: true }, { blocks: true });
  return (data.blocks ?? []).flatMap((b) => b.paragraphs).flatMap((p) => p.lines).map((l) => ({ text: l.text, confidence: l.confidence }));
}
