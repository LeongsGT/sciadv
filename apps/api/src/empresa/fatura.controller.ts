import { BadRequestException, Body, Controller, Get, Post, Query, Res, UseGuards } from '@nestjs/common';
import type { Response } from 'express';
import { Contexto, ContextoGuard, type ContextoRequisicao, exigirGestor } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { data as lerData, texto, umDe, uuid } from '../validacao.js';
import { type CabecalhoFatura, gerarLedes1998B, gerarPlanilhaFatura, horasDe, type LinhaFatura } from './ledes.js';

/** Classificação do profissional no padrão UTBMS, a partir do papel no escritório. */
const CLASSE: Record<string, string> = {
  socio_admin: 'PT', socio: 'PT', coordenador: 'PT', advogado: 'AS', associado: 'AS', estagiario: 'PL', administrativo: 'LA',
};

/**
 * Fatura no formato que o cliente corporativo exige (backlog 388): LEDES 1998B e planilha, geradas
 * do timesheet. As duas saem da mesma lista de horas — se divergirem, é bug, não é "ajuste".
 *
 * A hora que uma diretriz do cliente marcou como não faturável (386) fica fora, e a conferência diz
 * quantas e por quê: é o que evita a glosa chegar de surpresa um mês depois.
 */
@Controller('faturas')
@UseGuards(ContextoGuard)
export class FaturaController {
  constructor(private readonly banco: BancoService) {}

