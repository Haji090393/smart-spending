// Reads text from an image on this device. The image is never uploaded.
let worker;

async function getWorker() {
  worker ??= (async () => {
    const { default: Tesseract } = await import('../../vendor/tesseract.esm.min.js');
    const vendor = new URL('../../vendor', import.meta.url).href;
    return Tesseract.createWorker('vie', 1, {
      workerPath: `${vendor}/worker.min.js`,
      corePath: vendor,
      langPath: vendor,
      workerBlobURL: false,
    });
  })();
  try {
    return await worker;
  } catch (error) {
    worker = undefined;
    throw error;
  }
}

const LINE_HEIGHT = 48; // in pixels, at which the reader does well
const MAX_PIXELS = 12e6; // phones refuse much larger canvases

// Three ways to look at an image, because each misses different things: as it
// is, and evened out over wide and narrow surroundings. mode is how the reader
// lays out the page: 6 is one block of text, 4 is a column of mixed sizes.
const LOOKS = [
  { around: 0, mode: '6' },
  { around: 5, mode: '4' },
  { around: 1.5, mode: '6' },
];

function blank(width, height) {
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  canvas.getContext('2d', { willReadFrequently: true }).imageSmoothingQuality = 'high';
  return canvas;
}

function draw(image, scale) {
  const fit = Math.min(scale, Math.sqrt(MAX_PIXELS / (image.width * image.height)));
  const canvas = blank(image.width * fit, image.height * fit);
  canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
  return canvas;
}

function turn(source, quarters) {
  if (!quarters) return source;
  const canvas = quarters % 2 ? blank(source.height, source.width) : blank(source.width, source.height);
  const context = canvas.getContext('2d');
  context.translate(canvas.width / 2, canvas.height / 2);
  context.rotate((quarters * Math.PI) / 2);
  context.drawImage(source, -source.width / 2, -source.height / 2);
  return canvas;
}

// Turns light text on a coloured banner, and text in a shadow, into dark text
// on white, by keeping only how far each pixel is from its surroundings.
function even(canvas, size) {
  const { width, height } = canvas;
  const context = canvas.getContext('2d');
  const small = blank(width / size, height / size);
  small.getContext('2d').drawImage(canvas, 0, 0, small.width, small.height);
  const image = context.getImageData(0, 0, width, height);
  context.imageSmoothingQuality = 'high';
  context.drawImage(small, 0, 0, width, height);
  const around = context.getImageData(0, 0, width, height).data;
  const { data } = image;
  for (let i = 0; i < data.length; i += 4) {
    const gap =
      Math.abs(data[i] - around[i]) +
      Math.abs(data[i + 1] - around[i + 1]) +
      Math.abs(data[i + 2] - around[i + 2]);
    data[i] = data[i + 1] = data[i + 2] = Math.max(0, 255 - gap * 0.6);
  }
  context.putImageData(image, 0, 0);
  return canvas;
}

// ---------- Photos ----------

// Neighbouring pixels are the same almost everywhere in a screenshot, and
// rarely in a photo.
function isPhoto(canvas) {
  const context = canvas.getContext('2d');
  let same = 0;
  let all = 0;
  for (let row = 0; row < 60; row += 1) {
    const { data } = context.getImageData(0, Math.floor(((row + 0.5) * canvas.height) / 60), canvas.width, 1);
    for (let i = 4; i < data.length; i += 4) {
      all += 1;
      if ([0, 1, 2].every((c) => Math.abs(data[i + c] - data[i + c - 4]) <= 1)) same += 1;
    }
  }
  return same / all < 0.8;
}

// The brightness that best separates paper from what is around it (Otsu).
function threshold(values) {
  const counts = new Array(256).fill(0);
  for (const v of values) counts[v] += 1;
  const total = counts.reduce((s, n, v) => s + n * v, 0);
  let [best, at, below, sumBelow] = [0, 128, 0, 0];
  for (let v = 0; v < 255; v += 1) {
    below += counts[v];
    sumBelow += v * counts[v];
    const above = values.length - below;
    if (!below || !above) continue;
    const spread = below * above * (sumBelow / below - (total - sumBelow) / above) ** 2;
    if (spread > best) [best, at] = [spread, v];
  }
  return at;
}

// Replaces each value with the highest or lowest one within reach of it.
function spread(values, width, reach, pick) {
  const pass = (from, step, length) =>
    from.map((_, i) => {
      const at = step === 1 ? i % width : Math.floor(i / width);
      let value = from[i];
      for (let n = Math.max(-reach, -at); n <= Math.min(reach, length - 1 - at); n += 1)
        value = pick(value, from[i + n * step]);
      return value;
    });
  return pass(pass(values, 1, width), width, values.length / width);
}

