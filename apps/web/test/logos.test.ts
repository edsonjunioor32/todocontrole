import { render } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import Logo from '../src/components/Logo.svelte';
import * as logos from '../src/lib/logos.ts';
import { cardBrandMark, institutionMark } from '../src/lib/logos.ts';

describe('logos', () => {
  it('mapeia banco conhecido para monograma e cor locais', () => {
    expect(institutionMark('Nubank Roxinho')).toMatchObject({
      key: 'nubank',
      monogram: 'Nu',
      bg: '#820ad1',
      fg: '#ffffff',
    });
    expect(institutionMark('Itaú Personnalité')).toMatchObject({
      key: 'itau',
      monogram: 'it',
      bg: '#ec7000',
      fg: '#003399',
    });
    expect(cardBrandMark('Visa')).toMatchObject({ key: 'visa', monogram: 'VISA' });
  });

  it('usa iniciais para banco desconhecido', () => {
    expect(institutionMark('Carteira Pessoal', '#123456')).toMatchObject({
      key: 'generic',
      monogram: 'CP',
      bg: '#123456',
    });
    expect(institutionMark('dinheiro')).toMatchObject({ monogram: 'DI', bg: '#475569' });
  });

  it('não expõe URL de logo de terceiros', () => {
    expect('debounceLogoUrl' in logos).toBe(false);
  });

  it('não renderiza <img> externo', () => {
    const { container } = render(Logo, { props: { name: 'Nubank', brand: 'Mastercard' } });
    expect(container.querySelectorAll('img')).toHaveLength(0);
    expect(container.textContent).toContain('Nu');
    expect(container.textContent).toContain('MC');
    expect(container.innerHTML).not.toMatch(/https?:\/\//);
  });
});
