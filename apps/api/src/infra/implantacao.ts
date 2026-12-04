import { BadRequestException, Body, Controller, ForbiddenException, Get, HttpCode, Post, Query, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import type { Implantacao, SituacaoNovidades, Termos } from '@sciadv/contratos';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { ESCRITORIO_DEMO } from '../auth/onboarding.controller.js';
import { BancoService } from '../banco/banco.service.js';
import { texto, umDe } from '../validacao.js';

// Lançamento e implantação (backlog 201 a 210).
// - Primeiros passos (204): o que um escritório novo precisa configurar, visto sozinho pelo sistema.
// - O que falta para usar de verdade (201): as validações que dependem de gente ou de contas reais
//   (segunda rodada, 101 a 109, 137 e 203), com a situação que dá para ver e a marca do sócio.
// - Apagar a demonstração (205), termos de uso (207) e novidades da versão (209).

/** Versão dos termos de uso e da política de privacidade. Mudou o texto, muda a versão: todos aceitam de novo. */
export const TERMOS_VERSAO = '2026-12';

type Auto = 'nao_configurado' | 'configurado' | 'testado' | null;
interface Marca { situacao: 'feito' | 'testado' | 'dispensado'; observacao: string | null; marcado_em: string; por: string }

const PASSOS = [
  { id: 'escritorio', titulo: 'Dados do escritório', descricao: 'CNPJ e dados que saem nos documentos e recibos (Configurações › Escritório).' },
  { id: 'oabs', titulo: 'OABs monitoradas', descricao: 'Cadastre as OABs dos advogados: as intimações do DJEN chegam por elas.' },
  { id: 'equipe', titulo: 'Equipe convidada', descricao: 'Convide quem vai usar o SciAdv (Configurações › Equipe).' },
  { id: 'processos', titulo: 'Processos importados', descricao: 'Importe a carteira pela OAB, por planilha ou de outro sistema (Processos › Importar).' },
  { id: 'feriados', titulo: 'Feriados da comarca', descricao: 'Feriados municipais e suspensões locais que valem para os prazos (Prazos › Calendário).' },
  { id: 'email', titulo: 'E-mail do escritório', descricao: 'Para avisos, recuperação de senha e mensagens a clientes (Configurações › E-mail do escritório).' },
  { id: 'copia_externa', titulo: 'Cópia externa do backup', descricao: 'Uma cópia cifrada fora deste computador (Servidor e dados › Cópia externa).' },
  { id: 'dois_fatores', titulo: 'Sua verificação em duas etapas', descricao: 'Código do celular ou chave de acesso na sua conta (Minha segurança).' },
  { id: 'demonstracao', titulo: 'Demonstração desligada', descricao: 'As contas de demonstração têm senha pública: desligue ou apague a demonstração.' },
] as const;

const VALIDACOES = [
  { chave: 'instalador', item: 101, titulo: 'Instalador final validado', descricao: 'Instalar, abrir sem internet, acessar pela rede (porta 47801) e receber notificações.' },
  { chave: 'atualizacoes', item: 102, titulo: 'Atualização automática', descricao: 'As versões novas ficam num endereço que o app instalado alcança (repositório público de instaladores ou servidor próprio).' },
  { chave: 'asaas', item: 103, titulo: 'Cobrança pelo Asaas testada', descricao: 'Com a conta de teste: emitir, pagar no painel do sandbox e ver a baixa sozinha.' },
  { chave: 'zapsign', item: 103, titulo: 'Assinatura pela ZapSign testada', descricao: 'Enviar um documento, assinar pelo link e ver o PDF assinado voltar.' },
  { chave: 'login_externo', item: 103, titulo: 'Login com Google ou Microsoft testado', descricao: 'Entrar com a conta do escritório e assinar a agenda iCal no Google ou no Outlook.' },
  { chave: 'captura', item: 104, titulo: 'Uma semana de captura conferida', descricao: 'Sete dias seguidos sem nada faltando na conferência diária do DJEN e do DataJud.' },
  { chave: 'piloto', item: 105, titulo: 'Escritório piloto', descricao: 'Duas a quatro semanas de uso real, com problemas e pedidos registrados.' },
  { chave: 'diarios', item: 108, titulo: 'Diários estaduais conferidos', descricao: 'Endereço do PDF de cada diário usado fora do DJEN testado com uma edição real.' },
  { chave: 'prazos', item: 109, titulo: 'Prazos conferidos por advogado', descricao: 'Os casos de referência do cálculo de prazos conferidos e assinados por um advogado.' },
  { chave: 'restauracao', item: 203, titulo: 'Restauração num computador novo', descricao: 'Trazer a cópia externa num computador limpo e conferir que tudo abriu.' },
  { chave: 'pentest', item: 137, titulo: 'Revisão de segurança externa', descricao: 'Antes de abrir o acesso pela internet.' },
] as const;

async function papel(c: pg.PoolClient) {
  return (await c.query<{ p: string }>('select app.papel_atual() p')).rows[0]!.p;
}

@Controller()
@UseGuards(ContextoGuard)
export class ImplantacaoController {
  constructor(private readonly banco: BancoService) {}

  private async demonstracao(escritorioId: string) {
    return this.banco.comoSistema(async (c) => (await c.query<{ existe: boolean; ativa: boolean; desta: boolean }>(
      `select exists (select 1 from app.escritorios where id = $1) existe,
              exists (select 1 from app.usuarios where escritorio_id = $1 and ativo) ativa,
              ($2::uuid = $1 or exists (select 1 from app.escritorios e join app.escritorios d on d.id = $1
                                         where e.id = $2 and e.grupo_id is not null and e.grupo_id = d.grupo_id)) desta`,
      [ESCRITORIO_DEMO, escritorioId])).rows[0]!);
  }

  @Get('implantacao')
  async situacao(@Contexto() ctx: ContextoRequisicao): Promise<Implantacao> {
    const demo = await this.demonstracao(ctx.escritorioId);
    const copia = await this.banco.comoSistema(async (c) => (await c.query<{ ativo: boolean; ok: boolean }>(
      `select coalesce((select (valor->>'ativo')::boolean from app.config_instalacao where chave = 'copia_externa'), false) ativo,
              coalesce((select (valor->>'ok')::boolean from app.config_instalacao where chave = 'copia_externa_situacao'), false) ok`)).rows[0]!);
    return this.banco.comEscritorio(ctx, async (c) => {
      if (!['socio_admin', 'coordenador'].includes(await papel(c))) throw new ForbiddenException('Somente sócio ou coordenação.');
      const v = (await c.query<Record<string, boolean | number>>(
        `select (select cnpj is not null from app.escritorios where id = app.tenant_atual()) escritorio,
                exists (select 1 from app.oabs) oabs,
                (select count(*) from app.usuarios where ativo) > 1 equipe,
                exists (select 1 from app.processos) processos,
                exists (select 1 from app.calendario_escritorio) feriados,
                exists (select 1 from app.config_email) email,
                (select totp_ativo or passkeys > 0 from auth.minha_seguranca()) dois_fatores,
                exists (select 1 from app.config_cobranca where asaas_chave_cifrada is not null) asaas,
                exists (select 1 from app.config_assinatura where zapsign_token_cifrado is not null) zapsign,
                exists (select 1 from app.login_externo where google_client_id is not null or microsoft_client_id is not null) login_externo,
                exists (select 1 from app.diarios_complementares where url_modelo is not null) diarios,
                exists (select 1 from app.conferencias_captura) captura_configurada,
                (select count(*)::int from (select dia from app.conferencias_captura where dia > current_date - 8
                   group by dia having coalesce(sum(jsonb_array_length(faltando)), 0) = 0 and count(*) filter (where erro is not null) = 0) d) captura_dias`)).rows[0]!;
      const marcas = new Map((await c.query<Marca & { chave: string }>(
        `select m.chave, m.situacao, m.observacao, m.marcado_em, u.nome por from app.implantacao_marcas m
           join app.usuarios u on u.id = m.marcado_por`)).rows.map((m) => [m.chave, { situacao: m.situacao, observacao: m.observacao, marcado_em: m.marcado_em, por: m.por }]));

      const autoPasso: Record<(typeof PASSOS)[number]['id'], boolean> = {
        escritorio: Boolean(v.escritorio), oabs: Boolean(v.oabs), equipe: Boolean(v.equipe), processos: Boolean(v.processos),
        feriados: Boolean(v.feriados), email: Boolean(v.email), copia_externa: copia.ativo && copia.ok,
        dois_fatores: Boolean(v.dois_fatores), demonstracao: !demo.existe || (!demo.ativa && !demo.desta),
      };
      const hospedado = process.env.SCIADV_HOSPEDADO === 'sim';
      const passos = PASSOS.filter((p) => !(hospedado && p.id === 'copia_externa')).map((p) => {
        const marca = marcas.get(`passo:${p.id}`) ?? null;
        return { ...p, automatico: autoPasso[p.id], marca, feito: autoPasso[p.id] || Boolean(marca) };
      });

      const sit = (b: unknown): Auto => (b ? 'configurado' : 'nao_configurado');
      const autoValidacao: Record<(typeof VALIDACOES)[number]['chave'], Auto> = {
        instalador: null, atualizacoes: null, piloto: null, prazos: null, restauracao: null, pentest: null,
        asaas: sit(v.asaas), zapsign: sit(v.zapsign), login_externo: sit(v.login_externo), diarios: sit(v.diarios),
        captura: Number(v.captura_dias) >= 7 ? 'testado' : sit(v.captura_configurada),
      };
      const validacoes = VALIDACOES.map((x) => {
        const marca = marcas.get(`validacao:${x.chave}`) ?? null;
        const auto = autoValidacao[x.chave];
        const situacao: Implantacao['validacoes'][number]['situacao'] = marca?.situacao === 'dispensado' ? 'dispensado'
          : marca || auto === 'testado' ? 'testado' : auto === 'configurado' ? 'configurado' : 'pendente';
        return { ...x, automatico: auto, marca, situacao, ...(x.chave === 'captura' ? { diasSemFalta: Number(v.captura_dias) } : {}) };
      });

      const feitos = passos.filter((p) => p.feito).length;
      const resolvidas = validacoes.filter((x) => x.situacao === 'testado' || x.situacao === 'dispensado').length;
      return {
        passos, validacoes,
        progresso: { passos: feitos, totalPassos: passos.length, validacoes: resolvidas, totalValidacoes: validacoes.length },
        primeirosPassosConcluidos: feitos === passos.length,
        demonstracao: { existe: demo.existe, ativa: demo.ativa, ehEsta: demo.desta },
      };
    });
  }

  /** Marca à mão um passo como feito/dispensado ou uma validação como testada/dispensada (sócio). Sem situação, desfaz. */
  @Post('implantacao/marcar')
  @HttpCode(200)
  async marcar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const chave = texto(b.chave, 'o item', { max: 60 })!;
    const [tipo, id] = chave.split(':') as [string, string | undefined];
    const valido = (tipo === 'passo' && PASSOS.some((p) => p.id === id)) || (tipo === 'validacao' && VALIDACOES.some((x) => x.chave === id));
    if (!valido) throw new BadRequestException('Item de implantação desconhecido.');
    const situacao = b.situacao == null || b.situacao === '' ? null
      : umDe(b.situacao, 'a situação', tipo === 'passo' ? (['feito', 'dispensado'] as const) : (['testado', 'dispensado'] as const))!;
    const observacao = texto(b.observacao, 'a observação', { max: 1000, obrigatorio: false }) ?? null;
    return this.banco.comEscritorio(ctx, async (c) => {
      if ((await papel(c)) !== 'socio_admin') throw new ForbiddenException('Somente o sócio administrador marca a implantação.');
      if (!situacao) await c.query('delete from app.implantacao_marcas where chave = $1', [chave]);
      else await c.query(
        `insert into app.implantacao_marcas (chave, situacao, observacao) values ($1, $2, $3)
         on conflict (escritorio_id, chave) do update set situacao = excluded.situacao, observacao = excluded.observacao,
           marcado_por = excluded.marcado_por, marcado_em = now()`, [chave, situacao, observacao]);
      return { chave, situacao };
    });
  }

  /** Apaga por inteiro o escritório de demonstração (205). Só o sócio de um escritório de verdade. */
  @Post('implantacao/apagar-demonstracao')
  @HttpCode(200)
  async apagarDemonstracao(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    if (String(b.confirmacao ?? '').trim().toUpperCase() !== 'APAGAR') throw new BadRequestException('Digite APAGAR para confirmar.');
    const p = await this.banco.comEscritorio(ctx, papel);
    if (p !== 'socio_admin') throw new ForbiddenException('Somente o sócio administrador apaga a demonstração.');
    const demo = await this.demonstracao(ctx.escritorioId);
    if (demo.desta) throw new ForbiddenException('Este é o escritório de demonstração: crie o escritório de verdade primeiro.');
    if (!demo.existe) return { linhas: 0 };
    const linhas = await this.banco.comoSistema(async (c) => Number((await c.query<{ n: number }>('select app.apagar_demonstracao() n')).rows[0]!.n));
    return { linhas };
  }

  // --- 207: termos de uso e política de privacidade ----------------------------------------

  @Get('termos')
  async termos(@Contexto() ctx: ContextoRequisicao): Promise<Termos> {
    return this.banco.comEscritorio(ctx, async (c) => ({
      versao: TERMOS_VERSAO,
      aceitoEm: (await c.query<{ aceito_em: string }>('select aceito_em from app.termos_aceites where usuario_id = app.usuario_atual() and versao = $1', [TERMOS_VERSAO])).rows[0]?.aceito_em ?? null,
    }));
  }

  @Post('termos/aceitar')
  @HttpCode(200)
  async aceitarTermos(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    if (b.versao !== TERMOS_VERSAO) throw new BadRequestException('Os termos mudaram: recarregue a página e leia a versão atual.');
    return this.banco.comEscritorio(ctx, async (c) => {
      await c.query('insert into app.termos_aceites (versao) values ($1) on conflict do nothing', [TERMOS_VERSAO]);
      return { versao: TERMOS_VERSAO };
    });
  }

  /** Quem aceitou a versão atual (sócio): para saber quem ainda falta. */
  @Get('termos/aceites')
  async aceites(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      if ((await papel(c)) !== 'socio_admin') throw new ForbiddenException('Somente o sócio administrador.');
      return (await c.query(
        `select u.nome, u.papel, t.aceito_em from app.usuarios u
           left join app.termos_aceites t on t.usuario_id = u.id and t.versao = $1
          where u.ativo order by t.aceito_em nulls first, u.nome`, [TERMOS_VERSAO])).rows;
    });
  }

  // --- 209: o que mudou na versão -------------------------------------------------------------

  /**
   * A primeira vez que a pessoa entra só registra a versão. Depois de uma atualização (versão
   * diferente da última vista), "mostrar" fica verdadeiro até ela ver as novidades.
   */
  @Get('novidades/situacao')
  async novidades(@Contexto() ctx: ContextoRequisicao, @Query('versao') versao?: string): Promise<SituacaoNovidades> {
    const atual = typeof versao === 'string' && /^[0-9A-Za-z.+-]{1,40}$/.test(versao) ? versao : null;
    if (!atual) return { mostrar: false, versaoVista: null };
    return this.banco.comEscritorio(ctx, async (c) => {
      const vista = (await c.query<{ versao: string }>('select versao from app.novidades_vistas where usuario_id = app.usuario_atual()')).rows[0]?.versao ?? null;
      if (!vista) await c.query('insert into app.novidades_vistas (versao) values ($1) on conflict do nothing', [atual]);
      return { mostrar: Boolean(vista) && vista !== atual, versaoVista: vista ?? atual };
    });
  }

  @Post('novidades/vista')
  @HttpCode(200)
  async novidadesVista(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const versao = texto(b.versao, 'a versão', { max: 40 })!;
    return this.banco.comEscritorio(ctx, async (c) => {
      await c.query(
        `insert into app.novidades_vistas (versao) values ($1)
         on conflict (usuario_id) do update set versao = excluded.versao, visto_em = now()`, [versao]);
      return { versao };
    });
  }
}
