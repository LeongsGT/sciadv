// Timbre e marca do escritório (backlog 423) e padrões de carimbo de páginas (431).
//
// O que sai do escritório tem de parecer do escritório: recibo, fatura, pauta, relatório ao cliente
// e o PDF do protocolo. Até aqui cada tela de impressão escrevia o nome do escritório do seu jeito,
// quando escrevia. O timbre passa a ser um cadastro só, lido por todas elas.

import { BadRequestException, Body, Controller, Get, NotFoundException, Post, UseGuards } from '@nestjs/common';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { guardarArquivo, lerArquivo } from '../arquivos.js';
import { exigirPermissao } from '../seguranca/senha.js';
import { texto, umDe, uuid } from '../validacao.js';
import { CAMPOS_DO_FORMATO, conferirPadrao, PADROES_CARIMBO, type PadraoCarimbo } from '../processos/carimbo.js';

/** O que o logo aceita. SVG entra porque imprime bem em qualquer tamanho; o resto é bitmap. */
const MIMES_LOGO = ['image/png', 'image/jpeg', 'image/svg+xml'];

/**
 * Chave de três estados: ligada, desligada, ou não dita (nulo, que mantém o que já estava). O
 * terceiro estado existe porque formulário de navegador não envia caixa desmarcada.
 */
function chave(v: unknown): boolean | null {
  if (v === undefined || v === null || v === '') return null;
  if (v === true || v === 'sim' || v === 'true' || v === 'on') return true;
  if (v === false || v === 'nao' || v === 'não' || v === 'false') return false;
  throw new BadRequestException('Responda sim ou não para onde o timbre aparece.');
}
const LIMITE_LOGO = 2 * 1024 * 1024;

interface LinhaTimbre {
  logo_storage_key: string | null; logo_mime: string | null; logo_bytes: number | null;
  logo_largura: number | null; logo_altura: number | null;
  cabecalho: string | null; rodape: string | null; cor: string | null;
  nas_impressoes: boolean; nos_relatorios: boolean; nas_pecas: boolean;
  no_portal: boolean; nos_emails: boolean;
  atualizado_em: Date | null; atualizado_por: string | null;
}

@Controller()
@UseGuards(ContextoGuard)
export class TimbreController {
  constructor(private readonly banco: BancoService) {}

  // --- 423: timbre -----------------------------------------------------------------------------

