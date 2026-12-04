import { createHash } from 'node:crypto';
import { Controller, Get, NotFoundException, Param, Res } from '@nestjs/common';
import type { Response } from 'express';
import { BancoService } from '../banco/banco.service.js';

// --- iCal: o programa de agenda (Outlook, Apple, Thunderbird) busca sem sessão, pelo token ---------

const escaparIcs = (t: string) => t.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
const utc = (d: Date) => d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');

/** Quebra linhas em 75 octetos, como pede o RFC 5545. */
function dobrar(linha: string): string {
  const bytes = Buffer.from(linha, 'utf8');
  if (bytes.length <= 75) return linha;
  const partes: string[] = [];
  let atual = '';
  for (const ch of linha) {
    if (Buffer.byteLength(atual + ch, 'utf8') > (partes.length ? 74 : 75)) { partes.push(atual); atual = ''; }
    atual += ch;
  }
  partes.push(atual);
  return partes.join('\r\n ');
}

@Controller('ical')
export class IcalController {
  constructor(private readonly banco: BancoService) {}

  @Get(':token')
  async feed(@Param('token') token: string, @Res() res: Response) {
    const alvo = /^[A-Za-z0-9_-]{20,64}(\.ics)?$/.test(token)
      ? (await this.banco.semEscritorio(async (c) => (await c.query<{ usuario_id: string; escritorio_id: string }>(
        'select * from app.feed_por_token($1)', [createHash('sha256').update(token.replace(/\.ics$/, '')).digest('hex')])).rows[0]))
      : undefined;
    if (!alvo) throw new NotFoundException('Link de agenda inválido ou desativado.');
    const ctx = { escritorioId: alvo.escritorio_id, usuarioId: alvo.usuario_id };
    const { nome, eventos, prazos } = await this.banco.comEscritorio(ctx, async (c) => ({
      nome: (await c.query<{ nome: string }>('select nome from app.usuarios where id = app.usuario_atual()')).rows[0]!.nome,
      eventos: (await c.query<{ id: string; titulo: string; inicio: Date; fim: Date; endereco: string | null; link_sala: string | null;
        observacoes: string | null; sala: string | null; numero: string | null; atualizado_em: Date }>(
        `select ev.id, ev.titulo, ev.inicio, ev.fim, ev.endereco, ev.link_sala, ev.observacoes, s.nome sala,
                app.cnj_formatar(pr.numero_cnj) numero, ev.atualizado_em
           from app.eventos ev
           join app.evento_participantes ep on ep.evento_id = ev.id and ep.usuario_id = app.usuario_atual()
           left join app.salas s on s.id = ev.sala_id
           left join app.processos pr on pr.id = ev.processo_id
          where ev.cancelado_em is null and ev.inicio > now() - interval '60 days' and ev.inicio < now() + interval '400 days'
          order by ev.inicio`)).rows,
      prazos: (await c.query<{ id: string; descricao: string; venc: string; numero: string }>(
        `select p.id, p.descricao, to_char(p.data_vencimento, 'YYYYMMDD') venc, app.cnj_formatar(pr.numero_cnj) numero
           from app.prazos p join app.processos pr on pr.id = p.processo_id
          where p.status = 'aberto' and p.responsavel_id = app.usuario_atual() and p.data_vencimento >= current_date - 30`)).rows,
    }));
    const agora = utc(new Date());
    const linhas = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//SciAdv//Agenda//PT-BR', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
      `X-WR-CALNAME:${escaparIcs(`SciAdv · ${nome}`)}`, 'X-WR-TIMEZONE:America/Sao_Paulo', 'REFRESH-INTERVAL;VALUE=DURATION:PT30M', 'X-PUBLISHED-TTL:PT30M'];
    for (const e of eventos) {
      const local = [e.sala ? `Sala ${e.sala}` : null, e.endereco, e.link_sala].filter(Boolean).join(' · ');
      const desc = [e.numero ? `Processo ${e.numero}` : null, e.link_sala, e.observacoes].filter(Boolean).join('\n');
      linhas.push('BEGIN:VEVENT', `UID:${e.id}@sciadv`, `DTSTAMP:${agora}`, `LAST-MODIFIED:${utc(e.atualizado_em)}`,
        `DTSTART:${utc(e.inicio)}`, `DTEND:${utc(e.fim)}`, `SUMMARY:${escaparIcs(e.titulo)}`,
        ...(local ? [`LOCATION:${escaparIcs(local)}`] : []), ...(desc ? [`DESCRIPTION:${escaparIcs(desc)}`] : []),
        ...(e.link_sala ? [`URL:${e.link_sala}`] : []),
        'BEGIN:VALARM', 'ACTION:DISPLAY', `DESCRIPTION:${escaparIcs(e.titulo)}`, 'TRIGGER:-PT2H', 'END:VALARM', 'END:VEVENT');
    }
    for (const p of prazos) {
      const fimDia = new Date(Date.UTC(Number(p.venc.slice(0, 4)), Number(p.venc.slice(4, 6)) - 1, Number(p.venc.slice(6)) + 1)).toISOString().slice(0, 10).replace(/-/g, '');
      linhas.push('BEGIN:VEVENT', `UID:prazo-${p.id}@sciadv`, `DTSTAMP:${agora}`, `DTSTART;VALUE=DATE:${p.venc}`, `DTEND;VALUE=DATE:${fimDia}`,
        `SUMMARY:${escaparIcs(`Prazo fatal: ${p.descricao}`)}`, `DESCRIPTION:${escaparIcs(`Processo ${p.numero}`)}`, 'TRANSP:TRANSPARENT', 'END:VEVENT');
    }
    linhas.push('END:VCALENDAR');
    const corpo = linhas.map(dobrar).join('\r\n') + '\r\n';
    res.setHeader('content-type', 'text/calendar; charset=utf-8');
    res.setHeader('content-disposition', 'inline; filename="sciadv.ics"');
    res.setHeader('cache-control', 'private, max-age=300');
    res.end(corpo);
  }
}
