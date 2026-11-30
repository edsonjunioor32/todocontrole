import { describe, expect, it } from 'vitest';
import { parseOurocardStatement, parseStatement, verifyOurocardTotal } from '../src/statement.ts';

const doc = (
  body: string,
  opts: {
    closing?: string | null;
    due?: string | null;
    total?: string | null;
    previous?: string | null;
  } = {},
) => {
  const closing = opts.closing === undefined ? '05/11/2026' : opts.closing;
  const due = opts.due === undefined ? '15/11/2026' : opts.due;
  return [
    'Ourocard Visa',
    due !== null ? `Vencimento ${due}` : '',
    opts.previous !== null && opts.previous !== undefined
      ? `Saldo fatura anterior R$ ${opts.previous}`
      : '',
    closing !== null ? `Fatura fechada em ${closing}` : '',
    'Lançamentos nesta fatura',
    body,
    opts.total !== null && opts.total !== undefined ? `Total da Fatura R$ ${opts.total}` : '',
  ].join('\n');
};

describe('Ourocard: datas', () => {
  it('virada de ano: fechamento em janeiro, compra de dezembro vai para o ano anterior', () => {
    const r = parseOurocardStatement(
      doc('28/12 LOJA A BR R$ 10,00', { closing: '05/01/2027', due: '15/01/2027' }),
    );
    expect(r.rows[0]?.date).toBe('2026-12-28');
    expect(r.referenceMonth).toBe('2027-01');
  });

  it('parcela estima o ano pela data de fechamento menos (n-1) meses', () => {
    const r = parseOurocardStatement(doc('20/10 LOJA B PARC 13/18 BR R$ 50,00'));
    expect(r.rows[0]).toMatchObject({
      date: '2025-10-20',
      installmentNumber: 13,
      installmentCount: 18,
    });
  });

  it('parcela "PARC 02/10" com zero à esquerda', () => {
    const r = parseOurocardStatement(doc('20/10 LOJA C PARC 02/10 BR R$ 30,00'));
    expect(r.rows[0]).toMatchObject({
      date: '2026-10-20',
      installmentNumber: 2,
      installmentCount: 10,
      description: 'LOJA C',
    });
  });

  it('data inválida (31/02) vira erro e não lançamento', () => {
    const r = parseOurocardStatement(doc('31/02 LOJA D BR R$ 10,00\n01/11 LOJA E BR R$ 5,00'));
    expect(r.rows).toHaveLength(1);
    expect(r.errors.some((e) => e.includes('31/02'))).toBe(true);
  });

  it('sem data de fechamento: erro e nenhum lançamento', () => {
    const r = parseOurocardStatement(doc('01/11 LOJA BR R$ 5,00', { closing: null }));
    expect(r.rows).toHaveLength(0);
    expect(r.errors).toContain('fatura Ourocard sem data de fechamento reconhecível');
  });

  it('sem vencimento: erro e sem mês de referência', () => {
    const r = parseOurocardStatement(doc('01/11 LOJA BR R$ 5,00', { due: null }));
    expect(r.referenceMonth).toBeUndefined();
    expect(r.errors).toContain('fatura Ourocard sem vencimento reconhecível');
    expect(r.rows).toHaveLength(1);
  });

  it('"Vencimento" seguido de data inválida usa a próxima data válida', () => {
    const r = parseOurocardStatement(
      doc('01/11 LOJA BR R$ 5,00', { due: '31/02/2026 15/11/2026' }),
    );
    expect(r.referenceMonth).toBe('2026-11');
  });
});

describe('Ourocard: valores', () => {
  it('crédito negativo é preservado com sinal', () => {
    const r = parseOurocardStatement(doc('02/11 ESTORNO LOJA BR R$ -12,34'));
    expect(r.rows[0]?.amountCents).toBe(-1234);
  });

  it('PGTO, PAGAMENTO e PAGTO são ignorados e somados como pagamentos', () => {
    const r = parseOurocardStatement(
      doc(
        '01/11 PGTO DEBITO BR R$ -10,00\n02/11 PAGAMENTO RECEBIDO BR R$ -20,00\n03/11 PAGTO CONTA BR R$ -30,00\n04/11 LOJA BR R$ 1,00',
      ),
    );
    expect(r.ignoredRows).toBe(3);
    expect(r.paymentsCents).toBe(-6000);
    expect(r.rows).toHaveLength(1);
  });

  it('total com milhar: R$ 1.234,56 → 123456', () => {
    const r = parseOurocardStatement(
      doc('01/11 LOJA BR R$ 1.234,56', { total: '1.234,56', previous: '0,00' }),
    );
    expect(r.expectedTotalCents).toBe(123456);
    expect(r.previousBalanceCents).toBe(0);
    expect(verifyOurocardTotal(r)).toEqual({
      expectedTotalCents: 123456,
      calculatedTotalCents: 123456,
      verifiable: true,
      matches: true,
    });
  });

  it('total divergente é marcado como divergente', () => {
    const r = parseOurocardStatement(
      doc('01/11 LOJA BR R$ 100,00', { total: '150,00', previous: '0,00' }),
    );
    expect(verifyOurocardTotal(r)).toMatchObject({ verifiable: true, matches: false });
  });

  it('pagamento diferente do saldo anterior ainda confere o total', () => {
    const r = parseOurocardStatement(
      doc('01/11 PGTO DEBITO BR R$ -300,00\n04/11 LOJA BR R$ 100,00', {
        total: '300,00',
        previous: '500,00',
      }),
    );
    expect(verifyOurocardTotal(r)).toMatchObject({
      calculatedTotalCents: 30000,
      verifiable: true,
      matches: true,
    });
  });

  it('sem saldo anterior extraível: não verificável (não divergente)', () => {
    const r = parseOurocardStatement(doc('01/11 LOJA BR R$ 100,00', { total: '150,00' }));
    expect(verifyOurocardTotal(r)).toMatchObject({ verifiable: false, matches: null });
  });

  it('sem total: não verificável', () => {
    const r = parseOurocardStatement(doc('01/11 LOJA BR R$ 100,00', { previous: '0,00' }));
    expect(verifyOurocardTotal(r)).toMatchObject({
      expectedTotalCents: null,
      verifiable: false,
      matches: null,
    });
  });
});

