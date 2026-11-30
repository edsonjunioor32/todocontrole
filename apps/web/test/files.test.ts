import { afterEach, describe, expect, it, vi } from 'vitest';
import { groupPdfItemsIntoLines, guessStatementFormat, MAX_PDF_BYTES } from '../src/lib/files.ts';

const item = (str: string, x: number, y: number) => ({ str, transform: [1, 0, 0, 1, x, y] });

describe('guessStatementFormat', () => {
  it('detecta formato pela extensão', () => {
    expect(guessStatementFormat('FATURA.PDF')).toBe('ourocard');
    expect(guessStatementFormat('extrato.ofx')).toBe('ofx');
    expect(guessStatementFormat('extrato.csv')).toBe('csv');
  });
  it('sem extensão retorna o padrão (undefined)', () => {
    expect(guessStatementFormat('extrato')).toBeUndefined();
  });
});

describe('groupPdfItemsIntoLines', () => {
  it('agrupa itens com mesmo y e ordena por x, linhas de cima para baixo', () => {
    const lines = groupPdfItemsIntoLines([
      item('12,50', 300, 700),
      item('MERCADO', 50, 700.8),
      item('01/02', 10, 701),
      item('TOTAL', 10, 650),
      item('   ', 5, 650),
      { foo: 'bar' },
      item('X', Number.NaN, 600),
    ]);
    expect(lines).toEqual(['01/02 MERCADO 12,50', 'TOTAL']);
  });
});

describe('readPdfText', () => {
  afterEach(() => {
    vi.doUnmock('pdfjs-dist/legacy/build/pdf.mjs');
    vi.resetModules();
  });

  it('recusa arquivo maior que 10 MB antes de ler o conteúdo', async () => {
    const { readPdfText } = await import('../src/lib/files.ts');
    const arrayBuffer = vi.fn();
    const big = { size: MAX_PDF_BYTES + 1, arrayBuffer } as unknown as Blob;
    await expect(readPdfText(big)).rejects.toThrow(/10 MB/);
    expect(arrayBuffer).not.toHaveBeenCalled();
  });

  it('falha ao carregar pdf.js zera o cache e permite nova tentativa', async () => {
    let attempt = 0;
    const taskDestroy = vi.fn(async () => undefined);
    const getDocument = vi.fn(() => ({
      promise: Promise.resolve({
        numPages: 60,
        getPage: async () => ({ getTextContent: async () => ({ items: [item('linha', 0, 10)] }) }),
      }),
      destroy: taskDestroy,
    }));
    vi.doMock('pdfjs-dist/legacy/build/pdf.mjs', () => {
      attempt += 1;
      if (attempt === 1) throw new Error('chunk falhou');
      return { GlobalWorkerOptions: {}, getDocument };
    });
    const { readPdfText } = await import('../src/lib/files.ts');
    const file = { size: 8, arrayBuffer: async () => new ArrayBuffer(8) } as unknown as Blob;
    await expect(readPdfText(file)).rejects.toThrow();
    const text = await readPdfText(file);
    expect(text.split('\n\n')).toHaveLength(50);
    expect(getDocument).toHaveBeenCalledWith(
      expect.objectContaining({ disableFontFace: true, enableXfa: false, stopAtErrors: true }),
    );
    expect(taskDestroy).toHaveBeenCalledTimes(1);
  });
});
