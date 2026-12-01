import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Api } from '../src/lib/api.ts';
import { readPdfText } from '../src/lib/files.ts';
import type { StatementImportResult } from '../src/lib/types.ts';
import StatementImport from '../src/routes/data/StatementImport.svelte';
import { refs } from './fixtures.ts';

vi.mock(import('../src/lib/files.ts'), async (importOriginal) => ({
  ...(await importOriginal()),
  readPdfText: vi.fn(),
}));

const OFX = '<OFX><STMTTRN><DTPOSTED>20261105<TRNAMT>-50.00<FITID>1<MEMO>Padaria</STMTTRN></OFX>';

const result = (dryRun: boolean): StatementImportResult => ({
  dryRun,
  total: 2,
  toImport: 1,
  duplicates: 1,
  created: dryRun ? 0 : 1,
  errors: [],
  rows: [
    {
      date: '2026-11-05',
      description: 'Padaria',
      amountCents: 5000,
      type: 'expense',
      duplicate: false,
      reason: null,
    },
    {
      date: '2026-11-06',
      description: 'Mercado',
      amountCents: 9000,
      type: 'expense',
      duplicate: true,
      reason: 'fitid',
    },
  ],
});

describe('Importação de extrato', () => {
  it('pré-visualiza com dryRun, mostra duplicados e só grava ao confirmar', async () => {
    const user = userEvent.setup();
    const statement = vi
      .fn()
      .mockResolvedValueOnce(result(true))
      .mockResolvedValueOnce(result(false));
    const api = { imports: { statement } } as unknown as Api;
    render(StatementImport, { api, refs });

    await user.upload(
      screen.getByLabelText(/Arquivo do extrato/),
      new File([OFX], 'extrato.ofx', { type: 'application/x-ofx' }),
    );
    await user.selectOptions(screen.getByLabelText('Destino'), 'card:card1');
    await user.click(screen.getByRole('button', { name: 'Pré-visualizar' }));

    expect(statement).toHaveBeenCalledTimes(1);
    expect(statement.mock.calls[0]![0]).toMatchObject({
      content: OFX,
      format: 'ofx',
      cardId: 'card1',
      accountId: null,
      dryRun: true,
    });
    expect(await screen.findByText(/1 duplicado\(s\) ignorado\(s\)/)).toBeInTheDocument();
    expect(screen.getByText('Duplicado')).toBeInTheDocument();
    expect(screen.getByText('Novo')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Confirmar importação de 1' }));
    expect(statement).toHaveBeenCalledTimes(2);
    expect(statement.mock.calls[1]![0]).toMatchObject({ cardId: 'card1', dryRun: false });
    expect(await screen.findByRole('status')).toHaveTextContent('1 lançamento(s) importado(s)');
  });

  it('exige arquivo e destino antes de pré-visualizar', async () => {
    const user = userEvent.setup();
    const statement = vi.fn();
    render(StatementImport, { api: { imports: { statement } } as unknown as Api, refs });
    await user.click(screen.getByRole('button', { name: 'Pré-visualizar' }));
    expect(screen.getByRole('alert')).toHaveTextContent(/Escolha um arquivo/);
    expect(statement).not.toHaveBeenCalled();
  });

  it.each(['destino', 'sinal', 'categoria'] as const)(
    'exige nova prévia quando muda %s e confirma os parâmetros revisados',
    async (option) => {
      const user = userEvent.setup();
      const statement = vi
        .fn()
        .mockResolvedValueOnce(result(true))
        .mockResolvedValueOnce(result(true))
        .mockResolvedValueOnce(result(false));
      render(StatementImport, { api: { imports: { statement } } as unknown as Api, refs });
      await user.upload(
        screen.getByLabelText(/Arquivo do extrato/),
        new File([OFX], 'extrato.ofx'),
      );
      await user.selectOptions(screen.getByLabelText('Destino'), 'card:card1');
      const previewButton = screen.getByRole('button', { name: 'Pré-visualizar' });
      await user.click(previewButton);
      const confirm = { name: 'Confirmar importação de 1' };
      expect(await screen.findByRole('button', confirm)).toBeEnabled();

      if (option === 'destino') {
        await user.selectOptions(screen.getByLabelText('Destino'), 'account:acc1');
      } else if (option === 'sinal') {
        await user.click(screen.getByRole('checkbox', { name: /Inverter sinais/ }));
      } else {
        await user.selectOptions(screen.getByLabelText(/Categoria padrão/), 'cat1');
      }

      expect(screen.queryByRole('button', confirm)).not.toBeInTheDocument();
      expect(statement).toHaveBeenCalledTimes(1);
      await user.click(previewButton);
      await user.click(await screen.findByRole('button', confirm));
      const [original, revised, committed] = statement.mock.calls.map(([input]) => input);
      expect(revised).toEqual({
        ...original,
        ...(option === 'destino' ? { accountId: 'acc1', cardId: null } : {}),
        ...(option === 'sinal' ? { invertSign: true } : {}),
        ...(option === 'categoria' ? { categoryId: 'cat1' } : {}),
        dryRun: true,
      });
      expect(committed).toEqual({ ...revised, dryRun: false });
    },
  );

  it('distingue o remanejamento Ourocard de uma nova inclusão', async () => {
    const user = userEvent.setup();
    vi.mocked(readPdfText).mockResolvedValueOnce('Texto Ourocard');
    const preview = {
      ...result(true),
      referenceMonth: '2026-12',
      rows: result(true).rows.map((row, index) =>
        index === 0 ? { ...row, reason: 'invoice' } : row,
      ),
    };
    const statement = vi
      .fn()
      .mockResolvedValueOnce(preview)
      .mockResolvedValueOnce({ ...preview, dryRun: false, created: 0, corrected: 1 });
    render(StatementImport, { api: { imports: { statement } } as unknown as Api, refs });
    await user.upload(screen.getByLabelText(/Arquivo do extrato/), new File(['pdf'], 'fatura.pdf'));
    await user.selectOptions(screen.getByLabelText('Destino'), 'card:card1');
    await user.click(screen.getByRole('button', { name: 'Pré-visualizar' }));

    expect(await screen.findByText('Remanejar para a fatura')).toBeInTheDocument();
    expect(screen.getByText('0 novos')).toBeInTheDocument();
    expect(screen.getByText(/1 a remanejar/)).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Confirmar importação de 1' }));
    expect(await screen.findByRole('status')).toHaveTextContent('1 lançamento(s) remanejado(s)');
  });
});
