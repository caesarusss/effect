// everything/can/be/pixelated — lightweight, category-free region selection.
// No object-recognition model, external library, CDN, or network request is used.

const canvas = document.getElementById('photoCanvas');
const ctx = canvas.getContext('2d', { willReadFrequently: true });
const fileInput = document.getElementById('fileInput');
const wrap = document.getElementById('canvasWrap');
const empty = document.getElementById('emptyState');
const detectBtn = document.getElementById('detectBtn');
const downloadBtn = document.getElementById('downloadBtn');
const statusEl = { textContent: '' };

const palette = ['#000000', '#ffffff'];
let image = null;
let regionMask = null;
let selecting = false;
let strokeColor = '#000000';
let fillColor = '#ffffff';
let strokeWidth = 2;
let pixelSize = 16;

function makeSwatches() {
  document.querySelectorAll('.swatches').forEach(group => {
    const target = group.dataset.target;
    palette.forEach((color, index) => {
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'swatch' + ((target === 'stroke' && index === 0) || (target === 'fill' && index === 1) ? ' active' : '');
      button.style.background = color;
      button.title = color === '#000000' ? 'black' : 'white';
      button.setAttribute('aria-label', `${target} ${color === '#000000' ? 'black' : 'white'}`);
      button.addEventListener('click', () => {
        group.querySelectorAll('.swatch').forEach(item => item.classList.remove('active'));
        button.classList.add('active');
        if (target === 'stroke') strokeColor = color;
        else fillColor = color;
        render();
      });
      group.append(button);
    });

    const customWrap = document.createElement('label');
    customWrap.className = 'custom-color-wrap';
    customWrap.title = 'choose a custom color';
    customWrap.setAttribute('aria-label', `${target} custom color`);
    const customButton = document.createElement('span');
    customButton.className = 'swatch custom-swatch';
    customButton.setAttribute('aria-hidden', 'true');
    const picker = document.createElement('input');
    picker.type = 'color';
    picker.value = target === 'stroke' ? strokeColor : fillColor;
    picker.className = 'native-color-picker';
    picker.setAttribute('aria-label', `choose ${target} color`);
    picker.addEventListener('input', () => {
      group.querySelectorAll('.swatch').forEach(item => item.classList.remove('active'));
      customButton.classList.add('active');
      customButton.style.background = picker.value;
      if (target === 'stroke') strokeColor = picker.value;
      else fillColor = picker.value;
      render();
    });
    customWrap.append(customButton, picker);
    group.append(customWrap);
  });
}
makeSwatches();

document.getElementById('strokeWidth').addEventListener('input', event => {
  strokeWidth = Number(event.target.value);
  render();
});
document.getElementById('pixelSize').addEventListener('input', event => {
  pixelSize = Number(event.target.value);
  render();
});

function setSelecting(value) {
  selecting = value;
  wrap.classList.toggle('selecting-region', value);
  detectBtn.textContent = value ? 'click an area' : (regionMask ? 'select another area' : 'select region');
  statusEl.textContent = value ? 'click inside the area you want to pixelate' : (regionMask ? 'region selected' : 'ready');
}

function loadFile(file) {
  if (!file || !file.type || !file.type.startsWith('image/')) {
    statusEl.textContent = 'please choose an image file';
    return;
  }
  const url = URL.createObjectURL(file);
  const img = new Image();
  img.onload = () => {
    image = img;
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    regionMask = null;
    setSelecting(false);
    wrap.classList.add('has-image');
    empty.style.display = 'none';
    detectBtn.disabled = false;
    downloadBtn.disabled = false;
    detectBtn.textContent = 'select region';
    statusEl.textContent = 'ready — choose an area';
    render();
    URL.revokeObjectURL(url);
  };
  img.onerror = () => {
    statusEl.textContent = 'could not open this image';
    URL.revokeObjectURL(url);
  };
  img.src = url;
}

fileInput.addEventListener('change', event => {
  const file = event.target.files && event.target.files[0];
  if (file) loadFile(file);
  event.target.value = '';
});
wrap.addEventListener('dragover', event => {
  event.preventDefault();
  wrap.style.outline = '2px solid #111';
});
wrap.addEventListener('dragleave', () => { wrap.style.outline = ''; });
wrap.addEventListener('drop', event => {
  event.preventDefault();
  wrap.style.outline = '';
  const file = event.dataTransfer && event.dataTransfer.files && event.dataTransfer.files[0];
  if (file) loadFile(file);
});

// Convert sRGB to CIE Lab so region growth follows perceived color difference
// more reliably than comparing raw RGB channel values.
function rgbToLab(r, g, b) {
  const linear = value => {
    value /= 255;
    return value <= 0.04045 ? value / 12.92 : Math.pow((value + 0.055) / 1.055, 2.4);
  };
  r = linear(r); g = linear(g); b = linear(b);
  let x = (r * 0.4124564 + g * 0.3575761 + b * 0.1804375) / 0.95047;
  let y = (r * 0.2126729 + g * 0.7151522 + b * 0.0721750);
  let z = (r * 0.0193339 + g * 0.1191920 + b * 0.9503041) / 1.08883;
  const f = value => value > 0.0088564517 ? Math.cbrt(value) : 7.787037 * value + 16 / 116;
  x = f(x); y = f(y); z = f(z);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}