// The largest area brighter than a limit, as a list of [x, y].
function brightest(light, width, limit) {
  const seen = new Uint8Array(light.length);
  let sheet = [];
  for (let start = 0; start < light.length; start += 1) {
    if (seen[start] || light[start] <= limit) continue;
    const part = [start];
    seen[start] = 1;
    for (let n = 0; n < part.length; n += 1) {
      const i = part[n];
      const x = i % width;
      for (const next of [x ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i - width, i + width]) {
        if (next < 0 || next >= light.length || seen[next] || light[next] <= limit) continue;
        seen[next] = 1;
        part.push(next);
      }
    }
    if (part.length > sheet.length) sheet = part;
  }
  return sheet.map((i) => [i % width, Math.floor(i / width)]);
}

// Moves each side out as far as the sheet bulges past it.
function widen(corners, points) {
  const sides = corners.map(([x, y], i) => {
    const [a, b] = corners[(i + 1) % 4];
    const long = Math.hypot(a - x, b - y);
    const [nx, ny] = [(b - y) / long, (x - a) / long]; // points away from the sheet
    const at = nx * x + ny * y;
    return {
      nx,
      ny,
      at: Math.min(
        at + long * 0.05,
        points.reduce((far, [px, py]) => Math.max(far, nx * px + ny * py), at),
      ),
    };
  });
  return sides.map((side, i) => {
    const last = sides[(i + 3) % 4];
    const cross = last.nx * side.ny - last.ny * side.nx;
    return [(last.at * side.ny - side.at * last.ny) / cross, (last.nx * side.at - side.nx * last.at) / cross];
  });
}

// The four corners of the sheet of paper in a photo, clockwise from the top
// left, or null when no sheet stands out.
function findPaper(canvas) {
  const scale = 240 / Math.max(canvas.width, canvas.height);
  const small = blank(canvas.width * scale, canvas.height * scale);
  const { width, height } = small;
  small.getContext('2d').drawImage(canvas, 0, 0, width, height);
  const { data } = small.getContext('2d').getImageData(0, 0, width, height);
  // Wood and skin have little blue, so the weakest colour sets paper apart.
  let light = Uint8Array.from({ length: width * height }, (_, i) =>
    Math.min(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]),
  );
  // Fills in the text, then cuts thin bridges to other bright things.
  for (const [reach, pick] of [
    [1, Math.max],
    [5, Math.min],
    [4, Math.max],
  ])
    light = spread(light, width, reach, pick);
  // A pale wall can join the sheet at one limit and part from it at the next.
  // The first fit is the largest, so no part of the sheet is lost.
  for (let limit = threshold(light); limit < 240; limit += 6) {
    const points = brightest(light, width, limit);
    if (points.length < light.length * 0.06) break;
    const far = (value) => points.reduce((a, b) => (value(b) > value(a) ? b : a));
    const corners = [
      far(([x, y]) => -x - y),
      far(([x, y]) => x - y),
      far(([x, y]) => x + y),
      far(([x, y]) => y - x),
    ];
    const cross = ([x, y], i) => {
      const [a, b] = corners[i];
      const [c, d] = corners[(i + 1) % 4];
      return (c - a) * (y - b) - (d - b) * (x - a);
    };
    const area =
      Math.abs(
        corners.reduce((s, [x, y], i) => {
          const [a, b] = corners[(i + 1) % 4];
          return s + x * b - a * y;
        }, 0),
      ) / 2;
    if (area < light.length * 0.08 || area > light.length * 0.9) continue;
    // Bright areas that run into a corner of the photo are walls or tables.
    if (corners.some(([x, y]) => (x < 3 || x > width - 4) && (y < 3 || y > height - 4))) continue;
    // Text leaves holes, but a sheet fills its outline and little lies outside.
    const inside = points.filter((p) => [0, 1, 2, 3].every((i) => cross(p, i) >= 0)).length;
    const fit = Math.min(1, inside / area) - (2 * (points.length - inside)) / area;
    if (fit > 0.79) return widen(corners, points).map(([x, y]) => [(x + 0.5) / scale, (y + 0.5) / scale]);
  }
  return null;
}

