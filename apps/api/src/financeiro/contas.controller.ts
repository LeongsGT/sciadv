import { ExigirRecurso, RecursoGuard, recursoAtivo } from '../infra/recurso.guard.js';
import { BadRequestException, Body, Controller, Delete, Get, Injectable, Logger, NotFoundException, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { cifrar, decifrar } from '../cifra.js';
import { data as lerData, texto, umDe, uuid } from '../validacao.js';
import { casarComFolga } from './financeiro4.js';
import { ErroOpenFinance, openFinanceConfigurado, puxarExtrato } from './openfinance.js';

const TIPOS = ['corrente', 'poupanca', 'pagamento', 'investimento'] as const;

async function exigirFinanceiro(c: pg.PoolClient) {
  if (!(await c.query<{ pode: boolean }>(`select app.pode('financeiro') pode`)).rows[0]?.pode) {
    throw new NotFoundException('Esta tela é do financeiro: você não tem a permissão.');
  }
}

/**
 * Puxa o extrato das contas com consentimento de Open Finance (backlog 401).
 *
 * Roda pelo vigia, uma vez por volta. Cada conta guarda até onde já foi puxada, e o item do extrato
 * tem chave única por conta e identificador da transação — então puxar duas vezes não duplica nada,
 * que é a propriedade que torna isto seguro de repetir.
 */
@Injectable()
export class OpenFinanceService {
  private readonly log = new Logger('OpenFinance');

  constructor(private readonly banco: BancoService) {}

  async puxar(opcoes: { escritorioId?: string; agora?: boolean } = {}): Promise<number> {
    if (!openFinanceConfigurado()) return 0;
    const contas = await this.banco.comoSistema(async (c) => (await c.query<{
      id: string; escritorio_id: string; conta: string; consentimento_id: string | null;
      token_cifrado: string | null; ultimo_extrato: string | null;
    }>(
      `select id, escritorio_id, conta, consentimento_id, token_cifrado, ultimo_extrato::text
         from app.contas_bancarias
        where ativa and consentimento_id is not null and token_cifrado is not null
          and (consentimento_ate is null or consentimento_ate > now())
          -- A espera de 30 minutos protege a rotina de insistir num banco fora do ar. Quem clicou
          -- em "puxar agora" não espera: a espera não é dele.
          and ($2::boolean or ultima_tentativa is null or ultima_tentativa < now() - interval '30 minutes')
          and ($1::uuid is null or escritorio_id = $1)
        limit 50`, [opcoes.escritorioId ?? null, opcoes.agora === true])).rows);

    // A rotina do vigia roda sem requisicao e sem guarda nenhuma: sem este filtro, um escritorio
    // com Open Finance desligado continuaria tendo o extrato puxado de madrugada. Consultamos uma
    // vez por escritorio, nao por conta.
    const porEscritorio = new Map<string, boolean>();
    const permitidas: typeof contas = [];
    for (const conta of contas) {
      if (!porEscritorio.has(conta.escritorio_id)) {
        porEscritorio.set(conta.escritorio_id, await this.banco.comoSistema(
          (c) => recursoAtivo(c, conta.escritorio_id, 'open_finance')));
      }
      if (porEscritorio.get(conta.escritorio_id)) permitidas.push(conta);
    }

    let novos = 0;
    for (const conta of permitidas) {
      // De onde puxar: do dia seguinte ao último extrato, ou dos últimos 30 dias na primeira vez.
      const de = conta.ultimo_extrato ?? new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
      try {
        const extrato = await puxarExtrato({
          contaExterna: conta.conta,
          token: decifrar(conta.token_cifrado!, 'openfinance'),
          consentimento: conta.consentimento_id!,
          de,
        });
        novos += await this.banco.comoSistema(async (c) => {
          let n = 0;
          for (const t of extrato.transacoes) {
            const r = await c.query(
              `insert into app.extrato_itens (escritorio_id, conta, conta_id, fitid, data, valor, descricao, origem, importado_em)
               values ($1, $2, $3, $4, $5, $6, $7, 'open_finance', now())
               on conflict (escritorio_id, conta, fitid) do nothing`,
              [conta.escritorio_id, conta.conta, conta.id, t.id, t.data, t.valor, t.descricao]);
            n += r.rowCount ?? 0;
          }
          const ate = extrato.transacoes.map((t) => t.data).sort().at(-1) ?? de;
          await c.query(
            `update app.contas_bancarias set ultimo_extrato = $2::date, ultima_tentativa = now(), ultimo_erro = null,
                    saldo = coalesce($3::numeric, saldo), saldo_em = case when $3 is null then saldo_em else now() end
              where id = $1`, [conta.id, ate, extrato.saldo]);
          return n;
        });
      } catch (erro) {
        const mensagem = erro instanceof ErroOpenFinance ? erro.message : (erro as Error).message;
        this.log.warn(`Conta ${conta.conta}: ${mensagem}`);
        await this.banco.comoSistema((c) => c.query(
          'update app.contas_bancarias set ultima_tentativa = now(), ultimo_erro = $2 where id = $1',
          [conta.id, mensagem.slice(0, 500)]));
      }
    }
    return novos;
  }
}

/**
 * Contas bancárias e conciliação (backlog 401 e 402).
 *
 * O OFX (item 177) continua sendo o caminho que funciona em qualquer banco. O Open Finance entra ao
 * lado: quando há consentimento, o extrato chega sozinho. As duas origens caem na mesma conta
 * cadastrada e na mesma conciliação.
 */
@Controller('financeiro/contas')
// O recurso de plano e o Open Finance, nao a conta bancaria: cadastrar conta, importar OFX e
// conciliar continuam valendo em qualquer plano. Por isso a marca fica nas duas rotas que sao do
// Open Finance mesmo (o consentimento e o puxar), e nao no controlador todo.
@UseGuards(ContextoGuard, RecursoGuard)
export class ContasController {
  constructor(private readonly banco: BancoService, private readonly openFinance: OpenFinanceService) {}

  @Get()
  async listar(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirFinanceiro(c);
      return {
        openFinanceDisponivel: openFinanceConfigurado(),
        contas: (await c.query(
          `select cb.id, cb.apelido, cb.instituicao, cb.conta, cb.tipo, cb.ativa,
                  cb.consentimento_id is not null com_consentimento, cb.consentimento_ate,
                  cb.ultimo_extrato, cb.ultimo_erro, cb.ultima_tentativa, cb.saldo::float saldo, cb.saldo_em,
                  (select count(*)::int from app.extrato_itens e where e.conta_id = cb.id) itens,
                  (select count(*)::int from app.extrato_itens e where e.conta_id = cb.id and e.situacao = 'pendente') pendentes
             from app.contas_bancarias cb order by cb.apelido`)).rows,
        aviso: openFinanceConfigurado()
          ? null
          : 'Esta instalação não tem endereço de Open Finance configurado, então o extrato entra por arquivo OFX. '
            + 'Participar do Open Finance exige certificado e homologação no Banco Central, que não se fazem de dentro do SciAdv: '
            + 'o caminho é um agregador já participante.',
      };
    });
  }

  @Post()
  async criar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const apelido = texto(b.apelido, 'o apelido da conta', { max: 60 })!;
    const instituicao = texto(b.instituicao, 'a instituição', { max: 120 })!;
    const conta = texto(b.conta, 'a conta', { max: 80 })!;
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirFinanceiro(c);
      const papel = (await c.query<{ p: string }>('select app.papel_atual() p')).rows[0]?.p;
      if (papel !== 'socio_admin') throw new BadRequestException('Somente o sócio administrador cadastra conta bancária.');
      const existe = (await c.query('select 1 from app.contas_bancarias where conta = $1', [conta])).rowCount;
      if (existe) throw new BadRequestException('Já existe uma conta cadastrada com este número.');
      return (await c.query(
        `insert into app.contas_bancarias (apelido, instituicao, conta, tipo) values ($1, $2, $3, $4)
         returning id, apelido, conta`,
        [apelido, instituicao, conta, umDe(b.tipo, 'o tipo', TIPOS, { obrigatorio: false }) ?? 'corrente'])).rows[0];
    });
  }

  /**
   * Guarda o consentimento de Open Finance desta conta. O token vem de fora (do agregador que o
   * escritório usa) e é guardado cifrado, como as outras credenciais do sistema.
   */
  @Patch(':id/consentimento')
  @ExigirRecurso('open_finance')
  async consentimento(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const consentimentoId = texto(b.consentimentoId, 'o identificador do consentimento', { max: 160 })!;
    const token = texto(b.token, 'o token de acesso', { max: 4000 })!;
    const ate = lerData(b.consentimentoAte, 'a validade do consentimento')!;
    return this.banco.comEscritorio(ctx, async (c) => {
      const papel = (await c.query<{ p: string }>('select app.papel_atual() p')).rows[0]?.p;
      if (papel !== 'socio_admin') throw new BadRequestException('Somente o sócio administrador liga o Open Finance.');
      const r = await c.query(
        `update app.contas_bancarias set consentimento_id = $2, token_cifrado = $3,
                consentimento_ate = $4::date + time '23:59', participante_id = $5, ultimo_erro = null
          where id = $1 returning id`,
        [id, consentimentoId, cifrar(token, 'openfinance'), ate,
          texto(b.participanteId, 'o participante', { max: 120, obrigatorio: false })]);
      if (!r.rowCount) throw new NotFoundException('Conta não encontrada.');
      return {
        ok: true,
        recado: `Consentimento guardado até ${ate.split('-').reverse().join('/')}. Ele tem prazo por lei e o cliente pode revogar no banco: quando vencer, o extrato volta a ser por arquivo até renovar.`,
      };
    });
  }

  /** Puxa agora, para quem não quer esperar a volta do vigia. */
  @Post('puxar')
  @ExigirRecurso('open_finance')
  async puxarAgora(@Contexto() ctx: ContextoRequisicao) {
    if (!openFinanceConfigurado()) {
      throw new BadRequestException('Esta instalação não tem Open Finance configurado. O extrato entra por arquivo OFX.');
    }
    await this.banco.comEscritorio(ctx, (c) => exigirFinanceiro(c));
    const novos = await this.openFinance.puxar({ escritorioId: ctx.escritorioId, agora: true });
    return { novos, recado: novos ? `${novos} item(ns) novo(s) no extrato.` : 'Nada novo desde a última vez.' };
  }

  @Delete(':id')
  async apagar(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string) {
    const n = await this.banco.comEscritorio(ctx, async (c) => {
      const papel = (await c.query<{ p: string }>('select app.papel_atual() p')).rows[0]?.p;
      if (papel !== 'socio_admin') throw new BadRequestException('Somente o sócio administrador apaga conta bancária.');
      return (await c.query(
        `delete from app.contas_bancarias where id = $1
          and not exists (select 1 from app.extrato_itens e where e.conta_id = $1 and e.situacao = 'conciliado')`, [id])).rowCount;
    });
    if (!n) throw new NotFoundException('Conta não encontrada (ou já tem item conciliado: desligue em vez de apagar).');
    return { ok: true };
  }

  // --- Conciliação automática (402) -------------------------------------------------------------

  @Get('conciliacao/config')
  async configConciliacao(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirFinanceiro(c);
      return (await c.query(
        'select automatica, folga_dias, folga_centavos from app.config_conciliacao where escritorio_id = app.tenant_atual()')).rows[0]
        ?? { automatica: true, folga_dias: 3, folga_centavos: 0 };
    });
  }

  @Post('conciliacao/config')
  async salvarConfigConciliacao(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const dias = Number(b.folgaDias ?? 3);
    const centavos = Number(b.folgaCentavos ?? 0);
    if (!Number.isInteger(dias) || dias < 0 || dias > 30) throw new BadRequestException('A folga de dias vai de 0 a 30.');
    if (!Number.isInteger(centavos) || centavos < 0 || centavos > 10_000) throw new BadRequestException('A folga de centavos vai de 0 a 10.000.');
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirFinanceiro(c);
      await c.query(
        `insert into app.config_conciliacao (escritorio_id, automatica, folga_dias, folga_centavos)
         values (app.tenant_atual(), $1, $2, $3)
         on conflict (escritorio_id) do update set automatica = excluded.automatica,
           folga_dias = excluded.folga_dias, folga_centavos = excluded.folga_centavos, atualizado_em = now()`,
        [b.automatica !== false && b.automatica !== 'false', dias, centavos]);
      return { ok: true };
    });
  }

  /**
   * Passa pelos itens pendentes e casa o que não tem dúvida. O que tem mais de um candidato fica
   * para a pessoa — e a tela diz quantos ficaram e por quê.
   */
  @Post('conciliacao/automatica')
  async conciliarAutomatico(@Contexto() ctx: ContextoRequisicao, @Query('contaId') contaId?: string) {
    const cid = uuid(contaId, 'a conta', { obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirFinanceiro(c);
      const cfg = (await c.query<{ automatica: boolean; folga_dias: number; folga_centavos: number }>(
        'select automatica, folga_dias, folga_centavos from app.config_conciliacao where escritorio_id = app.tenant_atual()')).rows[0]
        ?? { automatica: true, folga_dias: 3, folga_centavos: 0 };
      if (!cfg.automatica) {
        return { casados: 0, comDuvida: 0, recado: 'A conciliação automática está desligada nas configurações.' };
      }
      const pendentes = (await c.query<{ id: string; data: string; valor: string; descricao: string }>(
        `select id, data::text, valor::text, descricao from app.extrato_itens
          where situacao = 'pendente' and ($1::uuid is null or conta_id = $1) order by data limit 500`, [cid])).rows;

      let casados = 0;
      let comDuvida = 0;
      for (const item of pendentes) {
        const valor = Number(item.valor);
        const candidatos = (await c.query<{ id: string; vencimento: string; valor: string; pago: boolean; pessoa: string | null }>(
          `select l.id, l.vencimento::text vencimento, coalesce(l.valor_pago, l.valor)::text valor,
                  l.pago_em is not null pago, pe.nome pessoa
             from app.lancamentos l left join app.pessoas pe on pe.id = l.pessoa_id
            where l.cancelado_em is null
              and l.natureza = case when $1::numeric > 0 then 'receita' else 'despesa' end::app.natureza_lancamento
              and not exists (select 1 from app.extrato_itens x where x.lancamento_id = l.id and x.situacao = 'conciliado')
              and l.vencimento between $2::date - 45 and $2::date + 45
              -- O valor e a folga entram já na busca: com o limit antes deles, num escritório com muitos
              -- lançamentos o certo podia ficar de fora e outro do mesmo valor parecer "sem dúvida".
              and abs(abs(coalesce(l.valor_pago, l.valor)) - abs($1::numeric)) * 100 <= $3::numeric
              and abs(l.vencimento - $2::date) <= $4::int
            order by abs(l.vencimento - $2::date)
            limit 50`, [valor, item.data, cfg.folga_centavos, cfg.folga_dias])).rows
          .map((x) => ({ id: x.id, vencimento: x.vencimento, valor: Number(x.valor), pago: x.pago, pessoa: x.pessoa }));

        const r = casarComFolga(
          { data: item.data, valor, descricao: item.descricao },
          candidatos,
          { dias: cfg.folga_dias, centavos: cfg.folga_centavos });
        if (r.lancamentoId) {
          await c.query(
            `update app.extrato_itens set lancamento_id = $2, situacao = 'conciliado', conciliado_em = now(),
                    conciliado_por = app.usuario_atual(), conciliado_automatico = true
              where id = $1`, [item.id, r.lancamentoId]);
          // O lançamento que ainda não estava baixado passa a estar: é o extrato que prova o pagamento.
          // Pago é o que entrou no banco (com a folga, pode não ser o valor do lançamento), e a baixa
          // gera os repasses como a baixa feita à mão.
          const baixou = await c.query(
            `update app.lancamentos set pago_em = coalesce(pago_em, $2::date), valor_pago = coalesce(valor_pago, $3::numeric)
              where id = $1 and pago_em is null`, [r.lancamentoId, item.data, Math.abs(valor)]);
          if (baixou.rowCount) await c.query('select app.gerar_repasses($1)', [r.lancamentoId]);
          casados++;
        } else if (r.candidatos > 1) comDuvida++;
      }
      return {
        casados, comDuvida,
        recado: casados
          ? `${casados} item(ns) casado(s) sem dúvida${comDuvida ? `; ${comDuvida} ${comDuvida === 1 ? 'ficou' : 'ficaram'} para você decidir, porque ${comDuvida === 1 ? 'tinha' : 'tinham'} mais de um candidato` : ''}.`
          : comDuvida
            ? `Nenhum item casou sem dúvida: ${comDuvida} ${comDuvida === 1 ? 'tinha' : 'tinham'} mais de um candidato, e escolher por conta própria seria chute. A decisão é de quem confere.`
            : 'Nada para casar: ou não há item pendente, ou nenhum bateu com lançamento dentro da folga.',
      };
    });
  }

  /** Desfaz em bloco o que o sistema casou sozinho, para quem conferiu e discordou. */
  @Post('conciliacao/desfazer-automaticas')
  async desfazerAutomaticas(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirFinanceiro(c);
      const n = (await c.query(
        `update app.extrato_itens set situacao = 'pendente', lancamento_id = null, conciliado_em = null,
                conciliado_por = null, conciliado_automatico = false
          where conciliado_automatico and situacao = 'conciliado'`)).rowCount;
      return { desfeitos: n, recado: `${n} conciliação(ões) automática(s) desfeita(s). As feitas à mão não foram tocadas.` };
    });
  }
}
