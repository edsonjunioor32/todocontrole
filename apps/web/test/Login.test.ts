import { render, screen } from '@testing-library/svelte';
import userEvent from '@testing-library/user-event';
import { describe, expect, it, vi } from 'vitest';
import Login from '../src/routes/Login.svelte';

describe('Login', () => {
  it('envia a senha e chama onlogin no sucesso', async () => {
    const login = vi.fn().mockResolvedValue(undefined);
    const onlogin = vi.fn();
    render(Login, { api: { login }, onlogin });
    await userEvent.type(screen.getByLabelText('Senha'), 'minha-senha');
    await userEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    expect(login).toHaveBeenCalledWith('minha-senha');
    expect(onlogin).toHaveBeenCalledOnce();
  });

  it('mostra o erro da API e não entra', async () => {
    const login = vi.fn().mockRejectedValue(new Error('senha inválida'));
    const onlogin = vi.fn();
    render(Login, { api: { login }, onlogin });
    await userEvent.type(screen.getByLabelText('Senha'), 'errada');
    await userEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('senha inválida');
    expect(onlogin).not.toHaveBeenCalled();
  });

  it('valida senha vazia sem chamar a API', async () => {
    const login = vi.fn();
    render(Login, { api: { login }, onlogin: vi.fn() });
    await userEvent.click(screen.getByRole('button', { name: 'Entrar' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Informe a senha');
    expect(login).not.toHaveBeenCalled();
  });
});
