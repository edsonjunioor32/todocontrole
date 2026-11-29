import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import type { Api } from '../src/lib/api.ts';
import BackupPanel from '../src/routes/data/BackupPanel.svelte';
import DangerZone from '../src/routes/data/DangerZone.svelte';

describe('confirmação por digitação nas ações destrutivas', () => {
  it('excluir tudo só libera com "EXCLUIR TUDO" exato', async () => {
    const user = userEvent.setup();
    const deleteAll = vi.fn().mockResolvedValue({ deleted: 7 });
    render(DangerZone, { api: { transactions: { deleteAll } } as unknown as Api });

    const button = screen.getByRole('button', { name: 'Excluir todos os lançamentos' });
    const input = screen.getByLabelText(/Para confirmar, digite/);
    expect(button).toBeDisabled();

    await user.type(input, 'excluir tudo');
    expect(button).toBeDisabled();
    expect(input).toHaveAttribute('aria-invalid', 'true');

    await user.clear(input);
    await user.type(input, 'EXCLUIR TUDO');
    expect(button).toBeEnabled();
    await user.click(button);
    expect(deleteAll).toHaveBeenCalledWith('EXCLUIR TUDO');
    expect(await screen.findByRole('status')).toHaveTextContent('7 lançamento(s) excluído(s).');
  });

  it('restaurar em modo substituir exige "SUBSTITUIR TUDO"', async () => {
    const user = userEvent.setup();
    const backup = vi
      .fn()
      .mockResolvedValue({ mode: 'replace', inserted: { accounts: 2, transactions: 5 } });
    render(BackupPanel, { api: { imports: { backup } } as unknown as Api });

    const content = JSON.stringify({ app: 'todocontrole', version: 1, data: {} });
    await user.upload(
      screen.getByLabelText('Arquivo de backup (.json)'),
      new File([content], 'backup.json', { type: 'application/json' }),
    );
    const restore = screen.getByRole('button', { name: 'Restaurar backup' });
    await vi.waitFor(() => expect(restore).toBeEnabled()); // mesclar não exige frase

    await user.click(screen.getByLabelText('Substituir tudo'));
    expect(restore).toBeDisabled();
    await user.type(screen.getByLabelText(/Para confirmar, digite/), 'SUBSTITUIR TUDO');
    expect(restore).toBeEnabled();
    await user.click(restore);
    expect(backup).toHaveBeenCalledWith(
      { app: 'todocontrole', version: 1, data: {} },
      'replace',
      'SUBSTITUIR TUDO',
    );
    expect(await screen.findByRole('status')).toHaveTextContent('7 registro(s)');
  });
});
