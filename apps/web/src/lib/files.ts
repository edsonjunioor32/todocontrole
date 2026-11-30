/** Dispara o download de um Blob no navegador. */
export function saveBlob(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Lê um arquivo como texto (com fallback para FileReader). */
export function readFileText(file: Blob): Promise<string> {
  if (typeof file.text === 'function') return file.text();
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result ?? ''));
    r.onerror = () => reject(new Error('Não foi possível ler o arquivo'));
    r.readAsText(file);
  });
}

export function guessStatementFormat(name: string): 'ofx' | 'csv' | 'ourocard' | undefined {
  const ext = name.toLowerCase().split('.').pop();
  if (ext === 'ofx' || ext === 'qfx') return 'ofx';
  if (ext === 'csv') return 'csv';
  if (ext === 'pdf') return 'ourocard';
  return undefined;
}

interface PdfTextItem {
  str: string;
  transform: number[];
}

interface PdfLine {
  y: number;
  items: PdfTextItem[];
}

const PDF_LINE_Y_TOLERANCE = 2.5;
type PdfJsModule = typeof import('pdfjs-dist/legacy/build/pdf.mjs');
let pdfJsPromise: Promise<PdfJsModule> | undefined;

function isPdfTextItem(item: unknown): item is PdfTextItem {
  if (!item || typeof item !== 'object') return false;
  const candidate = item as Partial<PdfTextItem>;
  return typeof candidate.str === 'string' && Array.isArray(candidate.transform);
}

async function loadPdfJs(): Promise<PdfJsModule> {
  if (!pdfJsPromise) {
    pdfJsPromise = Promise.all([
      import('pdfjs-dist/legacy/build/pdf.mjs'),
      import('pdfjs-dist/legacy/build/pdf.worker.min.mjs?url'),
    ])
      .then(([pdfjsLib, worker]) => {
        pdfjsLib.GlobalWorkerOptions.workerSrc = worker.default;
        return pdfjsLib;
      })
      .catch((error: unknown) => {
        pdfJsPromise = undefined;
        throw error;
      });
  }
  return pdfJsPromise;
}

function pageLines(items: unknown[]): string[] {
  const positionedItems = items
    .filter(isPdfTextItem)
    .filter((item) => item.str.trim())
    .map((item) => ({
      item,
      x: Number(item.transform[4]),
      y: Number(item.transform[5]),
    }))
    .filter(({ x, y }) => Number.isFinite(x) && Number.isFinite(y))
    .sort((a, b) => b.y - a.y || a.x - b.x);

  const lines: PdfLine[] = [];
  for (const positioned of positionedItems) {
    const line = lines.find(({ y }) => Math.abs(y - positioned.y) <= PDF_LINE_Y_TOLERANCE);
    if (line) {
      line.items.push(positioned.item);
      line.y = (line.y + positioned.y) / 2;
    } else {
      lines.push({ y: positioned.y, items: [positioned.item] });
    }
  }

  return lines
    .sort((a, b) => b.y - a.y)
    .map(({ items: lineItems }) =>
      lineItems
        .sort((a, b) => (a.transform[4] ?? 0) - (b.transform[4] ?? 0))
        .map((item) => item.str)
        .join(' ')
        .replace(/\s+/g, ' ')
        .trim(),
    )
    .filter(Boolean);
}

/** Extrai texto preservando linhas para o parser de faturas Ourocard. */
export async function readPdfText(file: Blob): Promise<string> {
  const pdfjsLib = await loadPdfJs();
  const data = new Uint8Array(await file.arrayBuffer());
  const loadingTask = pdfjsLib.getDocument({ data });
  let pdf: Awaited<typeof loadingTask.promise>;
  try {
    pdf = await loadingTask.promise;
  } catch (error) {
    await loadingTask.destroy();
    throw error;
  }
  try {
    const pages: string[] = [];
    for (let pageNumber = 1; pageNumber <= pdf.numPages; pageNumber += 1) {
      const page = await pdf.getPage(pageNumber);
      const content = await page.getTextContent();
      pages.push(pageLines(content.items).join('\n'));
    }
    return pages.join('\n\n');
  } finally {
    await pdf.destroy();
  }
}