  /**
   * O timbre do escritório. Todo mundo lê: quem imprime o recibo precisa dele. A escrita é da
   * gestão, pela política restritiva da tabela.
   */
  @Get('timbre')
  async timbre(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const r = (await c.query<LinhaTimbre>(
        `select t.logo_storage_key, t.logo_mime, t.logo_bytes, t.logo_largura, t.logo_altura,
                t.cabecalho, t.rodape, t.cor, t.nas_impressoes, t.nos_relatorios, t.nas_pecas,
                t.no_portal, t.nos_emails,
                t.atualizado_em, u.nome atualizado_por
           from app.timbre t left join app.usuarios u on u.id = t.atualizado_por
          limit 1`)).rows[0];
      const e = (await c.query<{ nome: string; cnpj: string | null; cidade: string | null; uf: string | null }>(
        'select nome, cnpj, cidade, uf from app.escritorios where id = app.tenant_atual() limit 1')).rows[0];
      return {
        // O nome do escritório não é cadastro do timbre: vem de onde já estava, para não haver dois.
        escritorio: e ?? null,
        temLogo: Boolean(r?.logo_storage_key),
        timbre: r
          ? { ...r, logo_storage_key: undefined }
          : null,
        aviso: r
          ? null
          : 'O escritório ainda não cadastrou timbre. Até cadastrar, o que sai impresso leva só o nome e o CNPJ.',
      };
    });
  }

  /** O arquivo do logo, para a web mostrar na tela e embutir no PDF. */
  @Get('timbre/logo')
  async logo(@Contexto() ctx: ContextoRequisicao) {
    const linha = await this.banco.comEscritorio(ctx, async (c) =>
      (await c.query<{ logo_storage_key: string; logo_mime: string }>(
        'select logo_storage_key, logo_mime from app.timbre where logo_storage_key is not null limit 1')).rows[0]);
    if (!linha) throw new NotFoundException('Este escritório não tem logo cadastrado.');
    return {
      mime: linha.logo_mime,
      // Base64 porque o cliente da API fala JSON; a rota da web devolve os bytes ao navegador.
      conteudo: (await lerArquivo(linha.logo_storage_key)).toString('base64'),
    };
  }

  @Post('timbre')
  async salvarTimbre(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirPermissao(c, 'configuracoes', 'Só a gestão muda o timbre do escritório.');
      const cor = texto(b.cor, 'a cor da marca', { max: 7, obrigatorio: false });
      if (cor && !/^#[0-9A-Fa-f]{6}$/.test(cor)) {
        throw new BadRequestException('A cor precisa estar no formato #RRGGBB, por exemplo #1b4332.');
      }
      await c.query(
        `insert into app.timbre (escritorio_id, cabecalho, rodape, cor, nas_impressoes, nos_relatorios, nas_pecas, no_portal, nos_emails, atualizado_por)
         values (app.tenant_atual(), $1, $2, $3, coalesce($4, true), coalesce($5, true), coalesce($6, false), coalesce($7, true), coalesce($8, true), app.usuario_atual())
         on conflict (escritorio_id) do update set
           cabecalho = excluded.cabecalho, rodape = excluded.rodape, cor = excluded.cor,
           nas_impressoes = coalesce($4, app.timbre.nas_impressoes),
           nos_relatorios = coalesce($5, app.timbre.nos_relatorios),
           nas_pecas = coalesce($6, app.timbre.nas_pecas),
           no_portal = coalesce($7, app.timbre.no_portal),
           nos_emails = coalesce($8, app.timbre.nos_emails),
           atualizado_por = app.usuario_atual(), atualizado_em = now()`,
        [texto(b.cabecalho, 'o cabeçalho', { max: 500, obrigatorio: false }),
         texto(b.rodape, 'o rodapé', { max: 500, obrigatorio: false }), cor,
         // Campo ausente **mantém** o que estava, e não liga. Tratar ausente como "ligado" era uma
         // armadilha: caixa de seleção desmarcada não é enviada pelo navegador, então desmarcá-la
         // não desligava nada. Quem quer desligar manda "nao".
         chave(b.nasImpressoes), chave(b.nosRelatorios), chave(b.nasPecas),
         chave(b.noPortal), chave(b.nosEmails)]);
      return { ok: true as const };
    });
  }

  /**
   * Troca o logo. Guardado como arquivo cifrado, igual a qualquer documento — e não como bytes numa
   * coluna: o resto do sistema já sabe ler e cifrar arquivo, e o logo entra em PDF e em tela.
   */
  @Post('timbre/logo')
  async salvarLogo(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const mime = umDe(b.mime, 'o tipo da imagem', MIMES_LOGO)!;
    const dados = Buffer.from(typeof b.arquivoBase64 === 'string' ? b.arquivoBase64 : '', 'base64');
    if (!dados.length) throw new BadRequestException('Anexe a imagem do logo.');
    // O limite do logo é menor que o dos documentos de propósito: esta imagem entra em toda página
    // impressa, e um arquivo de 40 MB deixaria o PDF do protocolo impossível de enviar.
    if (dados.length > LIMITE_LOGO) {
      throw new BadRequestException(`A imagem tem ${(dados.length / 1024 / 1024).toFixed(1)} MB. O limite do logo é 2 MB — reduza antes de enviar.`);
    }
    const medida = this.medirImagem(dados, mime);
    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirPermissao(c, 'configuracoes', 'Só a gestão muda o logo do escritório.');
      const extensao = mime === 'image/svg+xml' ? 'svg' : mime === 'image/png' ? 'png' : 'jpg';
      const guardado = guardarArquivo(ctx.escritorioId, {
        arquivoNome: `logo-do-escritorio.${extensao}`, arquivoBase64: b.arquivoBase64, mime,
      }, 'a imagem do logo');
      await c.query(
        `insert into app.timbre (escritorio_id, logo_storage_key, logo_mime, logo_bytes, logo_largura, logo_altura, atualizado_por)
         values (app.tenant_atual(), $1, $2, $3, $4, $5, app.usuario_atual())
         on conflict (escritorio_id) do update set
           logo_storage_key = excluded.logo_storage_key, logo_mime = excluded.logo_mime,
           logo_bytes = excluded.logo_bytes, logo_largura = excluded.logo_largura,
           logo_altura = excluded.logo_altura,
           atualizado_por = app.usuario_atual(), atualizado_em = now()`,
        [guardado.chave, mime, guardado.tamanho, medida.largura, medida.altura]);
      return {
        ok: true as const,
        largura: medida.largura, altura: medida.altura,
        // Informativo: a tela avisa que o logo vai sair serrilhado antes de alguém descobrir no papel.
        aviso: medida.largura !== null && medida.largura < 300 && mime !== 'image/svg+xml'
          ? 'A imagem tem menos de 300 pontos de largura: no papel ela vai sair serrilhada. Se puder, envie uma maior ou um SVG.'
          : null,
      };
    });
  }

  /**
   * Largura e altura sem biblioteca de imagem: o projeto não tem nenhuma, e para PNG e JPEG o
   * cabeçalho basta. Quando não dá para ler, devolve nulo em vez de chutar — uma medida errada faria
   * a tela avisar coisa que não é.
   */
  private medirImagem(d: Buffer, mime: string): { largura: number | null; altura: number | null } {
    if (mime === 'image/png' && d.length > 24 && d.readUInt32BE(12) === 0x49484452) {
      return { largura: d.readUInt32BE(16), altura: d.readUInt32BE(20) };
    }
    if (mime === 'image/jpeg') {
      let i = 2;
      while (i + 9 < d.length) {
        if (d[i] !== 0xff) { i++; continue; }
        const marca = d[i + 1]!;
        // SOF0 a SOF3 e SOF5 a SOF15: o quadro traz a altura e a largura.
        if (marca >= 0xc0 && marca <= 0xcf && marca !== 0xc4 && marca !== 0xc8 && marca !== 0xcc) {
          return { altura: d.readUInt16BE(i + 5), largura: d.readUInt16BE(i + 7) };
        }
        i += 2 + d.readUInt16BE(i + 2);
      }
    }
    return { largura: null, altura: null };
  }

  // --- 431: padrões de carimbo -----------------------------------------------------------------

  /**
   * Os padrões de carimbo do escritório. Os dois de partida não são a regra de nenhum tribunal:
   * cada um pede de um jeito, e quem sabe qual é o escritório. Inventar aqui uma tabela de
   * "padrões oficiais" seria afirmar o que não se sabe.
   */
  @Get('carimbos')
  async carimbos(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => ({
      padroes: (await c.query(
        `select id, nome, sistema, formato, canto, margem::float8, tamanho_fonte::float8 "tamanhoFonte",
                primeiro_numero "primeiroNumero", pular_paginas "pularPaginas", prefixo, padrao
           from app.padroes_carimbo order by padrao desc, nome limit 100`)).rows,
      deOndePartir: Object.entries(PADROES_CARIMBO).map(([chave, p]) => ({ chave, ...p })),
      campos: CAMPOS_DO_FORMATO,
      aviso: 'Os padrões de partida são sugestões para duplicar e ajustar. Confira no sistema do seu tribunal como a numeração deve sair antes de protocolar em lote.',
    }));
  }

  @Post('carimbos')
  async salvarCarimbo(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    // Nome e sistema têm mínimo na tabela (2 caracteres cada), e `texto()` só impõe o máximo. Sem
    // esta conferência, um nome de uma letra passava daqui e voltava como erro cru do banco.
    const nome = texto(b.nome, 'o nome', { max: 80 })!;
    if (nome.length < 2) throw new BadRequestException('O nome do padrão precisa de ao menos 2 caracteres.');
    const sistema = texto(b.sistema, 'o sistema', { max: 40, obrigatorio: false });
    if (sistema !== null && sistema.length < 2) {
      throw new BadRequestException('O sistema precisa de ao menos 2 caracteres (ex.: PJe). Deixe em branco se não quiser dizer.');
    }
    const padrao: PadraoCarimbo = {
      formato: texto(b.formato, 'o formato', { max: 120 })!,
      canto: umDe(b.canto, 'o canto', ['inferior_direito', 'inferior_esquerdo', 'inferior_centro', 'superior_direito', 'superior_esquerdo'] as const)!,
      margem: Number(b.margem ?? 16),
      tamanhoFonte: Number(b.tamanhoFonte ?? 8),
      primeiroNumero: Number(b.primeiroNumero ?? 1),
      pularPaginas: Array.isArray(b.pularPaginas) ? b.pularPaginas.map(Number) : [],
      prefixo: texto(b.prefixo, 'o prefixo', { max: 80, obrigatorio: false }) ?? null,
    };
    // Confere aqui, com a mesma função que o gerador de PDF usa: padrão inválido tem de ser recusado
    // no cadastro, e não na hora de protocolar, quando o prazo está vencendo. Ela guarda também os
    // tetos de margem, fonte e primeiro número — os mesmos da tabela —, então nada que passe daqui
    // bate nos `check` do banco.
    const problemas = conferirPadrao(padrao);
    if (problemas.length) throw new BadRequestException(problemas.join(' '));

    return this.banco.comEscritorio(ctx, async (c) => {
      await exigirPermissao(c, 'configuracoes', 'Só a gestão cadastra padrão de carimbo.');
      const id = uuid(b.id, 'o padrão', { obrigatorio: false });
      const ehPadrao = b.padrao === true;
      // O nome é único por escritório. Conferir antes devolve português; sem isto o segundo padrão
      // com o mesmo nome voltava como o erro 23505 do banco, que não diz nada a ninguém.
      if ((await c.query('select 1 from app.padroes_carimbo where nome = $1 and ($2::uuid is null or id <> $2)',
        [nome, id])).rowCount) {
        throw new BadRequestException(`Já existe um padrão de carimbo chamado "${nome}".`);
      }
      // Um preferido por escritório: o índice único parcial garante, e tirar o anterior antes evita
      // que a pessoa receba um erro de banco por ter marcado o segundo.
      if (ehPadrao) await c.query('update app.padroes_carimbo set padrao = false where padrao');
      const r = id
        ? await c.query<{ id: string }>(
            `update app.padroes_carimbo set nome = $2, sistema = $3, formato = $4, canto = $5, margem = $6,
                    tamanho_fonte = $7, primeiro_numero = $8, pular_paginas = $9, prefixo = $10, padrao = $11
               where id = $1 returning id`,
            [id, nome, sistema,
             padrao.formato, padrao.canto, padrao.margem, padrao.tamanhoFonte, padrao.primeiroNumero,
             padrao.pularPaginas, padrao.prefixo, ehPadrao])
        : await c.query<{ id: string }>(
            `insert into app.padroes_carimbo (nome, sistema, formato, canto, margem, tamanho_fonte,
                                              primeiro_numero, pular_paginas, prefixo, padrao)
             values ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) returning id`,
            [nome, sistema,
             padrao.formato, padrao.canto, padrao.margem, padrao.tamanhoFonte, padrao.primeiroNumero,
             padrao.pularPaginas, padrao.prefixo, ehPadrao]);
      if (!r.rows[0]) throw new NotFoundException('Padrão de carimbo não encontrado.');
      return { id: r.rows[0].id };
    });
  }
}
