import { describe, expect, it } from 'vitest';
import {
  detectStatementFormat,
  normalizeDescription,
  parseCSVStatement,
  parseOFX,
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