describe('parseStatement expõe o formato detectado', () => {
  it('detecta ourocard sem formato explícito', () => {
    expect(parseStatement(doc('01/11 LOJA BR R$ 1,00')).format).toBe('ourocard');
    expect(parseStatement('data;descricao;valor\n01/11/2026;x;-1,00').format).toBe('csv');
    expect(parseStatement('x', 'ofx').format).toBe('ofx');
  });
});

describe('Ourocard: casos de borda adicionais', () => {
  it('data com ano explícito é respeitada; ano explícito inválido vira erro', () => {
    const r = parseOurocardStatement(
      doc('10/10/2024 LOJA F BR R$ 1,00\n30/02/2024 LOJA G BR R$ 1,00'),
    );
    expect(r.rows[0]?.date).toBe('2024-10-10');
    expect(r.errors.some((e) => e.includes('30/02/2024'))).toBe(true);
  });

  it('ignora "fatura fechada em" ao buscar o vencimento e linhas de página', () => {
    const text = [
      'Ourocard',
      'Vencimento Fatura fechada em 05/11/2026 15/11/2026',
      'Lançamentos nesta fatura',
      'Página 1/2',
      'texto solto',
      '01/11 PARC 01/02 BR R$ 2,00',
    ].join('\n');
    const r = parseOurocardStatement(text);
    expect(r.referenceMonth).toBe('2026-11');
    expect(r.rows).toHaveLength(1);
    expect(r.rows[0]?.description).toBe('PARC 01/02');
  });

  it('sem lançamentos reconhecidos gera erro', () => {
    expect(parseOurocardStatement(doc('nada')).errors).toContain(
      'nenhum lançamento Ourocard reconhecido',
    );
  });
});

describe('OFX e CSV: bordas', () => {
  it('OFX sem data/valor é erro; sem MEMO/NAME usa descrição padrão; decodifica entidades', () => {
    const ofx = `<OFX><STMTTRN><DTPOSTED>20261301<TRNAMT>-1.00</STMTTRN>
<STMTTRN><DTPOSTED>20261101<TRNAMT>abc</STMTTRN>
<STMTTRN><DTPOSTED>20261102<TRNAMT>-2.00</STMTTRN>
<STMTTRN><DTPOSTED>20261103<TRNAMT>-3.00<MEMO>A &amp; B &foo;</STMTTRN>
<STMTTRN><TRNAMT>-3.00</STMTTRN></OFX>`;
    const r = parseStatement(ofx);
    expect(r.rows.map((x) => x.description)).toEqual(['Lançamento importado', 'A & B &foo;']);
    expect(r.errors.length).toBeGreaterThanOrEqual(3);
  });

  it('CSV sem colunas reconhecíveis e com débito/crédito separados', () => {
    expect(parseStatement('foo;bar\n1;2', 'csv').errors.length).toBeGreaterThan(0);
    const r = parseStatement(
      'data;débito;crédito\n01/11/2026;10,00;\n02/11/2026;;5,00\n31/02/2026;1,00;',
      'csv',
    );
    expect(r.rows.map((x) => x.amountCents)).toEqual([-1000, 500]);
    expect(r.rows[0]?.description).toBe('Lançamento importado');
    expect(r.errors.length).toBe(1);
  });
});

describe('Ourocard: rótulo sem data na janela', () => {
  it('continua procurando o rótulo seguinte quando a primeira ocorrência não tem data', () => {
    const text = [
      'Ourocard Visa',
      'Vencimento: consulte abaixo',
      'x'.repeat(600),
      'Vencimento 15/11/2026',
      'Fatura fechada em 05/11/2026',
      'Lançamentos nesta fatura',
      '01/11 LOJA BR R$ 5,00',
    ].join('\n');
    const r = parseOurocardStatement(text);
    expect(r.referenceMonth).toBe('2026-11');
  });
});
