import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Api } from '../src/lib/api.ts';
import type { StatementImportResult } from '../src/lib/types.ts';
import StatementImport from '../src/routes/data/StatementImport.svelte';
import { refs } from './fixtures.ts';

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
      screen.getByLabelText('Arquivo do extrato'),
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
    expect(screen.getByRole('alert')).toHaveTextContent('Escolha um arquivo');
    expect(statement).not.toHaveBeenCalled();
  });
});