// Solves the straight view of a tilted sheet: x' = (ax + by + c) / (gx + hy + 1).
function solve(from, to) {
  const rows = from.flatMap(([x, y], i) => {
    const [u, v] = to[i];
    return [
      [x, y, 1, 0, 0, 0, -u * x, -u * y, u],
      [0, 0, 0, x, y, 1, -v * x, -v * y, v],
    ];
  });
  for (let c = 0; c < 8; c += 1) {
    const pivot = rows
      .slice(c)
      .reduce((best, r, i) => (Math.abs(r[c]) > Math.abs(rows[best][c]) ? c + i : best), c);
    [rows[c], rows[pivot]] = [rows[pivot], rows[c]];
    for (let r = 0; r < 8; r += 1) {
      if (r === c) continue;
      const times = rows[r][c] / rows[c][c];
      for (let k = c; k < 9; k += 1) rows[r][k] -= times * rows[c][k];
    }
  }
  return rows.map((r, i) => r[8] / r[i]);
}

// Cuts the sheet out of a photo and lays it flat.
function flatten(canvas, corners) {
  const side = (a, b) => Math.hypot(corners[a][0] - corners[b][0], corners[a][1] - corners[b][1]);
  const flat = blank(Math.max(side(0, 1), side(3, 2)), Math.max(side(0, 3), side(1, 2)));
  const { width, height } = flat;
  const [a, b, c, d, e, f, g, k] = solve(
    [
      [0, 0],
      [width, 0],
      [width, height],
      [0, height],
    ],
    corners,
  );
  const source = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
  const image = flat.getContext('2d').createImageData(width, height);
  const stride = canvas.width * 4;
  for (let y = 0, at = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1, at += 4) {
      const w = g * x + k * y + 1;
      const sx = Math.min(canvas.width - 2, Math.max(0, (a * x + b * y + c) / w));
      const sy = Math.min(canvas.height - 2, Math.max(0, (d * x + e * y + f) / w));
      const [ix, iy] = [Math.floor(sx), Math.floor(sy)];
      const [dx, dy] = [sx - ix, sy - iy];
      const from = iy * stride + ix * 4;
      for (let n = from; n < from + 3; n += 1) {
        const top = source.data[n] * (1 - dx) + source.data[n + 4] * dx;
        const bottom = source.data[n + stride] * (1 - dx) + source.data[n + stride + 4] * dx;
        image.data[at + n - from] = top * (1 - dy) + bottom * dy;
      }
      image.data[at + 3] = 255;
    }
  }
  flat.getContext('2d').putImageData(image, 0, 0);
  return flat;
}

// A receipt held in a hand curves, and its lines curve with it. Finds the bend
// that packs the ink into the sharpest rows, and takes it out. x runs from -1
// to 1 across the page and y from -1 to 1 down it.
const BENDS = [
  (x) => x,
  (x) => x * x,
  (x) => x * x * x,
  (x, y) => x * y,
  (x, y) => x * x * y,
  (x, y) => x * y * y,
  (x, y) => x * x * y * y,
];

