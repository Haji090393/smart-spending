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
// often changes with the size, so reading at two sizes catches many of them.
const LINE_HEIGHTS = [58, 72];
const MAX_PIXELS = 12e6; // phones refuse much larger canvases

function draw(image, scale) {
  const fit = Math.min(scale, Math.sqrt(MAX_PIXELS / (image.width * image.height)));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(image.width * fit);
  canvas.height = Math.round(image.height * fit);
  const context = canvas.getContext('2d');
  context.imageSmoothingQuality = 'high';
  context.filter = 'grayscale(1)';
  context.drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

async function readLines(canvas) {
  const { data } = await (await getWorker()).recognize(canvas, { rotateAuto: true }, { blocks: true });
  return (data.blocks ?? []).flatMap((b) => b.paragraphs).flatMap((p) => p.lines)
    .map((l) => ({ text: l.text, confidence: l.confidence, height: l.bbox.y1 - l.bbox.y0 }));
}

const amounts = (text) => text.match(/\d{1,3}(?:[.,]\d{3})+/g) ?? [];

// Returns the lines of text. A line whose amount was read differently at the
// two sizes gets no confidence, so the person is asked to check it.
export async function readImage(file) {
  const image = await createImageBitmap(file);
  try {
    const scale = Math.min(2200 / Math.max(image.width, image.height), Math.max(1, 1000 / image.width));
    const draft = await readLines(draw(image, scale));
    if (!draft.length) return [];
    const heights = draft.map((l) => l.height).sort((a, b) => a - b);
    const typical = heights[Math.floor(heights.length / 2)];
    const [lines, second] = [
      await readLines(draw(image, (scale * LINE_HEIGHTS[0]) / typical)),
      await readLines(draw(image, (scale * LINE_HEIGHTS[1]) / typical)),
    ];
    const seen = new Set(second.flatMap((l) => amounts(l.text)));
    return lines.map((l) => (amounts(l.text).every((a) => seen.has(a)) ? l : { ...l, confidence: 0 }));
  } finally {
    image.close();
  }
}
