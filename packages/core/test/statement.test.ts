import { describe, expect, it } from 'vitest';
import {
  detectStatementFormat,
  normalizeDescription,
  parseCSVStatement,
  parseOFX,
  parseOurocardStatement,
  parseStatement,
  statementDedupeKey,
} from '../src/statement.ts';

const OFX_SGML = `OFXHEADER:100
DATA:OFXSGML
VERSION:102

<OFX>
<BANKMSGSRSV1><STMTTRNRS><STMTRS>
<BANKTRANLIST>
<STMTTRN>
<TRNTYPE>DEBIT
<DTPOSTED>20261105120000[-3:BRT]
<TRNAMT>-123.45
<FITID>ABC1
<MEMO>Supermercado &amp; Cia
</STMTTRN>
<STMTTRN>
<TRNTYPE>CREDIT
<DTPOSTED>20261106
<TRNAMT>5000,00
<FITID>ABC2
<NAME>Salario
</STMTTRN>
</BANKTRANLIST>
</STMTRS></STMTTRNRS></BANKMSGSRSV1>
</OFX>`;

const OFX_XML = `<?xml version="1.0"?>
<OFX><CREDITCARDMSGSRSV1><CCSTMTTRNRS><CCSTMTRS><BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT</TRNTYPE><DTPOSTED>20261110</DTPOSTED><TRNAMT>-50.00</TRNAMT><FITID>X9</FITID><NAME>Uber</NAME><MEMO>Uber trip</MEMO></STMTTRN>
<STMTTRN><TRNTYPE>DEBIT</TRNTYPE><DTPOSTED>bad</DTPOSTED><TRNAMT>-1.00</TRNAMT></STMTTRN>
<STMTTRN><TRNTYPE>DEBIT</TRNTYPE><DTPOSTED>20261111</DTPOSTED><TRNAMT>abc</TRNAMT></STMTTRN>
</BANKTRANLIST></CCSTMTRS></CCSTMTTRNRS></CREDITCARDMSGSRSV1></OFX>`;

describe('parseOFX', () => {
  it('lê OFX SGML (sem fechamento de tags)', () => {
    const r = parseOFX(OFX_SGML);
    expect(r.rows).toEqual([
      { date: '2026-11-05', amountCents: -12345, description: 'Supermercado & Cia', fitId: 'ABC1' },
      { date: '2026-11-06', amountCents: 500000, description: 'Salario', fitId: 'ABC2' },
    ]);
    expect(r.errors).toEqual([]);
  });
  it('lê OFX XML e reporta linhas inválidas', () => {
    const r = parseOFX(OFX_XML);
    expect(r.rows).toEqual([
      { date: '2026-11-10', amountCents: -5000, description: 'Uber trip', fitId: 'X9' },
    ]);
    expect(r.errors).toHaveLength(2);
  });
});

describe('parseCSVStatement', () => {
  it('CSV com ; e valores pt-BR, cabeçalho em português', () => {
    const csv =
      'Data;Descrição;Valor\n05/11/2026;Padaria "Pão";-1.234,56\n06/11/2026;Pix recebido;100,00\n\n';
    const r = parseCSVStatement(csv);
    expect(r.rows).toEqual([
      { date: '2026-11-05', amountCents: -123456, description: 'Padaria "Pão"' },
      { date: '2026-11-06', amountCents: 10000, description: 'Pix recebido' },
    ]);
  });
  it('CSV com , aspas e datas ISO; colunas débito/crédito', () => {
    const csv =
      'date,description,debit,credit\n2026-11-01,"Loja, centro",10.50,\n2026-11-02,Estorno,,3.00\nxx,ruim,1,\n2026-11-03,sem valor,,\n';
    const r = parseCSVStatement(csv);
    expect(r.rows).toEqual([
      { date: '2026-11-01', amountCents: -1050, description: 'Loja, centro' },
      { date: '2026-11-02', amountCents: 300, description: 'Estorno' },
    ]);
    expect(r.errors).toHaveLength(2);
  });
  it('sem cabeçalho reconhecível retorna erro', () => {
    const r = parseCSVStatement('a;b\n1;2');
    expect(r.rows).toEqual([]);
    expect(r.errors[0]).toMatch(/cabeçalho/);
    expect(parseCSVStatement('').errors[0]).toMatch(/vazio/);
  });
  it('aceita aspas escapadas e data dd/mm/aa', () => {
    const r = parseCSVStatement('data;historico;valor\n01/02/26;"Diz ""oi""";R$ 2,00');
    expect(r.rows).toEqual([{ date: '2026-02-01', amountCents: 200, description: 'Diz "oi"' }]);
  });
});

