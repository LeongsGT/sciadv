import { BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, Patch, Post, Query, UseGuards } from '@nestjs/common';
import type pg from 'pg';
import { Contexto, ContextoGuard, type ContextoRequisicao, exigirGestor } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { data as lerData, texto, umDe, uuid } from '../validacao.js';

/**
 * Arquivo físico (backlog 422) e malote/protocolo de balcão (backlog 425).
 *
 * As duas perguntas que o escritório de papel faz todo dia e que nenhuma tela respondia: "onde
 * está a pasta do Marcos?" e "o que saiu no malote de hoje, e voltou protocolado?". O empréstimo
 * da pasta é histórico, não um campo "com quem está", porque o que a auditoria pergunta depois é
 * quem estava com ela em março. O malote é a remessa; o item é a peça, e é o item que recebe o
 * número do protocolo — "cumprido" sem número é afirmação que ninguém confere.
 *
 * O QR Code da etiqueta é desenhado na interface web: aqui só sai o que ele carrega.
 */

/**
 * Alfabeto do código da pasta: 32 símbolos sem par ambíguo. Fora O e 0, I e 1 (e também L, que no
 * manuscrito vira 1, e U, que ditado se confunde com O). O que sobra se lê ao telefone sem
 * "é a letra ou o número?", e se escreve à mão na lombada sem virar outro código.
 */
const ALFABETO = '23456789ABCDEFGHJKMNPQRSTVWXYZ';
/**
 * Formato: PF-XXXXX (prefixo que diz o que é, e cinco símbolos sorteados). São 24 milhões de
 * combinações por escritório — sorteado em vez de sequencial de propósito: código sequencial
 * convida a adivinhar o vizinho, e a pasta 0001 some sem ninguém notar o buraco. Curto para caber
 * na etiqueta e para ser ditado de uma vez: "PF, K7M2Q".
 */
function sortearCodigo(): string {
  let fim = '';
  for (let i = 0; i < 5; i++) fim += ALFABETO[Math.floor(Math.random() * ALFABETO.length)];
  return `PF-${fim}`;
}

const ESTADOS_PASTA = ['no_lugar', 'emprestada', 'em_transito', 'arquivo_morto', 'devolvida_cliente', 'descartada'] as const;
/** Estados que a tela troca à mão. 'emprestada' sai do empréstimo e 'descartada' do descarte. */
const ESTADOS_A_MAO = ['no_lugar', 'em_transito', 'arquivo_morto', 'devolvida_cliente'] as const;
const ESPECIES_MALOTE = ['malote', 'protocolo_balcao', 'correio', 'transportadora', 'motoboy'] as const;
const ESTADOS_MALOTE = ['aberto', 'em_transito', 'entregue', 'voltou', 'extraviado'] as const;
const ESTADOS_ITEM = ['pendente', 'protocolado', 'recusado', 'voltou_sem_protocolo'] as const;

const dia = (iso: string) => iso.slice(0, 10).split('-').reverse().join('/');

/** Caminho do local: lista de níveis, do geral ao específico, no máximo seis. */
function lerCaminho(v: unknown): string[] | null {
  if (v === undefined || v === null) return null;
  if (!Array.isArray(v)) throw new BadRequestException('O caminho do local deve ser uma lista de níveis: prédio, sala, armário, prateleira.');
  const niveis = v.map((n) => texto(n, 'o nível do caminho', { max: 60 })!);
  if (niveis.length > 6) throw new BadRequestException('O caminho do local tem no máximo seis níveis.');
  return niveis;
}

function inteiroOpcional(v: unknown, campo: string, min: number, max: number): number | null {
  if (v === undefined || v === null || v === '') return null;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min || n > max) throw new BadRequestException(`${campo} deve ser um número inteiro entre ${min} e ${max}.`);
  return n;
}