function labDistance(a, b) {
  const dl = a[0] - b[0], da = a[1] - b[1], db = a[2] - b[2];
  return Math.sqrt(dl * dl + da * da + db * db);
}

// Region growing starts where the user clicks and follows nearby pixels with
// similar color. It does not try to identify what the content depicts.
function findConnectedRegion(seedX, seedY) {
  const maxSide = 560;
  const scale = Math.min(1, maxSide / Math.max(image.naturalWidth, image.naturalHeight));
  const width = Math.max(1, Math.round(image.naturalWidth * scale));
  const height = Math.max(1, Math.round(image.naturalHeight * scale));
  const sampleCanvas = document.createElement('canvas');
  sampleCanvas.width = width;
  sampleCanvas.height = height;
  const sampleCtx = sampleCanvas.getContext('2d', { willReadFrequently: true });
  sampleCtx.drawImage(image, 0, 0, width, height);
  const pixels = sampleCtx.getImageData(0, 0, width, height).data;
  const total = width * height;
  const labs = new Float32Array(total * 3);
  for (let i = 0; i < total; i++) {
    const lab = rgbToLab(pixels[i * 4], pixels[i * 4 + 1], pixels[i * 4 + 2]);
    labs[i * 3] = lab[0]; labs[i * 3 + 1] = lab[1]; labs[i * 3 + 2] = lab[2];
  }
  const sx = Math.max(0, Math.min(width - 1, Math.round(seedX * scale)));
  const sy = Math.max(0, Math.min(height - 1, Math.round(seedY * scale)));
  const seedIndex = sy * width + sx;
  const seedLab = [labs[seedIndex * 3], labs[seedIndex * 3 + 1], labs[seedIndex * 3 + 2]];

  // Two limits prevent the selection from wandering across gradual color shifts:
  // a seed-color limit and a stricter neighbor-to-neighbor edge limit.
  const seedTolerance = 31;
  const edgeTolerance = 17;
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);
  let head = 0, tail = 0;
  const mask = new Uint8Array(total);
  queue[tail++] = seedIndex;
  visited[seedIndex] = 1;
  while (head < tail) {
    const index = queue[head++];
    const base = index * 3;
    const currentLab = [labs[base], labs[base + 1], labs[base + 2]];
    if (labDistance(currentLab, seedLab) > seedTolerance) continue;
    mask[index] = 255;
    const x = index % width;
    const neighbors = [];
    if (x > 0) neighbors.push(index - 1);
    if (x < width - 1) neighbors.push(index + 1);
    if (index >= width) neighbors.push(index - width);
    if (index < total - width) neighbors.push(index + width);
    for (const next of neighbors) {
      if (visited[next]) continue;
      visited[next] = 1;
      const n = next * 3;
      const nextLab = [labs[n], labs[n + 1], labs[n + 2]];
      if (labDistance(nextLab, currentLab) <= edgeTolerance && labDistance(nextLab, seedLab) <= seedTolerance) {
        queue[tail++] = next;
      }
    }
  }

  let count = 0;
  for (let i = 0; i < mask.length; i++) if (mask[i]) count++;
  // If a click lands on a very detailed/noisy area, allow a little more local
  // variation. Still keep the selection bounded to the seed's color family.
  if (count < total * 0.0008) {
    const relaxedEdge = 23;
    mask.fill(0); visited.fill(0); head = 0; tail = 0;
    queue[tail++] = seedIndex; visited[seedIndex] = 1;
    while (head < tail) {
      const index = queue[head++], base = index * 3;
      const currentLab = [labs[base], labs[base + 1], labs[base + 2]];
      if (labDistance(currentLab, seedLab) > 37) continue;
      mask[index] = 255;
      const x = index % width;
      const neighbors = [];
      if (x > 0) neighbors.push(index - 1);
      if (x < width - 1) neighbors.push(index + 1);
      if (index >= width) neighbors.push(index - width);
      if (index < total - width) neighbors.push(index + width);
      for (const next of neighbors) {
        if (visited[next]) continue;
        visited[next] = 1;
        const n = next * 3;
        const nextLab = [labs[n], labs[n + 1], labs[n + 2]];
        if (labDistance(nextLab, currentLab) <= relaxedEdge && labDistance(nextLab, seedLab) <= 37) queue[tail++] = next;
      }
    }
  }
  return { data: mask, width, height, channels: 1 };
}

function canvasPoint(event) {
  const rect = canvas.getBoundingClientRect();
  // The canvas is styled with object-fit:contain; account for the letterboxed area.
  const scale = Math.min(rect.width / canvas.width, rect.height / canvas.height);
  const drawnWidth = canvas.width * scale;
  const drawnHeight = canvas.height * scale;
  const offsetX = (rect.width - drawnWidth) / 2;
  const offsetY = (rect.height - drawnHeight) / 2;
  const x = (event.clientX - rect.left - offsetX) / scale;
  const y = (event.clientY - rect.top - offsetY) / scale;
  if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) return null;
  return { x, y };
}