describe('formato e deduplicação', () => {
  it('detecta formato', () => {
    expect(detectStatementFormat(OFX_SGML)).toBe('ofx');
    expect(detectStatementFormat(OFX_XML)).toBe('ofx');
    expect(detectStatementFormat('data;valor')).toBe('csv');
    expect(parseStatement(OFX_SGML).rows).toHaveLength(2);
    expect(parseStatement('data;descricao;valor\n01/11/2026;x;1,00', 'csv').rows).toHaveLength(1);
  });
  it('normaliza descrição e gera chave estável', () => {
    expect(normalizeDescription('  PAG*Ifood   São Paulo ')).toBe('pag ifood sao paulo');
    const a = statementDedupeKey({
      date: '2026-11-01',
      amountCents: -100,
      description: 'Ifood SP',
    });
    const b = statementDedupeKey({
      date: '2026-11-01',
      amountCents: -100,
      description: 'IFOOD  sp',
    });
    expect(a).toBe(b);
    expect(a).toBe('2026-11-01|-100|ifood sp');
  });
});

describe('parseOurocardStatement', () => {
  it('lê o PDF real: vencimento em janela, 33 lançamentos e total da fatura', () => {
    const text = `
      Vencimento
      Saldo fatura anterior R$ 4.509,56
      dezembro 01/12/2026
      Fatura fechada em 17/11/2026
      Lançamentos nesta fatura
      03/11 PGTO DEBITO CONTA 3165 BR R$ -4.509,56
      16/11 DESC AUTOMATICO ANUD. TIT-PARC 04/12 BR R$ -24,00
      01/11 EBN*CRUNCHYROLL CURITIBA BR R$ 19,90
      07/11 Wellhub Edson Paiva De Sao Paulo BR R$ 64,20
      08/11 CARAJAS HOME CENTER JOAO PESSOA BR R$ 47,80
      08/11 LG DE CONSTRUCAO JOAO PESSOA BR R$ 31,40
      15/11 MP*MELIMAIS OSASCO BR R$ 9,90
      16/11 ANUIDADE DIFERENCIADA TIT-PARC 04/12 BR R$ 24,00
      28/11 MERCADOLIVRE* PARC 12/12 SERRA BR R$ 212,41
      03/01 MAGRASS JOAO PARC 11/12 JOAO PESSOA BR R$ 214,16
      15/03 SHOPEE *ADias Parc 09/10 Campo Grande BR R$ 196,14
      21/03 LOJAO DA ECON PARC 08/10 JOAO PESSOA BR R$ 683,00
      31/03 SHOPEE *AMGGR PARC 07/12 Jaboatao dos BR R$ 74,37
      20/04 SHOPEE *gokuv PARC 07/12 Sao Paulo BR R$ 54,70
      26/04 CARAJAS CONST PARC 07/07 JOAO PESSOA BR R$ 30,90
      29/04 FERREIR*Ferre PARC 06/10 RECIFE BR R$ 59,99
      06/05 SHOPEE *Belmi PARC 07/12 Serra BR R$ 143,77
      06/05 MERCADOLIVRE* PARC 07/10 SAO PAULO BR R$ 43,78
      09/05 FERREIR*Ferre PARC 07/10 RECIFE BR R$ 11,79
      09/05 FERREIR*Ferre PARC 07/10 RECIFE BR R$ 21,14
      13/05 MP*ALIEXPRESS PARC 07/11 OSASCO BR R$ 12,40
      22/05 JoseFrancoDa PARC 06/06 JOAO PESSOA BR R$ 58,33
      12/06 CHILLI BEANS PARC 06/06 JOAO PESSOA BR R$ 69,16
      06/07 JIM.COM JOAO PARC 05/09 JOAO PESSOA BR R$ 557,91
      28/07 ZP * PARC 04/06 Joao Pessoa BR R$ 52,33
      04/08 JIM.COM JOAO PARC 04/10 JOAO PESSOA BR R$ 179,90
      06/08 EDSONPAIVAD PARC 04/06 Sao Paulo BR R$ 50,76
      11/08 JoseFrancoDa PARC 04/07 JOAO PESSOA BR R$ 100,00
      30/08 Outgo PARC 03/03 Natal BR R$ 53,93
      01/09 ZP * PARC 03/06 Joao Pessoa BR R$ 52,33
      24/09 PAGUEMENOS009 PARC 02/04 JOAO PESSOA BR R$ 49,29
      28/09 ZP * PARC 02/06 Joao Pessoa BR R$ 52,33
      28/09 NELFARMA COME PARC 02/05 JOAO PESSOA BR R$ 22,66
      05/10 JIM.COM JOAO PARC 02/10 JOAO PESSOA BR R$ 449,74
      Total da Fatura R$ 3.680,42
      Página 3/4
    `;
    const r = parseOurocardStatement(text);
    expect(r.referenceMonth).toBe('2026-12');
    expect(r.ignoredRows).toBe(1);
    expect(r.rows).toHaveLength(33);
    expect(r.rows.some((row) => /PGTO/i.test(row.description))).toBe(false);
    expect(r.rows.find((row) => row.description.includes('MERCADOLIVRE'))).toMatchObject({
      installmentNumber: 12,
      installmentCount: 12,
    });
    expect(
      r.rows.find(
        (row) =>
          row.description.includes('JIM.COM JOAO') &&
          row.installmentNumber === 2 &&
          row.installmentCount === 10,
      ),
    ).toMatchObject({
      installmentNumber: 2,
      installmentCount: 10,
    });
    expect(r.expectedTotalCents).toBe(368042);
    expect(r.rows.reduce((total, row) => total + row.amountCents, 0)).toBe(368042);
  });
});