const papelDe = async (c: pg.PoolClient) =>
  (await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel;

@Controller('arquivo-fisico')
@UseGuards(ContextoGuard)
export class ArquivoFisicoController {
  constructor(private readonly banco: BancoService) {}

  // --- Locais do arquivo ------------------------------------------------------------------------

  /** Os lugares onde o papel mora, com quantas pastas estão em cada um. */
  @Get('locais')
  async locais(@Contexto() ctx: ContextoRequisicao, @Query('incluirInativos') incluirInativos?: string) {
    const todos = incluirInativos === '1' || incluirInativos === 'true';
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select l.id, l.nome, l.caminho, l.endereco, l.guardiao, l.capacidade, l.observacao, l.ativo,
              count(p.id) filter (where p.estado <> 'descartada')::int pastas,
              count(p.id) filter (where p.estado = 'emprestada')::int emprestadas
         from app.locais_arquivo l
         left join app.pastas_fisicas p on p.local_id = l.id
        where ($1::boolean or l.ativo)
        group by l.id
        order by l.nome
        limit 500`, [todos])).rows);
  }

  @Post('locais')
  async criarLocal(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const nome = texto(b.nome, 'o nome do local', { max: 80 })!;
    const caminho = lerCaminho(b.caminho) ?? [];
    const endereco = texto(b.endereco, 'o endereço', { max: 300, obrigatorio: false });
    const guardiao = texto(b.guardiao, 'quem guarda', { max: 200, obrigatorio: false });
    const capacidade = inteiroOpcional(b.capacidade, 'A capacidade', 1, 100_000);
    const observacao = texto(b.observacao, 'a observação', { max: 1000, obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => {
      // A RLS (política so_gestao) também recusa, mas erro de banco cru não explica nada a ninguém.
      exigirGestor(await papelDe(c));
      if ((await c.query('select 1 from app.locais_arquivo where nome = $1', [nome])).rowCount) {
        throw new BadRequestException(`Já existe um local chamado "${nome}".`);
      }
      return (await c.query(
        `insert into app.locais_arquivo (nome, caminho, endereco, guardiao, capacidade, observacao)
         values ($1, $2, $3, $4, $5, $6) returning id, nome, caminho, ativo`,
        [nome, caminho, endereco, guardiao, capacidade, observacao])).rows[0];
    });
  }

  @Patch('locais/:id')
  async alterarLocal(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const alvo = uuid(id, 'o local')!;
    const campos: string[] = [];
    const valores: unknown[] = [alvo];
    const por = (coluna: string, valor: unknown) => { valores.push(valor); campos.push(`${coluna} = $${valores.length}`); };
    if (b.nome !== undefined) por('nome', texto(b.nome, 'o nome do local', { max: 80 }));
    if (b.caminho !== undefined) por('caminho', lerCaminho(b.caminho) ?? []);
    if (b.endereco !== undefined) por('endereco', texto(b.endereco, 'o endereço', { max: 300, obrigatorio: false }));
    if (b.guardiao !== undefined) por('guardiao', texto(b.guardiao, 'quem guarda', { max: 200, obrigatorio: false }));
    if (b.capacidade !== undefined) por('capacidade', inteiroOpcional(b.capacidade, 'A capacidade', 1, 100_000));
    if (b.observacao !== undefined) por('observacao', texto(b.observacao, 'a observação', { max: 1000, obrigatorio: false }));
    if (b.ativo !== undefined) por('ativo', b.ativo === true || b.ativo === 'true');
    if (!campos.length) throw new BadRequestException('Nada para alterar no local.');
    const linha = await this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor(await papelDe(c));
      return (await c.query(
        `update app.locais_arquivo set ${campos.join(', ')} where id = $1 returning id, nome, caminho, ativo`, valores)).rows[0];
    });
    if (!linha) throw new NotFoundException('Local do arquivo não encontrado.');
    return linha;
  }

  /** Apagar o local não pode fazer pasta sumir do mapa: primeiro se diz onde as pastas vão ficar. */
  @Delete('locais/:id')
  async apagarLocal(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string) {
    const alvo = uuid(id, 'o local')!;
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor(await papelDe(c));
      const local = (await c.query<{ nome: string }>('select nome from app.locais_arquivo where id = $1', [alvo])).rows[0];
      if (!local) throw new NotFoundException('Local do arquivo não encontrado.');
      const { dentro } = (await c.query<{ dentro: number }>(
        `select count(*)::int dentro from app.pastas_fisicas where local_id = $1 and estado <> 'descartada'`, [alvo])).rows[0]!;
      if (dentro) {
        throw new BadRequestException(
          `"${local.nome}" ainda guarda ${dentro} ${dentro === 1 ? 'pasta' : 'pastas'}. Mude ${dentro === 1 ? 'ela' : 'elas'} de lugar antes de apagar o local, ou desative o local para não aparecer em novas pastas.`);
      }
      await c.query('delete from app.locais_arquivo where id = $1', [alvo]);
      return { ok: true };
    });
  }

  // --- Pastas físicas ---------------------------------------------------------------------------

  /** A estante: o que existe, onde está, e de quem é. */
  @Get('pastas')
  async pastas(
    @Contexto() ctx: ContextoRequisicao,
    @Query('localId') localId?: string,
    @Query('estado') estado?: string,
    @Query('busca') busca?: string,
  ) {
    const onde: string[] = [];
    const valores: unknown[] = [];
    if (localId) { valores.push(uuid(localId, 'o local')); onde.push(`p.local_id = $${valores.length}`); }
    if (estado) { valores.push(umDe(estado, 'o estado da pasta', ESTADOS_PASTA)); onde.push(`p.estado = $${valores.length}`); }
    if (busca) {
      // Busca por código (como está na etiqueta), por número do processo (com ou sem pontuação) e
      // por nome do cliente: são as três coisas que a pessoa tem na mão ao procurar a pasta.
      valores.push(`%${busca.trim().slice(0, 80)}%`);
      valores.push(`%${busca.replace(/\D/g, '')}%`);
      const digitos = `$${valores.length}`;
      const livre = `$${valores.length - 1}`;
      onde.push(`(p.codigo ilike ${livre} or coalesce(p.descricao, '') ilike ${livre} or coalesce(pe.nome, '') ilike ${livre}`
        + ` or (length(${digitos}) > 2 and coalesce(pr.numero_cnj, '') like ${digitos}))`);
    }
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select p.id, p.codigo, p.descricao, p.volumes, p.estado, p.local_id, l.nome local,
              l.caminho local_caminho, p.processo_id, app.cnj_formatar(pr.numero_cnj) numero_cnj,
              p.pessoa_id, pe.nome cliente, p.descartada_em::text descartada_em, p.descarte_motivo,
              e.devolver_ate::text devolver_ate, coalesce(u.nome, e.quem_externo) com_quem
         from app.pastas_fisicas p
         left join app.locais_arquivo l on l.id = p.local_id
         left join app.processos pr on pr.id = p.processo_id
         left join app.pessoas pe on pe.id = p.pessoa_id
         left join app.pasta_emprestimos e on e.pasta_id = p.id and e.devolvida_em is null
         left join app.usuarios u on u.id = e.usuario_id
        ${onde.length ? `where ${onde.join(' and ')}` : ''}
        order by p.codigo
        limit 500`, valores)).rows);
  }

  @Post('pastas')
  async criarPasta(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const processoId = uuid(b.processoId, 'o processo', { obrigatorio: false });
    const pessoaId = uuid(b.pessoaId, 'o cliente', { obrigatorio: false });
    const descricao = texto(b.descricao, 'a descrição da pasta', { max: 200, obrigatorio: false });
    if (!processoId && !pessoaId && !descricao) {
      throw new BadRequestException('Diga de que é a pasta: um processo, um cliente, ou uma descrição (contratos do escritório, por exemplo).');
    }
    if (descricao && descricao.length < 3) throw new BadRequestException('A descrição da pasta precisa de ao menos 3 letras.');
    const localId = uuid(b.localId, 'o local', { obrigatorio: false });
    const volumes = inteiroOpcional(b.volumes, 'Os volumes', 1, 99) ?? 1;
    return this.banco.comEscritorio(ctx, async (c) => {
      // Código sorteado: na colisão (rara) sorteia de novo, em vez de devolver erro à pessoa.
      for (let tentativa = 0; tentativa < 10; tentativa++) {
        const codigo = sortearCodigo();
        if ((await c.query('select 1 from app.pastas_fisicas where codigo = $1', [codigo])).rowCount) continue;
        return (await c.query(
          `insert into app.pastas_fisicas (codigo, processo_id, pessoa_id, descricao, local_id, volumes)
           values ($1, $2, $3, $4, $5, $6) returning id, codigo, estado, volumes`,
          [codigo, processoId, pessoaId, descricao, localId, volumes])).rows[0];
      }
      throw new BadRequestException('Não consegui gerar o código da pasta agora. Tente de novo.');
    });
  }

  @Patch('pastas/:id')
  async alterarPasta(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const alvo = uuid(id, 'a pasta')!;
    const campos: string[] = [];
    const valores: unknown[] = [alvo];
    const por = (coluna: string, valor: unknown) => { valores.push(valor); campos.push(`${coluna} = $${valores.length}`); };
    if (b.localId !== undefined) por('local_id', uuid(b.localId, 'o local', { obrigatorio: false }));
    let descricaoNova: string | null | undefined;
    if (b.descricao !== undefined) {
      descricaoNova = texto(b.descricao, 'a descrição da pasta', { max: 200, obrigatorio: false });
      // O mesmo mínimo que vale ao criar a pasta: o banco exige entre 3 e 200.
      if (descricaoNova && descricaoNova.length < 3) throw new BadRequestException('A descrição da pasta precisa de ao menos 3 letras.');
      por('descricao', descricaoNova);
    }
    if (b.volumes !== undefined) por('volumes', inteiroOpcional(b.volumes, 'Os volumes', 1, 99) ?? 1);
    if (b.estado !== undefined) {
      const estado = umDe(b.estado, 'o estado da pasta', ESTADOS_A_MAO);
      if (estado === null) throw new BadRequestException('Escolha o estado da pasta.');
      por('estado', estado);
    }
    if (!campos.length) throw new BadRequestException('Nada para alterar na pasta.');
    const linha = await this.banco.comEscritorio(ctx, async (c) => {
      const atual = (await c.query<{ estado: string; codigo: string; processo_id: string | null; pessoa_id: string | null }>(
        'select estado, codigo, processo_id, pessoa_id from app.pastas_fisicas where id = $1', [alvo])).rows[0];
      if (!atual) throw new NotFoundException('Pasta não encontrada.');
      // Apagar a descrição de uma pasta que não é de processo nem de cliente deixaria a pasta sem
      // ser de nada — o banco recusa, e ninguém acharia a pasta depois.
      if (descricaoNova === null && !atual.processo_id && !atual.pessoa_id) {
        throw new BadRequestException(`A pasta ${atual.codigo} só é identificada pela descrição: apagando a descrição ela não é de nada. Escreva outra descrição, ou ligue a pasta a um processo ou a um cliente.`);
      }
      if (b.estado !== undefined && atual.estado === 'emprestada') {
        throw new BadRequestException(`A pasta ${atual.codigo} está emprestada: registre a devolução antes de mudar o estado dela.`);
      }
      if (atual.estado === 'descartada') throw new BadRequestException(`A pasta ${atual.codigo} foi descartada: o registro dela não muda mais.`);
      return (await c.query(
        `update app.pastas_fisicas set ${campos.join(', ')} where id = $1 returning id, codigo, estado, volumes, local_id`, valores)).rows[0];
    });
    return linha;
  }

  /** A pasta por dentro: o que é, onde está, e todo o histórico de quem a levou. */
  @Get('pastas/:id')
  async pasta(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string) {
    const alvo = uuid(id, 'a pasta')!;
    return this.banco.comEscritorio(ctx, async (c) => {
      const pasta = (await c.query(
        `select p.id, p.codigo, p.descricao, p.volumes, p.estado, p.local_id, l.nome local, l.caminho local_caminho,
                l.endereco local_endereco, l.guardiao local_guardiao, p.processo_id,
                app.cnj_formatar(pr.numero_cnj) numero_cnj, p.pessoa_id, pe.nome cliente,
                p.descartada_em::text descartada_em, p.descarte_motivo, p.criado_em
           from app.pastas_fisicas p
           left join app.locais_arquivo l on l.id = p.local_id
           left join app.processos pr on pr.id = p.processo_id
           left join app.pessoas pe on pe.id = p.pessoa_id
          where p.id = $1`, [alvo])).rows[0];
      if (!pasta) throw new NotFoundException('Pasta não encontrada.');
      const emprestimos = (await c.query(
        `select e.id, coalesce(u.nome, e.quem_externo) com_quem, e.usuario_id, e.quem_externo,
                e.retirada_em, e.devolver_ate::text devolver_ate, e.devolvida_em, r.nome recebida_por, e.motivo
           from app.pasta_emprestimos e
           left join app.usuarios u on u.id = e.usuario_id
           left join app.usuarios r on r.id = e.recebida_por
          where e.pasta_id = $1
          order by e.retirada_em desc
          limit 200`, [alvo])).rows;
      return { ...pasta, emprestimos };
    });
  }

  /** O que a etiqueta precisa. O QR Code é desenhado na web a partir do código — aqui não sai imagem. */
  @Get('pastas/:id/etiqueta')
  async etiqueta(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string) {
    const alvo = uuid(id, 'a pasta')!;
    const linha = await this.banco.comEscritorio(ctx, async (c) => (await c.query<{
      codigo: string; volumes: number; descricao: string | null; numero_cnj: string | null;
      cliente: string | null; local: string | null; local_caminho: string[] | null; escritorio: string;
    }>(
      `select p.codigo, p.volumes, p.descricao, app.cnj_formatar(pr.numero_cnj) numero_cnj, pe.nome cliente,
              l.nome local, l.caminho local_caminho, esc.nome escritorio
         from app.pastas_fisicas p
         join app.escritorios esc on esc.id = p.escritorio_id
         left join app.locais_arquivo l on l.id = p.local_id
         left join app.processos pr on pr.id = p.processo_id
         left join app.pessoas pe on pe.id = p.pessoa_id
        where p.id = $1`, [alvo])).rows[0]);
    if (!linha) throw new NotFoundException('Pasta não encontrada.');
    const caminho = linha.local_caminho ?? [];
    return {
      codigo: linha.codigo,
      // O que a pasta é, numa linha: é o que quem acha a pasta na mesa precisa ler.
      titulo: linha.numero_cnj ?? linha.cliente ?? linha.descricao ?? linha.codigo,
      detalhe: linha.numero_cnj ? (linha.cliente ?? linha.descricao) : (linha.numero_cnj ?? linha.descricao),
      cliente: linha.cliente,
      numeroCnj: linha.numero_cnj,
      volumes: linha.volumes,
      local: linha.local,
      localCaminho: caminho,
      ondeFica: [linha.local, ...caminho].filter(Boolean).join(' › ') || null,
      escritorio: linha.escritorio,
    };
  }

  /** Descarte de papel: data e motivo, porque o descarte é o que não dá para desfazer. */
  @Post('pastas/:id/descartar')
  async descartar(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const alvo = uuid(id, 'a pasta')!;
    const motivo = texto(b.motivo, 'o motivo do descarte', { max: 500 })!;
    if (motivo.length < 3) throw new BadRequestException('Escreva o motivo do descarte: é ele que explica o descarte depois.');
    const quando = lerData(b.descartadaEm, 'a data do descarte', { obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => {
      const pasta = (await c.query<{ codigo: string; estado: string }>(
        'select codigo, estado from app.pastas_fisicas where id = $1', [alvo])).rows[0];
      if (!pasta) throw new NotFoundException('Pasta não encontrada.');
      if (pasta.estado === 'descartada') throw new BadRequestException(`A pasta ${pasta.codigo} já está descartada.`);
      if (pasta.estado === 'emprestada') {
        throw new BadRequestException(`A pasta ${pasta.codigo} está emprestada: ela precisa voltar antes de ser descartada.`);
      }
      return (await c.query(
        `update app.pastas_fisicas
            set estado = 'descartada', descartada_em = coalesce($2::date, current_date), descarte_motivo = $3
          where id = $1 returning id, codigo, estado, descartada_em::text descartada_em`,
        [alvo, quando, motivo])).rows[0];
    });
  }

  // --- Empréstimo da pasta ----------------------------------------------------------------------

  @Post('pastas/:id/emprestar')
  async emprestar(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const alvo = uuid(id, 'a pasta')!;
    const usuarioId = uuid(b.usuarioId, 'quem está levando', { obrigatorio: false });
    const quemExterno = texto(b.quemExterno, 'quem está levando', { max: 200, obrigatorio: false });
    if (!usuarioId && !quemExterno) throw new BadRequestException('Diga quem está levando a pasta: alguém da equipe, ou o nome de quem é de fora.');
    if (usuarioId && quemExterno) throw new BadRequestException('A pasta vai com uma pessoa só: escolha alguém da equipe ou escreva o nome de quem é de fora.');
    if (quemExterno && quemExterno.length < 3) throw new BadRequestException('Escreva o nome de quem está levando a pasta.');
    const devolverAte = lerData(b.devolverAte, 'a data de devolução', { obrigatorio: false });
    const motivo = texto(b.motivo, 'o motivo', { max: 500, obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => {
      const pasta = (await c.query<{ codigo: string; estado: string }>(
        'select codigo, estado from app.pastas_fisicas where id = $1', [alvo])).rows[0];
      if (!pasta) throw new NotFoundException('Pasta não encontrada.');
      if (pasta.estado === 'descartada') throw new BadRequestException(`A pasta ${pasta.codigo} foi descartada: não há o que emprestar.`);
      // Uma pasta não está com duas pessoas. O banco também recusa (índice único), mas quem está na
      // tela precisa saber com quem ela está e desde quando — é essa a resposta útil.
      const aberto = (await c.query<{ com_quem: string; retirada_em: Date; devolver_ate: string | null }>(
        `select coalesce(u.nome, e.quem_externo) com_quem, e.retirada_em, e.devolver_ate::text devolver_ate
           from app.pasta_emprestimos e left join app.usuarios u on u.id = e.usuario_id
          where e.pasta_id = $1 and e.devolvida_em is null`, [alvo])).rows[0];
      if (aberto) {
        throw new BadRequestException(
          `A pasta ${pasta.codigo} está com ${aberto.com_quem} desde ${dia(aberto.retirada_em.toISOString())}`
          + `${aberto.devolver_ate ? `, para devolver até ${dia(aberto.devolver_ate)}` : ''}. Registre a devolução antes de emprestar de novo.`);
      }
      const emprestimo = (await c.query<{ id: string }>(
        `insert into app.pasta_emprestimos (pasta_id, usuario_id, quem_externo, devolver_ate, motivo)
         values ($1, $2, $3, $4, $5) returning id`,
        [alvo, usuarioId, quemExterno, devolverAte, motivo])).rows[0]!;
      await c.query(`update app.pastas_fisicas set estado = 'emprestada' where id = $1`, [alvo]);
      await c.query('select audit.evento($1, $2, $3, $4)', [ctx.escritorioId, ctx.usuarioId, 'pasta_emprestada',
        JSON.stringify({ pasta_id: alvo, codigo: pasta.codigo, usuario_id: usuarioId, quem_externo: quemExterno, devolver_ate: devolverAte })]);
      return { id: emprestimo.id, codigo: pasta.codigo, estado: 'emprestada', devolverAte };
    });
  }

  @Post('pastas/:id/devolver')
  async devolver(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const alvo = uuid(id, 'a pasta')!;
    const observacao = texto(b.observacao, 'a observação', { max: 500, obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => {
      const pasta = (await c.query<{ codigo: string }>('select codigo from app.pastas_fisicas where id = $1', [alvo])).rows[0];
      if (!pasta) throw new NotFoundException('Pasta não encontrada.');
      const fechado = (await c.query<{ id: string; com_quem: string }>(
        `update app.pasta_emprestimos e
            set devolvida_em = now(), recebida_por = app.usuario_atual(),
                motivo = case when $2::text is null then motivo else coalesce(motivo || ' | ', '') || $2 end
          where e.pasta_id = $1 and e.devolvida_em is null
          returning e.id, coalesce((select nome from app.usuarios u where u.id = e.usuario_id), e.quem_externo) com_quem`,
        [alvo, observacao])).rows[0];
      if (!fechado) throw new BadRequestException(`A pasta ${pasta.codigo} não está emprestada: não há devolução a registrar.`);
      await c.query(`update app.pastas_fisicas set estado = 'no_lugar' where id = $1`, [alvo]);
      return { id: fechado.id, codigo: pasta.codigo, estado: 'no_lugar', devolvidaPor: fechado.com_quem };
    });
  }

  /** O que a tela usa para cobrar: pasta fora do lugar com data de devolução vencida ou chegando. */
  @Get('a-devolver')
  async aDevolver(@Contexto() ctx: ContextoRequisicao, @Query('dias') dias?: string) {
    const janela = Math.min(180, Math.max(0, Number(dias) || 7));
    return this.banco.comEscritorio(ctx, async (c) => {
      const itens = (await c.query(
        `select e.id, p.id pasta_id, p.codigo, p.descricao, app.cnj_formatar(pr.numero_cnj) numero_cnj,
                pe.nome cliente, l.nome local, coalesce(u.nome, e.quem_externo) com_quem,
                e.retirada_em, e.devolver_ate::text devolver_ate,
                (current_date - e.devolver_ate)::int dias_de_atraso
           from app.pasta_emprestimos e
           join app.pastas_fisicas p on p.id = e.pasta_id
           left join app.locais_arquivo l on l.id = p.local_id
           left join app.processos pr on pr.id = p.processo_id
           left join app.pessoas pe on pe.id = p.pessoa_id
           left join app.usuarios u on u.id = e.usuario_id
          where e.devolvida_em is null and e.devolver_ate is not null
            and e.devolver_ate <= current_date + $1::int
          order by e.devolver_ate
          limit 300`, [janela])).rows as { dias_de_atraso: number }[];
      return {
        dias: janela,
        atrasadas: itens.filter((i) => i.dias_de_atraso > 0).length,
        itens: itens.map((i) => ({ ...i, situacao: i.dias_de_atraso > 0 ? 'atrasada' : 'a vencer' })),
      };
    });
  }

  // --- Malote e protocolo de balcão -------------------------------------------------------------

  @Get('malotes')
  async malotes(
    @Contexto() ctx: ContextoRequisicao,
    @Query('estado') estado?: string,
    @Query('abertos') abertos?: string,
  ) {
    const onde: string[] = [];
    const valores: unknown[] = [];
    if (estado) { valores.push(umDe(estado, 'o estado do malote', ESTADOS_MALOTE)); onde.push(`m.estado = $${valores.length}`); }
    if (abertos === '1' || abertos === 'true') onde.push('m.voltou_em is null');
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      `select m.id, m.numero, m.destino, m.especie, m.estado, m.rastreio, m.saiu_em,
              m.previsto_para::text previsto_para, m.voltou_em, m.observacao,
              coalesce(u.nome, m.portador_externo) portador, r.nome recebido_por,
              count(i.id)::int itens,
              count(i.id) filter (where i.estado = 'pendente')::int pendentes,
              count(i.id) filter (where i.estado = 'protocolado')::int protocolados
         from app.malotes m
         left join app.usuarios u on u.id = m.portador_id
         left join app.usuarios r on r.id = m.recebido_por
         left join app.malote_itens i on i.malote_id = m.id
        ${onde.length ? `where ${onde.join(' and ')}` : ''}
        group by m.id, u.nome, r.nome
        order by m.numero desc
        limit 200`, valores)).rows);
  }

  @Post('malotes')
  async criarMalote(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const destino = texto(b.destino, 'o destino', { max: 200 })!;
    if (destino.length < 2) throw new BadRequestException('Escreva o destino do malote (o fórum, o cartório, a comarca).');
    const portadorId = uuid(b.portadorId, 'o portador', { obrigatorio: false });
    const portadorExterno = texto(b.portadorExterno, 'o portador', { max: 200, obrigatorio: false });
    if (!portadorId && !portadorExterno) throw new BadRequestException('Diga quem está levando: alguém da equipe, ou o nome do motoboy/transportadora.');
    if (portadorId && portadorExterno) throw new BadRequestException('O malote vai com um portador só: escolha alguém da equipe ou escreva o nome de quem é de fora.');
    if (portadorExterno && portadorExterno.length < 3) throw new BadRequestException('Escreva o nome de quem está levando o malote.');
    const especie = umDe(b.especie, 'a espécie', ESPECIES_MALOTE, { obrigatorio: false }) ?? 'malote';
    const rastreio = texto(b.rastreio, 'o rastreio', { max: 60, obrigatorio: false });
    if (rastreio && rastreio.length < 5) throw new BadRequestException('O código de rastreio parece curto demais: confira o que veio do Correios ou da transportadora.');
    const previstoPara = lerData(b.previstoPara, 'a data prevista', { obrigatorio: false });
    const observacao = texto(b.observacao, 'a observação', { max: 2000, obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => (await c.query(
      // O número é do gatilho (sequencial por escritório): nulo aqui é "me dê o próximo".
      `insert into app.malotes (numero, destino, portador_id, portador_externo, especie, rastreio, previsto_para, observacao)
       values (null, $1, $2, $3, $4, $5, $6, $7)
       returning id, numero, destino, especie, estado, saiu_em`,
      [destino, portadorId, portadorExterno, especie, rastreio, previstoPara, observacao])).rows[0]);
  }

  @Get('malotes/:id')
  async malote(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string) {
    const alvo = uuid(id, 'o malote')!;
    return this.banco.comEscritorio(ctx, async (c) => {
      const malote = (await c.query(
        `select m.id, m.numero, m.destino, m.especie, m.estado, m.rastreio, m.saiu_em,
                m.previsto_para::text previsto_para, m.voltou_em, m.observacao, m.portador_id, m.portador_externo,
                coalesce(u.nome, m.portador_externo) portador, r.nome recebido_por
           from app.malotes m
           left join app.usuarios u on u.id = m.portador_id
           left join app.usuarios r on r.id = m.recebido_por
          where m.id = $1`, [alvo])).rows[0];
      if (!malote) throw new NotFoundException('Malote não encontrado.');
      const itens = (await c.query(
        `select i.id, i.descricao, i.estado, i.processo_id, app.cnj_formatar(pr.numero_cnj) numero_cnj,
                i.pasta_id, pa.codigo pasta, i.documento_id, i.prazo_id, pz.descricao prazo,
                i.comprovante_id, i.protocolado_em::text protocolado_em, i.numero_protocolo,
                i.motivo_recusa, i.criado_em
           from app.malote_itens i
           left join app.processos pr on pr.id = i.processo_id
           left join app.pastas_fisicas pa on pa.id = i.pasta_id
           left join app.prazos pz on pz.id = i.prazo_id
          where i.malote_id = $1
          order by i.criado_em
          limit 500`, [alvo])).rows;
      return { ...malote, itens };
    });
  }

  @Patch('malotes/:id')
  async alterarMalote(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const alvo = uuid(id, 'o malote')!;
    const estado = b.estado === undefined ? null : umDe(b.estado, 'o estado do malote', ESTADOS_MALOTE);
    const observacao = b.observacao === undefined ? undefined : texto(b.observacao, 'a observação', { max: 2000, obrigatorio: false });
    const voltou = b.voltou === true || b.voltou === 'true';
    const recebidoPor = uuid(b.recebidoPor, 'quem recebeu', { obrigatorio: false });
    const rastreio = b.rastreio === undefined ? undefined : texto(b.rastreio, 'o rastreio', { max: 60, obrigatorio: false });
    const previstoPara = b.previstoPara === undefined ? undefined : lerData(b.previstoPara, 'a data prevista', { obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => {
      const atual = (await c.query<{ numero: number; estado: string; observacao: string | null }>(
        'select numero, estado, observacao from app.malotes where id = $1', [alvo])).rows[0];
      if (!atual) throw new NotFoundException('Malote não encontrado.');
      // Extraviado sem explicação é o estado que gera responsabilidade e não diz nada: o banco
      // recusa, e aqui se diz por quê antes de chegar lá. O que vale é o estado que o malote terá
      // depois desta alteração, e a observação que vai sobrar: quem apaga o texto de um malote já
      // extraviado está desfazendo justamente a explicação que sustenta a cobrança.
      const estadoFinal = estado ?? atual.estado;
      const observacaoFinal = observacao === undefined ? atual.observacao : observacao;
      if (estadoFinal === 'extraviado' && !observacaoFinal) {
        throw new BadRequestException(`Para dar o malote ${atual.numero} por extraviado, escreva o que aconteceu: é esse texto que sustenta a cobrança depois.`);
      }
      const campos: string[] = [];
      const valores: unknown[] = [alvo];
      const por = (coluna: string, valor: unknown) => { valores.push(valor); campos.push(`${coluna} = $${valores.length}`); };
      if (estado) por('estado', estado);
      if (observacao !== undefined) por('observacao', observacao);
      if (rastreio !== undefined) por('rastreio', rastreio);
      if (previstoPara !== undefined) por('previsto_para', previstoPara);
      if (recebidoPor) por('recebido_por', recebidoPor);
      // "Voltou" é a hora do retorno, e quem recebeu de volta é quem está na tela, se ninguém disser.
      if (voltou || estado === 'voltou') {
        campos.push('voltou_em = coalesce(voltou_em, now())');
        if (!recebidoPor) campos.push('recebido_por = coalesce(recebido_por, app.usuario_atual())');
      }
      if (!campos.length) throw new BadRequestException('Nada para alterar no malote.');
      const linha = (await c.query(
        `update app.malotes set ${campos.join(', ')} where id = $1
         returning id, numero, estado, voltou_em, observacao`, valores)).rows[0];
      if (estado === 'extraviado' && atual.estado !== 'extraviado') {
        await c.query('select audit.evento($1, $2, $3, $4)', [ctx.escritorioId, ctx.usuarioId, 'malote_extraviado',
          JSON.stringify({ malote_id: alvo, numero: atual.numero })]);
      }
      return linha;
    });
  }

  @Post('malotes/:id/itens')
  async criarItem(@Contexto() ctx: ContextoRequisicao, @Param('id') id: string, @Body() b: Record<string, unknown>) {
    const alvo = uuid(id, 'o malote')!;
    const descricao = texto(b.descricao, 'o que está indo', { max: 300 })!;
    if (descricao.length < 3) throw new BadRequestException('Escreva o que está indo no malote (a peça, a pasta, o documento).');
    const processoId = uuid(b.processoId, 'o processo', { obrigatorio: false });
    const pastaId = uuid(b.pastaId, 'a pasta', { obrigatorio: false });
    const documentoId = uuid(b.documentoId, 'o documento', { obrigatorio: false });
    const prazoId = uuid(b.prazoId, 'o prazo', { obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => {
      const malote = (await c.query<{ numero: number; voltou: boolean }>(
        'select numero, voltou_em is not null voltou from app.malotes where id = $1', [alvo])).rows[0];
      if (!malote) throw new NotFoundException('Malote não encontrado.');
      // Malote que já voltou não recebe peça nova: a remessa é do dia em que saiu.
      if (malote.voltou) throw new BadRequestException(`O malote ${malote.numero} já voltou. Abra um malote novo para o que vai sair agora.`);
      return (await c.query(
        `insert into app.malote_itens (malote_id, descricao, processo_id, pasta_id, documento_id, prazo_id)
         values ($1, $2, $3, $4, $5, $6) returning id, descricao, estado`,
        [alvo, descricao, processoId, pastaId, documentoId, prazoId])).rows[0];
    });
  }

  /** A volta do balcão: protocolado (com número e data), recusado (com motivo), ou voltou sem nada. */
  @Patch('malotes/:id/itens/:itemId')
  async alterarItem(
    @Contexto() ctx: ContextoRequisicao,
    @Param('id') id: string,
    @Param('itemId') itemId: string,
    @Body() b: Record<string, unknown>,
  ) {
    const alvo = uuid(id, 'o malote')!;
    const item = uuid(itemId, 'o item')!;
    const estado = b.estado === undefined ? null : umDe(b.estado, 'o estado do item', ESTADOS_ITEM);
    const numeroProtocolo = texto(b.numeroProtocolo, 'o número do protocolo', { max: 80, obrigatorio: false });
    const protocoladoEm = lerData(b.protocoladoEm, 'a data do protocolo', { obrigatorio: false });
    const motivoRecusa = texto(b.motivoRecusa, 'o motivo da recusa', { max: 1000, obrigatorio: false });
    const comprovanteId = uuid(b.comprovanteId, 'o comprovante', { obrigatorio: false });
    const descricao = b.descricao === undefined ? undefined : texto(b.descricao, 'o que está indo', { max: 300 });
    if (estado === 'protocolado' && !numeroProtocolo) {
      throw new BadRequestException('Protocolado sem o número do protocolo não dá: é esse número que alguém confere depois no tribunal.');
    }
    if (estado === 'recusado' && (!motivoRecusa || motivoRecusa.length < 3)) {
      throw new BadRequestException('Escreva por que o balcão recusou: sem isso ninguém sabe o que corrigir para protocolar de novo.');
    }
    return this.banco.comEscritorio(ctx, async (c) => {
      const atual = (await c.query<{ id: string }>(
        'select id from app.malote_itens where id = $1 and malote_id = $2', [item, alvo])).rows[0];
      if (!atual) throw new NotFoundException('Item do malote não encontrado.');
      const campos: string[] = [];
      const valores: unknown[] = [item];
      const por = (coluna: string, valor: unknown) => { valores.push(valor); campos.push(`${coluna} = $${valores.length}`); };
      if (descricao !== undefined) por('descricao', descricao);
      if (numeroProtocolo !== null) por('numero_protocolo', numeroProtocolo);
      if (comprovanteId) por('comprovante_id', comprovanteId);
      if (estado) {
        por('estado', estado);
        // A coluna da data e o estado andam juntos (o banco exige): protocolado tem data, o resto não.
        if (estado === 'protocolado') por('protocolado_em', protocoladoEm ?? new Date().toISOString().slice(0, 10));
        else campos.push('protocolado_em = null');
        por('motivo_recusa', estado === 'recusado' ? motivoRecusa : null);
      }
      if (!campos.length) throw new BadRequestException('Nada para alterar no item do malote.');
      // Quem disse que isto foi protocolado: é a resposta que a coluna existe para dar, e ela só
      // serve se for gravada em toda alteração do item.
      campos.push('atualizado_por = app.usuario_atual()', 'atualizado_em = now()');
      return (await c.query(
        `update app.malote_itens set ${campos.join(', ')} where id = $1
         returning id, descricao, estado, numero_protocolo, protocolado_em::text protocolado_em, motivo_recusa`, valores)).rows[0];
    });
  }
}