canvas.addEventListener('click', event => {
  if (!selecting || !image) return;
  const point = canvasPoint(event);
  if (!point) return;
  statusEl.textContent = 'finding the region…';
  // Defer the CPU work a frame so the status can update before processing.
  requestAnimationFrame(() => {
    try {
      regionMask = findConnectedRegion(point.x, point.y);
      setSelecting(false);
      render();
      statusEl.textContent = 'region selected · adjust fill, stroke and pixel size';
    } catch (error) {
      console.error(error);
      statusEl.textContent = 'could not select this area — try another point';
      setSelecting(false);
    }
  });
});

detectBtn.addEventListener('click', () => {
  if (!image) return;
  setSelecting(!selecting);
  if (selecting) statusEl.textContent = 'click inside the area you want to pixelate';
});


function maskSample(mask, x, y) {
  const mx = Math.min(mask.width - 1, Math.max(0, Math.floor(x * mask.width / canvas.width)));
  const my = Math.min(mask.height - 1, Math.max(0, Math.floor(y * mask.height / canvas.height)));
  return mask.data[my * mask.width + mx] > 127;
}

function drawSilhouette(mask) {
  const step = Math.max(2, Math.round(pixelSize));
  const columns = Math.ceil(canvas.width / step);
  const rows = Math.ceil(canvas.height / step);
  const cells = new Uint8Array(columns * rows);
  for (let row = 0; row < rows; row++) {
    for (let column = 0; column < columns; column++) {
      const left = column * step, top = row * step;
      const right = Math.min(canvas.width, left + step), bottom = Math.min(canvas.height, top + step);
      const samples = [
        [(left + right) / 2, (top + bottom) / 2],
        [left + (right - left) * .25, top + (bottom - top) * .25],
        [left + (right - left) * .75, top + (bottom - top) * .25],
        [left + (right - left) * .25, top + (bottom - top) * .75],
        [left + (right - left) * .75, top + (bottom - top) * .75]
      ];
      let votes = 0;
      for (const [x, y] of samples) if (maskSample(mask, x, y)) votes++;
      if (votes >= 3) cells[row * columns + column] = 1;
    }
  }
  ctx.save();
  ctx.fillStyle = fillColor;
  for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
    if (!cells[row * columns + column]) continue;
    const x = column * step, y = row * step;
    ctx.fillRect(x, y, Math.min(step, canvas.width - x), Math.min(step, canvas.height - y));
  }
  if (strokeWidth > 0) {
    ctx.beginPath();
    for (let row = 0; row < rows; row++) for (let column = 0; column < columns; column++) {
      if (!cells[row * columns + column]) continue;
      const x = column * step, y = row * step;
      const right = Math.min(canvas.width, x + step), bottom = Math.min(canvas.height, y + step);
      const at = (r, c) => r >= 0 && r < rows && c >= 0 && c < columns && cells[r * columns + c] === 1;
      if (!at(row - 1, column)) { ctx.moveTo(x, y); ctx.lineTo(right, y); }
      if (!at(row, column + 1)) { ctx.moveTo(right, y); ctx.lineTo(right, bottom); }
      if (!at(row + 1, column)) { ctx.moveTo(right, bottom); ctx.lineTo(x, bottom); }
      if (!at(row, column - 1)) { ctx.moveTo(x, bottom); ctx.lineTo(x, y); }
    }
    ctx.strokeStyle = strokeColor;
    ctx.lineWidth = strokeWidth;
    ctx.lineJoin = 'miter';
    ctx.lineCap = 'square';
    ctx.stroke();
  }
  ctx.restore();
}

function render() {
  if (!image) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(image, 0, 0);
  if (regionMask) drawSilhouette(regionMask);
}

downloadBtn.addEventListener('click', () => {
  if (!image) return;
  const link = document.createElement('a');
  link.download = 'everything-can-be-pixelated.png';
  link.href = canvas.toDataURL('image/png');
  link.click();
});

const editorPage = document.getElementById('editorPage');
const examplesPage = document.getElementById('examplesPage');
const aboutLink = document.getElementById('aboutLink');
const homeLink = document.getElementById('homeLink');
function showPage(page) {
  const onExamples = page === 'examples';
  editorPage.hidden = onExamples;
  examplesPage.hidden = !onExamples;
  document.body.classList.toggle('showing-examples', onExamples);
  if (onExamples) setSelecting(false);
}
aboutLink.addEventListener('click', event => {
  event.preventDefault();
  const showingExamples = !examplesPage.hidden;
  showPage(showingExamples ? 'editor' : 'examples');
  aboutLink.href = showingExamples ? '#examples' : '#editor';
  aboutLink.setAttribute('aria-label', showingExamples ? 'Open examples and author' : 'Back to editor');
});
homeLink.addEventListener('click', event => {
  event.preventDefault();
  showPage('editor');
});
