import { BadRequestException, Body, Controller, HttpCode, Injectable, Logger, NotFoundException, Param, ParseUUIDPipe, Post, UseGuards } from '@nestjs/common';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { paginasDoPdf } from '../captura/diario.js';
import { htmlParaTexto } from '../captura/texto.js';
import { salvarDocumento } from '../documentos/salvar.js';
import { buscarPublico, ErroEnderecoInterno } from '../rede-publica.js';

// Inteiro teor das publicações (backlog 50): o link que o DJEN traz para o documento no tribunal.
const LIMITE = 30 * 1024 * 1024;
const LOGIN = /(captcha|digite (a|sua) senha|fa[çc]a (o )?login|acesso restrito|certificado digital|autentica[çc][ãa]o)/i;

export type ResultadoTeor = { status: 'obtido' | 'indisponivel' | 'erro'; mensagem: string; documentoId?: string | null };
type Lida = { tipo: 'pdf'; dados: Buffer; texto: string } | { tipo: 'html'; texto: string };

/** Link de outro computador da rede do escritório não é baixado (o link vem de fora). */
function linkPermitido(url: string): boolean {
  let u: URL;
  try { u = new URL(url); } catch { return false; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
  if (process.env.SCIADV_INTEIRO_TEOR_LOCAL === 'sim') return true;
  const h = u.hostname.replace(/^\[|\]$/g, '');
  return !(h === 'localhost' || /^(127|10|0)\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || /^169\.254\./.test(h) || h === '::1' || /^f[cd]/i.test(h) || !h.includes('.'));
}

export async function baixarTeor(url: string): Promise<Lida> {
  if (!linkPermitido(url)) throw new Error('Link inválido para o inteiro teor.');
  const r = await buscarPublico(url, { signal: AbortSignal.timeout(30_000), headers: { 'user-agent': 'SciAdv', accept: 'application/pdf,text/html;q=0.9,*/*;q=0.5' } },
    { permitirInterno: process.env.SCIADV_INTEIRO_TEOR_LOCAL === 'sim' })
    .catch((e: Error) => { throw e instanceof ErroEnderecoInterno ? new Error('Link inválido para o inteiro teor.') : e; });
  if (!r.ok) throw new Error(r.status === 401 || r.status === 403 ? 'O tribunal exige login para abrir o inteiro teor.' : `O tribunal respondeu com erro ${r.status}.`);
  const dados = Buffer.from(await r.arrayBuffer());
  if (dados.length > LIMITE) throw new Error('O arquivo do inteiro teor passa de 30 MB.');
  if (dados.subarray(0, 5).toString('latin1') === '%PDF-') {
    return { tipo: 'pdf', dados, texto: (await paginasDoPdf(dados)).join('\n').trim() };
  }
  return { tipo: 'html', texto: htmlParaTexto(dados.toString('utf8')) };
}

@Injectable()
export class InteiroTeorService {
  private readonly log = new Logger('Inteiro teor');
  private rodando = false;

  constructor(private readonly banco: BancoService) {}

  /** Grava o resultado (e o PDF nos documentos do processo, quando há processo). */
  private async gravar(intimacaoId: string, lida: Lida | null, falha: { status: 'indisponivel' | 'erro'; mensagem: string } | null, quem: string | null): Promise<ResultadoTeor> {
    return this.banco.comoSistema(async (c) => {
      const i = (await c.query<{ escritorio_id: string; processo_id: string | null; data: string; responsavel: string | null }>(
        `select i.escritorio_id, i.processo_id, to_char(i.data_disponibilizacao, 'DD/MM/YYYY') data,
                coalesce($2::uuid, pr.responsavel_id, (select u.id from app.usuarios u where u.escritorio_id = i.escritorio_id and u.ativo and u.papel = 'socio_admin' order by u.criado_em limit 1)) responsavel
           from app.intimacoes i left join app.processos pr on pr.id = i.processo_id where i.id = $1`, [intimacaoId, quem])).rows[0];
      if (!i) throw new NotFoundException('Intimação não encontrada.');
      if (falha) {
        await c.query(`update app.intimacoes set inteiro_teor_status = $2, inteiro_teor_mensagem = $3, inteiro_teor_em = now() where id = $1`,
          [intimacaoId, falha.status, falha.mensagem]);
        return { status: falha.status, mensagem: falha.mensagem };
      }
      let documentoId: string | null = null;
      if (lida!.tipo === 'pdf' && i.processo_id && i.responsavel) {
        documentoId = await salvarDocumento(c, {
          escritorioId: i.escritorio_id, processoId: i.processo_id, pessoaId: null, tipo: 'decisao',
          descricao: `Inteiro teor da publicação de ${i.data}`, nome: `inteiro-teor-${i.data.replace(/\//g, '-')}.pdf`,
          mime: 'application/pdf', dados: lida!.dados, enviadoPor: i.responsavel,
        });
      }
      const semTexto = !lida!.texto;
      const mensagem = semTexto
        ? 'PDF sem texto (documento digitalizado): abra o arquivo nos documentos do processo.'
        : `Inteiro teor obtido${documentoId ? ' e guardado nos documentos do processo' : ''}.`;
      await c.query(
        `update app.intimacoes set inteiro_teor = $2, inteiro_teor_status = 'obtido', inteiro_teor_mensagem = $3, inteiro_teor_em = now(),
                inteiro_teor_documento_id = coalesce($4, inteiro_teor_documento_id) where id = $1`,
        [intimacaoId, lida!.texto.slice(0, 500_000) || null, mensagem, documentoId]);
      return { status: 'obtido', mensagem, documentoId };
    });
  }

  /** Baixa o link da publicação. Lê, fecha a conexão, baixa e só então grava. */
  async buscar(intimacaoId: string, quem: string | null): Promise<ResultadoTeor> {
    const fontes = await this.banco.comoSistema(async (c) => (await c.query<{ fontes: { link?: string | null }[] }>(
      'select fontes from app.intimacoes where id = $1', [intimacaoId])).rows[0]?.fontes);
    if (!fontes) throw new NotFoundException('Intimação não encontrada.');
    const link = fontes.map((f) => f.link).find((l): l is string => !!l);
    if (!link) return this.gravar(intimacaoId, null, { status: 'indisponivel', mensagem: 'A publicação não traz link para o inteiro teor. Se tiver o PDF, envie aqui.' }, quem);
    let lida: Lida;
    try {
      lida = await baixarTeor(link);
    } catch (erro) {
      const msg = (erro as Error).name === 'TimeoutError' ? 'O site do tribunal não respondeu.' : (erro as Error).message;
      return this.gravar(intimacaoId, null, { status: /login/.test(msg) ? 'indisponivel' : 'erro', mensagem: msg }, quem);
    }
    if (lida.tipo === 'html' && (LOGIN.test(lida.texto) || lida.texto.length < 400)) {
      return this.gravar(intimacaoId, null, { status: 'indisponivel', mensagem: 'O tribunal pede login (ou não mostra o documento) no link. Baixe o PDF pelo sistema do tribunal e envie aqui.' }, quem);
    }
    return this.gravar(intimacaoId, lida, null, quem);
  }

  /** PDF do inteiro teor enviado pela pessoa. */
  async enviado(intimacaoId: string, dados: Buffer, quem: string): Promise<ResultadoTeor> {
    if (dados.subarray(0, 5).toString('latin1') !== '%PDF-') throw new BadRequestException('Envie o inteiro teor em PDF.');
    if (dados.length > LIMITE) throw new BadRequestException('O PDF pode ter no máximo 30 MB.');
    const texto = (await paginasDoPdf(dados)).join('\n').trim();
    return this.gravar(intimacaoId, { tipo: 'pdf', dados, texto }, null, quem);
  }

  /** Automático: publicações recentes com link e texto curto (só o resumo), 10 por rodada. */
  async buscarPendentes(): Promise<void> {
    if (this.rodando || process.env.SCIADV_INTEIRO_TEOR === 'desligado') return;
    this.rodando = true;
    try {
      const ids = await this.banco.comoSistema(async (c) => (await c.query<{ id: string }>(
        `select i.id from app.intimacoes i
          where i.criado_em > now() - interval '7 days'
            -- Site do tribunal fora do ar (erro) tenta de novo depois de 3 horas, dentro dos 7 dias.
            and (i.inteiro_teor_status is null or (i.inteiro_teor_status = 'erro' and i.inteiro_teor_em < now() - interval '3 hours'))
            and exists (select 1 from jsonb_array_elements(i.fontes) f where coalesce(f->>'link', '') <> '')
            and (length(i.teor) < 1500 or i.teor ~* '(inteiro teor|link|anexo|documento dispon)')
          order by i.inteiro_teor_status nulls first, i.criado_em desc limit 10`)).rows.map((r) => r.id));
      for (const id of ids) {
        await this.buscar(id, null).catch(async (erro) => {
          this.log.warn(`${id}: ${(erro as Error).message}`);
          // Sem isso o status ficava vazio e a mesma intimação voltava em toda rodada, ocupando a fila.
          await this.banco.comoSistema((c) => c.query(
            `update app.intimacoes set inteiro_teor_status = 'erro', inteiro_teor_mensagem = $2, inteiro_teor_em = now() where id = $1`,
            [id, 'Falha ao guardar o inteiro teor. Tentaremos de novo.'])).catch(() => undefined);
        });
      }
    } finally {
      this.rodando = false;
    }
  }
}

@Controller('intimacoes')
@UseGuards(ContextoGuard)
export class InteiroTeorController {
  constructor(private readonly banco: BancoService, private readonly servico: InteiroTeorService) {}

  /** Confere que a pessoa enxerga a intimação (RLS, inclusive sigilo do processo). */
  private async visivel(ctx: ContextoRequisicao, id: string) {
    await this.banco.comEscritorio(ctx, async (c) => {
      if (!(await c.query('select 1 from app.intimacoes where id = $1', [id])).rowCount) throw new NotFoundException('Intimação não encontrada.');
    });
  }

  @Post(':id/inteiro-teor')
  @HttpCode(200)
  async buscar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string) {
    await this.visivel(ctx, id);
    return this.servico.buscar(id, ctx.usuarioId);
  }

  @Post(':id/inteiro-teor/enviar')
  @HttpCode(200)
  async enviar(@Contexto() ctx: ContextoRequisicao, @Param('id', ParseUUIDPipe) id: string, @Body() b: Record<string, unknown>) {
    const dados = Buffer.from(typeof b.arquivoBase64 === 'string' ? b.arquivoBase64 : '', 'base64');
    if (!dados.length) throw new BadRequestException('Anexe o PDF do inteiro teor.');
    await this.visivel(ctx, id);
    return this.servico.enviado(id, dados, ctx.usuarioId);
  }
}
