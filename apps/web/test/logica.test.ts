import { describe, expect, it } from 'vitest';
import { conflitos, diaDaSemana, gradeDoMes, periodo, posicionarDia, segmentosPorDia, somarMeses, type ItemCalendario } from '../src/lib/calendario';
import { dinheiro, documentoBr, linkWhatsapp, tamanhoArquivo } from '../src/lib/formato';
import { ha } from '../src/app/(principal)/servidor/_tempo';
import { acessoExterno, ipPrivado } from '../src/lib/origem';

const h = (o: Record<string, string>) => new Headers(o);

describe('acesso de dentro ou de fora do escritório (segurança)', () => {
  it('porta de acesso externo sempre marca "de fora", mesmo com endereço local', () => {
    expect(acessoExterno(h({ 'x-sciadv-externo': '1', host: 'localhost:47800' }))).toBe(true);
  });
  it('rede do escritório, localhost e nome do computador contam como dentro', () => {
    for (const host of ['localhost:3000', '127.0.0.1:47800', '192.168.0.10:47800', '10.1.2.3', '172.20.0.5:47800', 'SERVIDOR:47800', 'servidor.local', '[::1]:3000']) {
      expect(acessoExterno(h({ host })), host).toBe(false);
    }
  });
  it('domínio, Tailscale (100.64/10) e IP da internet contam como fora', () => {
    for (const host of ['escritorio.tail1234.ts.net', 'sciadv.meuescritorio.com.br', '100.101.102.103:47801', '200.150.10.1']) {
      expect(acessoExterno(h({ host })), host).toBe(true);
    }
  });
  it('túnel da Cloudflare e x-forwarded-for com IP público contam como fora; o navegador não "volta para dentro"', () => {
    expect(acessoExterno(h({ host: '192.168.0.10', 'cf-connecting-ip': '177.10.20.30' }))).toBe(true);
    expect(acessoExterno(h({ host: '192.168.0.10', 'x-forwarded-for': '177.10.20.30, 10.0.0.1' }))).toBe(true);
    expect(acessoExterno(h({ host: 'sciadv.com.br', 'x-sciadv-externo': '0' }))).toBe(true);
    // Cabeçalho forjado com IP privado não traz o pedido "para dentro".
    expect(acessoExterno(h({ host: 'sciadv.com.br', 'cf-connecting-ip': '10.0.0.1' }))).toBe(true);
    expect(acessoExterno(h({ host: 'sciadv.com.br', 'x-forwarded-for': '10.0.0.1, 177.10.20.30' }))).toBe(true);
    expect(acessoExterno(h({ host: '192.168.0.10', 'x-forwarded-for': '10.0.0.1, 177.10.20.30' }))).toBe(true);
    expect(ipPrivado('192.168.1.1') && !ipPrivado('8.8.8.8') && ipPrivado('::ffff:10.0.0.1')).toBe(true);
  });
});

describe('agenda', () => {
  const item = (o: Partial<ItemCalendario>): ItemCalendario => ({ chave: 'x', tipo: 'evento', id: '1', titulo: 'T', data: '2026-12-10', inicio: '10:00', fim: '11:00', cor: 'reuniao', participantes: ['a'], ...o });
  it('grade do mês começa no domingo e tem semanas completas', () => {
    const g = gradeDoMes(2026, 12);
    expect(g[0]![0]).toBe('2026-11-29');
    expect(g.every((s) => s.length === 7)).toBe(true);
    expect(diaDaSemana('2026-12-03')).toBe(4);
    expect(somarMeses('2026-01-31', 1)).toBe('2026-02-28');
    expect(periodo('semana', '2026-12-03')).toEqual({ de: '2026-11-29', ate: '2026-12-05' });
  });
  it('conflito só entre compromissos que se sobrepõem e têm participante em comum', () => {
    const c = conflitos([
      item({ chave: 'a', titulo: 'Reunião' }),
      item({ chave: 'b', titulo: 'Audiência', inicio: '10:30', fim: '12:00' }),
      item({ chave: 'c', titulo: 'Outra pessoa', inicio: '10:30', fim: '12:00', participantes: ['z'] }),
      item({ chave: 'd', titulo: 'Depois', inicio: '11:00', fim: '12:00' }),
      item({ chave: 'e', titulo: 'Google', tipo: 'externo', inicio: '10:45', fim: '11:15' }),
    ]);
    expect(c.get('a')).toEqual(['Audiência', 'Google']);
    expect(c.has('c')).toBe(false);
  });
  it('itens sobrepostos ficam lado a lado; dia inteiro vem primeiro', () => {
    const segs = segmentosPorDia([item({ chave: 'a' }), item({ chave: 'b', inicio: '10:30', fim: '11:30' }), item({ chave: 'p', tipo: 'prazo', inicio: null, fim: null })]).get('2026-12-10')!;
    expect(segs[0]!.diaInteiro).toBe(true);
    const pos = posicionarDia(segs);
    expect(pos).toHaveLength(2);
    expect(new Set(pos.map((p) => p.coluna)).size).toBe(2);
  });
});

describe('formatação', () => {
  it('dinheiro, CPF/CNPJ e WhatsApp', () => {
    expect(dinheiro(1234.5)).toBe('R$ 1.234,50');
    expect(documentoBr('12345678000195')).toBe('12.345.678/0001-95');
    expect(documentoBr('12345678909')).toBe('123.456.789-09');
    expect(linkWhatsapp('(34) 99999-0000')).toBe('https://wa.me/5534999990000');
  });

  it('tamanhos (disco do servidor em GB) e "há quanto tempo"', () => {
    expect(tamanhoArquivo(512)).toBe('512 B');
    expect(tamanhoArquivo(5 * 1024 * 1024)).toBe('5,0 MB');
    expect(tamanhoArquivo(246139.1 * 1024 * 1024)).toBe('240,4 GB');
    const agora = Date.parse('2026-12-03T12:00:00Z');
    expect(ha(null, agora)).toBe('nunca');
    expect(ha('2026-12-03T11:59:50Z', agora)).toBe('agora há pouco');
    expect(ha('2026-12-03T11:15:00Z', agora)).toBe('há 45 min');
    expect(ha('2026-12-03T06:00:00Z', agora)).toBe('há 6 h');
    expect(ha('2026-11-28T12:00:00Z', agora)).toBe('há 5 dias');
  });
});
