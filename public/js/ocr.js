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

// Line heights, in pixels, at which the reader does well. A misread digit
// often changes with the size, so comparing readings catches many of them.
const LINE_HEIGHTS = [44, 58];
const MAX_PIXELS = 12e6; // phones refuse much larger canvases

function draw(image, scale) {
  const fit = Math.min(scale, Math.sqrt(MAX_PIXELS / (image.width * image.height)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(image.width * fit);
  canvas.height = Math.round(image.height * fit);
  const context = canvas.getContext('2d');
  context.imageSmoothingQuality = 'high';
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

// Turns light text on a coloured banner, and text in a shadow, into dark text
// on white, by keeping only how far each pixel is from its surroundings.
function even(canvas, lineHeight) {
  const { width, height } = canvas;
  const context = canvas.getContext('2d');
  const small = document.createElement('canvas');
  small.width = Math.max(1, Math.round(width / lineHeight / 1.5));
  small.height = Math.max(1, Math.round(height / lineHeight / 1.5));
  const smallContext = small.getContext('2d');
  smallContext.imageSmoothingQuality = 'high';
  smallContext.drawImage(canvas, 0, 0, small.width, small.height);
  const image = context.getImageData(0, 0, width, height);
  context.imageSmoothingQuality = 'high';
  context.drawImage(small, 0, 0, width, height);
  const around = context.getImageData(0, 0, width, height).data;
  const { data } = image;
  for (let i = 0; i < data.length; i += 4) {
    const gap = Math.abs(data[i] - around[i]) + Math.abs(data[i + 1] - around[i + 1]) + Math.abs(data[i + 2] - around[i + 2]);
    data[i] = data[i + 1] = data[i + 2] = Math.max(0, 255 - gap * 0.6);
  }
  context.putImageData(image, 0, 0);
  return canvas;
}

async function readLines(canvas) {
  const { data } = await (await getWorker()).recognize(canvas, { rotateAuto: true }, { blocks: true });
  return (data.blocks ?? []).flatMap((b) => b.paragraphs).flatMap((p) => p.lines)
    .map((l) => ({ text: l.text, confidence: l.confidence, height: l.bbox.y1 - l.bbox.y0 }));
}

// Returns the image read at several sizes, each as a list of lines.
export async function readImage(file) {
  const image = await createImageBitmap(file);
  try {
    const scale = Math.min(2200 / Math.max(image.width, image.height), Math.max(1, 1000 / image.width));
    const draft = await readLines(even(draw(image, scale), 40));
    const heights = draft.map((l) => l.height).sort((a, b) => a - b);
    const typical = heights[Math.floor(heights.length / 2)] ?? 40;
    const readings = [];
    for (const height of LINE_HEIGHTS) readings.push(await readLines(even(draw(image, (scale * height) / typical), height)));
    return [...readings, draft];
  } finally {
    image.close();
  }
}