  @Get('config')
  async config(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => ({
      config: (await c.query(
        'select law_firm_id, law_firm_cnpj, moeda from app.config_faturamento where escritorio_id = app.tenant_atual()')).rows[0]
        ?? { law_firm_id: null, law_firm_cnpj: null, moeda: 'BRL' },
      // Quais tipos de tarefa ainda não têm código UTBMS: é o que faz a linha sair sem classificação.
      semUtbms: (await c.query<{ n: string }>(
        'select count(*) n from app.tipos_tarefa where ativo and (utbms_tarefa is null or utbms_atividade is null)')).rows[0]!.n,
    }));
  }

  @Post('config')
  async salvarConfig(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor((await c.query<{ p: string }>('select app.papel_atual() p')).rows[0]?.p);
      const moeda = (texto(b.moeda, 'a moeda', { max: 3, obrigatorio: false }) ?? 'BRL').toUpperCase();
      if (!/^[A-Z]{3}$/.test(moeda)) throw new BadRequestException('A moeda tem três letras (BRL, USD...).');
      await c.query(
        `insert into app.config_faturamento (escritorio_id, law_firm_id, law_firm_cnpj, moeda)
         values (app.tenant_atual(), $1, $2, $3)
         on conflict (escritorio_id) do update set law_firm_id = excluded.law_firm_id,
           law_firm_cnpj = excluded.law_firm_cnpj, moeda = excluded.moeda, atualizado_em = now()`,
        [texto(b.lawFirmId, 'o identificador do escritório', { max: 40, obrigatorio: false }),
          texto(b.lawFirmCnpj, 'o CNPJ', { max: 20, obrigatorio: false }), moeda]);
      return { ok: true };
    });
  }

  /** O que entraria na fatura, com o que está faltando para o arquivo sair completo. */
  @Get('previa')
  async previa(
    @Contexto() ctx: ContextoRequisicao,
    @Query('pessoaId') pessoaId: string,
    @Query('de') de: string,
    @Query('ate') ate: string,
  ) {
    const dados = await this.montar(ctx, pessoaId, de, ate);
    const r = gerarLedes1998B(dados.cabecalho, dados.linhas);
    return {
      cliente: dados.cliente,
      de: dados.cabecalho.de,
      ate: dados.cabecalho.ate,
      linhas: dados.linhas.map((l) => ({ ...l, horas: horasDe(l.minutos), total: Math.round(horasDe(l.minutos) * l.valorHora * 100) / 100 })),
      total: r.total,
      faltando: r.faltando,
      foraPorDiretriz: dados.foraPorDiretriz,
      semValorHora: dados.semValorHora,
    };
  }

  @Get('arquivo')
  async arquivo(
    @Contexto() ctx: ContextoRequisicao,
    @Res() res: Response,
    @Query('pessoaId') pessoaId: string,
    @Query('de') de: string,
    @Query('ate') ate: string,
    @Query('formato') formato?: string,
  ) {
    const qual = umDe(formato, 'o formato', ['ledes', 'planilha'] as const, { obrigatorio: false }) ?? 'ledes';
    const dados = await this.montar(ctx, pessoaId, de, ate);
    if (!dados.linhas.length) throw new BadRequestException('Não há hora faturável do cliente neste período.');
    const nome = `fatura-${dados.cabecalho.numero}.${qual === 'ledes' ? 'txt' : 'csv'}`;
    const conteudo = qual === 'ledes'
      ? gerarLedes1998B(dados.cabecalho, dados.linhas).arquivo
      : gerarPlanilhaFatura(dados.cabecalho, dados.linhas);
    res.setHeader('content-type', qual === 'ledes' ? 'text/plain; charset=utf-8' : 'text/csv; charset=utf-8');
    res.setHeader('content-disposition', `attachment; filename*=UTF-8''${encodeURIComponent(nome)}`);
    res.send(Buffer.from(conteudo, 'utf8'));
  }

  private async montar(ctx: ContextoRequisicao, pessoaId: string, de: string, ate: string) {
    const pid = uuid(pessoaId, 'o cliente')!;
    const inicio = lerData(de, 'a data inicial')!;
    const fim = lerData(ate, 'a data final')!;
    if (fim < inicio) throw new BadRequestException('A data final é antes da inicial.');

    return this.banco.comEscritorio(ctx, async (c) => {
      if (!(await c.query(`select 1 where app.pode('financeiro')`)).rowCount) {
        throw new BadRequestException('A fatura é financeiro: precisa da permissão.');
      }
      const cliente = (await c.query<{ nome: string; codigo_cliente: string | null; codigo_matter: string | null }>(
        'select nome, codigo_cliente, codigo_matter from app.pessoas where id = $1', [pid])).rows[0];
      if (!cliente) throw new BadRequestException('Cliente não encontrado.');
      const cfg = (await c.query<{ law_firm_id: string | null; moeda: string }>(
        'select law_firm_id, moeda from app.config_faturamento where escritorio_id = app.tenant_atual()')).rows[0];

      const linhas = (await c.query<LinhaFatura & { minutos: number }>(
        `select to_char(ap.data, 'YYYY-MM-DD') data, ap.minutos,
                coalesce(vh.valor, 0)::float "valorHora",
                coalesce(nullif(btrim(ap.descricao), ''), coalesce(t.titulo, 'Serviços jurídicos')) descricao,
                coalesce(nullif(btrim(u.matricula), ''), left(u.id::text, 8)) "timekeeperId", u.nome "timekeeperNome",
                u.papel::text papel, tt.utbms_tarefa "utbmsTarefa", tt.utbms_atividade "utbmsAtividade"
           from app.apontamentos ap
           join app.usuarios u on u.id = ap.usuario_id
           left join app.valores_hora vh on vh.usuario_id = ap.usuario_id
           left join app.tarefas t on t.id = ap.tarefa_id
           left join app.tipos_tarefa tt on tt.id = t.tipo_tarefa_id
          where ap.minutos is not null and ap.faturavel and ap.data between $2 and $3
            and (exists (select 1 from app.processo_partes pp where pp.processo_id = ap.processo_id and pp.pessoa_id = $1 and pp.eh_cliente)
                 or exists (select 1 from app.demandas d where d.id = ap.demanda_id and d.pessoa_id = $1))
          order by ap.data, u.nome`, [pid, inicio, fim])).rows
        .map((l) => ({ ...l, timekeeperClasse: CLASSE[(l as unknown as { papel: string }).papel] ?? 'AS' }));

      const fora = (await c.query<{ n: string; minutos: string }>(
        `select count(*) n, coalesce(sum(ap.minutos), 0) minutos from app.apontamentos ap
          where ap.minutos is not null and not ap.faturavel and ap.diretriz_id is not null and ap.data between $2 and $3
            and (exists (select 1 from app.processo_partes pp where pp.processo_id = ap.processo_id and pp.pessoa_id = $1 and pp.eh_cliente)
                 or exists (select 1 from app.demandas d where d.id = ap.demanda_id and d.pessoa_id = $1))`,
        [pid, inicio, fim])).rows[0]!;

      const cabecalho: CabecalhoFatura = {
        numero: `${inicio.slice(0, 7).replace('-', '')}-${cliente.codigo_cliente ?? pid.slice(0, 8)}`,
        dataFatura: fim, de: inicio, ate: fim,
        descricao: `Serviços jurídicos de ${inicio.split('-').reverse().join('/')} a ${fim.split('-').reverse().join('/')}`,
        lawFirmId: cfg?.law_firm_id ?? null,
        clientId: cliente.codigo_cliente,
        clientMatterId: cliente.codigo_matter,
        lawFirmMatterId: cliente.codigo_matter,
        moeda: cfg?.moeda ?? 'BRL',
      };
      return {
        cliente: cliente.nome, cabecalho, linhas,
        foraPorDiretriz: { apontamentos: Number(fora.n), horas: Math.round((Number(fora.minutos) / 60) * 100) / 100 },
        semValorHora: linhas.filter((l) => !l.valorHora).length,
      };
    });
  }
}