function straighten(canvas) {
  const scale = 480 / canvas.width;
  const small = even(draw(canvas, scale), 24);
  const { width, height } = small;
  const { data } = small.getContext('2d').getImageData(0, 0, width, height);
  const ink = [];
  for (let y = 0; y < height; y += 1) {
    for (let x = Math.round(width * 0.04); x < width * 0.96; x += 1) {
      if (data[(y * width + x) * 4] < 190) ink.push([x, y]);
    }
  }
  const step = Math.ceil(ink.length / 20000);
  const points = ink.filter((_, i) => i % step === 0);
  const rows = Float32Array.from(points, (p) => p[1]);
  const parts = BENDS.map((bend) =>
    Float32Array.from(points, ([x, y]) => bend((2 * x) / width - 1, (2 * y) / height - 1)),
  );
  const counts = new Uint32Array(height + 400);
  const sharpness = (bends) => {
    counts.fill(0);
    for (let i = 0; i < rows.length; i += 1) {
      let y = rows[i] + 200;
      for (let n = 0; n < bends.length; n += 1) y -= bends[n] * parts[n][i];
      if (y >= 0 && y < counts.length) counts[Math.floor(y)] += 1;
    }
    let sum = 0;
    for (let i = 1; i < counts.length; i += 1) sum += (counts[i] + counts[i - 1]) ** 2;
    return sum;
  };
  const flat = BENDS.map(() => 0);
  const start = sharpness(flat);
  const starts = [];
  for (let a = -36; a <= 36; a += 3) for (let b = -36; b <= 36; b += 3) starts.push([a, b, 0, 0, 0, 0, 0]);
  const ranked = starts
    .map((bends) => ({ bends, value: sharpness(bends) }))
    .sort((a, b) => b.value - a.value)
    .slice(0, 6);
  for (const one of ranked) {
    for (let size = 4; size >= 0.5; size /= 2) {
      for (let better = true, turns = 0; better && turns < 12; turns += 1) {
        better = false;
        for (let n = 0; n < BENDS.length; n += 1) {
          for (const by of [size, -size]) {
            const bends = one.bends.with(n, one.bends[n] + by);
            const value = sharpness(bends);
            if (value > one.value) {
              Object.assign(one, { bends, value });
              better = true;
            }
          }
        }
      }
    }
  }
  const { bends, value } = ranked.reduce((a, b) => (b.value > a.value ? b : a));
  if (value < start * 1.1) return canvas;

  const from = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height);
  const to = canvas.getContext('2d').createImageData(canvas.width, canvas.height);
  const stride = canvas.width * 4;
  for (let x = 0; x < canvas.width; x += 1) {
    const across = (2 * x) / canvas.width - 1;
    for (let y = 0; y < canvas.height; y += 1) {
      const down = (2 * y) / canvas.height - 1;
      let move = 0;
      for (let n = 0; n < bends.length; n += 1) move += bends[n] * BENDS[n](across, down);
      const at = Math.min(canvas.height - 2, Math.max(0, y + move / scale));
      const top = Math.floor(at);
      const share = at - top;
      const i = top * stride + x * 4;
      const o = y * stride + x * 4;
      for (let c = 0; c < 4; c += 1)
        to.data[o + c] = from.data[i + c] * (1 - share) + from.data[i + stride + c] * share;
    }
  }
  const straight = blank(canvas.width, canvas.height);
  straight.getContext('2d').putImageData(to, 0, 0);
  return straight;
}

// ---------- Reading ----------

async function readLines(canvas, mode) {
  const worker = await getWorker();
  await worker.setParameters({ tessedit_pageseg_mode: mode });
  const { data } = await worker.recognize(canvas, { rotateAuto: true }, { blocks: true });
  return (data.blocks ?? [])
    .flatMap((b) => b.paragraphs)
    .flatMap((p) => p.lines)
    .map((l) => ({ text: l.text, confidence: l.confidence, height: l.bbox.y1 - l.bbox.y0 }));
}

const lettersOf = (lines) => lines.reduce((s, l) => s + (l.text.match(/\p{L}/gu)?.length ?? 0), 0);
// How much of a reading makes sense. A page on its side gives almost nothing.
const sense = (lines) => lettersOf(lines.filter((l) => l.confidence >= 75));

// Returns the image read in several ways, each as a list of lines.
export async function readImage(file) {
  const image = await createImageBitmap(file);
  let page;
  try {
    page = draw(image, 1);
  } finally {
    image.close();
  }
  const photo = isPhoto(page);
  if (photo) {
    const corners = findPaper(page);
    if (corners) page = flatten(page, corners);
  }
  const fit = (canvas) =>
    Math.min(
      2200 / Math.max(canvas.width, canvas.height),
      Math.max(1, 1000 / Math.min(canvas.width, canvas.height)),
    );
  page = draw(page, fit(page));

  const look = ({ around, mode }, source, height) =>
    readLines(around ? even(draw(source, 1), height * around) : source, mode);
  const taken = page;
  const attempt = async (quarters) => {
    const turned = photo ? straighten(turn(taken, quarters)) : taken;
    return { turned, lines: await look(LOOKS[1], turned, 40) };
  };
  const clear = ({ lines }) => sense(lines) >= Math.max(40, lettersOf(lines) * 0.6);
  let best = await attempt(0);
  for (const quarters of photo ? [3, 1, 2] : []) {
    if (clear(best)) break;
    const other = await attempt(quarters);
    if (sense(other.lines) > sense(best.lines)) best = other;
  }
  page = best.turned;
  const draft = best.lines;
  const heights = draft
    .filter((l) => l.confidence >= 60)
    .map((l) => l.height)
    .sort((a, b) => a - b);
  const typical = heights[Math.floor(heights.length / 2)] ?? LINE_HEIGHT;
  const sized = draw(page, Math.min(2.5, Math.max(0.5, LINE_HEIGHT / typical)));
  const readings = [];
  for (const way of LOOKS) readings.push(await look(way, sized, LINE_HEIGHT));
  return [...readings, draft];
}
