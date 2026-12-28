import { createHash } from 'node:crypto';
import { Injectable, Logger } from '@nestjs/common';
import { calcularPrazo } from '@sciadv/prazos';
import { BancoService } from '../banco/banco.service.js';
import { CalendarioService } from '../calendario/calendario.service.js';
import { ErroDiario, localizar, paginasDoPdf, urlDaEdicao, type AlvoNome, type AlvoOab } from './diario.js';
import { imagensDoPdf, reconhecer } from '../documentos/ocr.js';

export { ErroDiario, paginasDoPdf };

// Diários fora do DJEN (backlog 45). A leitura automática roda de hora em hora para as edições de
// hoje e dos dois dias anteriores; SCIADV_DIARIOS_INTERVALO_MS muda o intervalo (testes).
const INTERVALO_MS = Number(process.env.SCIADV_DIARIOS_INTERVALO_MS) || 60 * 60 * 1000;
const LIMITE_PDF = 80 * 1024 * 1024;
const FALHAS_PARA_AVISAR = 3;

export type ResultadoLeitura = { status: 'lida' | 'sem_edicao' | 'erro'; paginas: number; encontradas: number; novas: number; mensagem: string };

@Injectable()
export class DiariosService {
  private readonly log = new Logger('Diários');
  private ultimaRodada = 0;
  private rodando = false;

  constructor(private readonly banco: BancoService, private readonly calendario: CalendarioService) {}

  /** Baixa a edição de uma data. null: não há edição (fim de semana, feriado, ainda não saiu). */
  async baixar(urlModelo: string, data: string): Promise<Buffer | null> {
    let r: Response;
    try {
      r = await fetch(urlDaEdicao(urlModelo, data), { signal: AbortSignal.timeout(60_000), headers: { 'user-agent': 'SciAdv' } });
    } catch {
      throw new ErroDiario('Não foi possível acessar o site do diário.');
    }
    if (r.status === 404 || r.status === 410) return null;
    if (!r.ok) throw new ErroDiario(`O site do diário respondeu com erro ${r.status}.`);
    const dados = Buffer.from(await r.arrayBuffer());
    if (dados.length > LIMITE_PDF) throw new ErroDiario('A edição passa de 80 MB.');
    // Alguns sites devolvem uma página HTML ("edição não encontrada") em vez de 404.
    if (dados.subarray(0, 5).toString('latin1') !== '%PDF-') return null;
    return dados;
  }

  /**
   * Lê uma edição: baixa (ou usa o PDF enviado), procura as OABs e os nomes monitorados e cria as
   * intimações. Lê, fecha a conexão, faz o trabalho pesado e só então grava (uma conexão por vez).
   */
  async lerEdicao(diarioId: string, data: string, origem: 'automatica' | 'manual', pdf?: Buffer): Promise<ResultadoLeitura> {
    const d = await this.banco.comoSistema(async (c) => (await c.query<{
      id: string; escritorio_id: string; nome: string; url_modelo: string | null; tribunal_sigla: string | null; criado_por: string; hoje: string;
    }>(
      `select d.id, d.escritorio_id, d.nome, d.url_modelo, d.tribunal_sigla, d.criado_por, (now() at time zone e.fuso_horario)::date::text hoje
         from app.diarios_complementares d join app.escritorios e on e.id = d.escritorio_id where d.id = $1`, [diarioId])).rows[0]);
    if (!d) throw new ErroDiario('Diário não encontrado.');

    let paginas: string[];
    try {
      const dados = pdf ?? (d.url_modelo ? await this.baixar(d.url_modelo, data) : null);
      if (!dados) {
        if (!pdf && !d.url_modelo) throw new ErroDiario('Este diário não tem endereço: envie o PDF da edição.');
        // Edição de hoje que ainda não saiu: não marca, para tentar de novo mais tarde.
        if (data < d.hoje) await this.registrar(diarioId, d.escritorio_id, data, origem, 'sem_edicao', 0, 0, null);
        return { status: 'sem_edicao', paginas: 0, encontradas: 0, novas: 0, mensagem: `Não há edição de ${data.split('-').reverse().join('/')} no site do diário.` };
      }
      paginas = await paginasDoPdf(dados);
      // Diário escaneado (só imagem): lê pelo OCR, página a página.
      if (paginas.join('').replace(/\s/g, '').length < 50 && process.env.SCIADV_OCR !== 'desligado') {
        const imagens = await imagensDoPdf(dados);
        if (imagens.length) paginas = await Promise.all(imagens.map((img) => reconhecer([img])));
      }
    } catch (erro) {
      const mensagem = erro instanceof ErroDiario ? erro.message : `Não foi possível ler o PDF (${(erro as Error).message}).`;
      await this.registrar(diarioId, d.escritorio_id, data, origem, 'erro', 0, 0, mensagem);
      return { status: 'erro', paginas: 0, encontradas: 0, novas: 0, mensagem };
    }

    const alvos = await this.banco.comoSistema(async (c) => ({
      oabs: (await c.query<AlvoOab & { usuario_id: string | null }>(
        'select id, numero, uf::text uf, usuario_id from app.oabs where escritorio_id = $1', [d.escritorio_id])).rows,
      nomes: (await c.query<AlvoNome>('select id, nome from app.nomes_monitorados where escritorio_id = $1 and monitorar', [d.escritorio_id])).rows,
    }));
    const trechos = localizar(paginas, alvos.oabs, alvos.nomes);

    const novas = await this.banco.comoSistema(async (c) => {
      const tribunalId = d.tribunal_sigla
        ? (await c.query<{ id: number }>('select id from ref.tribunais where sigla = $1', [d.tribunal_sigla])).rows[0]?.id ?? null : null;
      const eventos = await this.calendario.eventos(c, data, tribunalId, null, null, d.escritorio_id);
      const publicacao = calcularPrazo({ dataDisponibilizacao: data, quantidade: 1, unidade: 'dias_uteis', eventos }).dataPublicacao;
      let novas = 0;
      const avisar = new Set<string>();
      for (const t of trechos) {
        const fonte = JSON.stringify([{ provedor: 'diario', diario: d.nome, diario_id: d.id, data, pagina: t.pagina }]);
        const hash = createHash('sha256').update(`${t.numeroCnj ?? ''}|${data}|${t.texto.replace(/\s+/g, ' ').toLowerCase()}`).digest('hex');
        const pub = await c.query<{ id: string }>(
          `insert into ingest.publicacoes (hash_dedup, numero_cnj, tribunal_id, orgao, tipo_comunicacao, data_disponibilizacao, data_publicacao,
                                           teor, oabs_citadas, nomes_citados, fontes)
           values ($1, $2, $3, $4, 'Publicação em diário', $5, $6, $7, $8, $9, $10)
           on conflict (hash_dedup) do update set fontes = ingest.publicacoes.fontes
           returning id`,
          [hash, t.numeroCnj, tribunalId, d.nome, data, publicacao, t.texto,
            alvos.oabs.filter((o) => t.oabIds.includes(o.id)).map((o) => `${o.numero}/${o.uf}`),
            alvos.nomes.filter((n) => t.nomeIds.includes(n.id)).map((n) => n.nome), fonte]);
        const processo = t.numeroCnj
          ? (await c.query<{ id: string }>('select id from app.processos where escritorio_id = $1 and numero_cnj = $2', [d.escritorio_id, t.numeroCnj])).rows[0]?.id ?? null
          : null;
        // Mesmo critério do DJEN: OAB encontrada ou processo da carteira entram pendentes; só o nome, "verificar".
        const criterio = t.oabIds.length ? 'oab_uf' : processo ? 'cnj_carteira' : 'incerto';
        const r = await c.query(
          `insert into app.intimacoes (escritorio_id, publicacao_id, processo_id, oab_id, nome_monitorado_id, diario_id, numero_cnj, orgao,
                                       tipo_comunicacao, data_disponibilizacao, data_publicacao, teor, criterio_match, status, fontes)
           values ($1, $2, $3, $4, $5, $6, $7, $8, 'Publicação em diário', $9, $10, $11, $12, $13, $14)
           on conflict (escritorio_id, publicacao_id) do nothing returning id`,
          [d.escritorio_id, pub.rows[0]!.id, processo, t.oabIds[0] ?? null, t.oabIds.length ? null : t.nomeIds[0] ?? null, d.id,
            t.numeroCnj, d.nome, data, publicacao, t.texto, criterio, criterio === 'incerto' ? 'verificar' : 'pendente', fonte]);
        if (r.rowCount) {
          novas++;
          for (const o of alvos.oabs) if (t.oabIds.includes(o.id) && o.usuario_id) avisar.add(o.usuario_id);
        }
      }
      if (novas) {
        if (!avisar.size) {
          for (const u of (await c.query<{ id: string }>(
            `select id from app.usuarios where escritorio_id = $1 and ativo and papel in ('socio_admin', 'coordenador')`, [d.escritorio_id])).rows) avisar.add(u.id);
        }
        for (const u of avisar) {
          await c.query(
            `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, chave_dedup)
             values ($1, $2, 'alto', 'nova_intimacao', $3, $4, $5) on conflict (escritorio_id, destinatario_id, chave_dedup) do nothing`,
            [d.escritorio_id, u, `${novas} nova(s) publicação(ões) no ${d.nome}`,
              `Edição de ${data.split('-').reverse().join('/')}: as publicações chegaram à Central de Intimações.`, `diario:${d.id}:${data}:${novas}`]);
        }
      }
      return novas;
    });
    await this.registrar(diarioId, d.escritorio_id, data, origem, 'lida', paginas.length, trechos.length, null);
    return {
      status: 'lida', paginas: paginas.length, encontradas: trechos.length, novas,
      mensagem: `Edição lida (${paginas.length} página(s)): ${trechos.length} publicação(ões) com OAB ou nome monitorado, ${novas} nova(s).`,
    };
  }

  private async registrar(diarioId: string, escritorioId: string, data: string, origem: string, status: string, paginas: number, encontradas: number, erro: string | null) {
    await this.banco.comoSistema(async (c) => {
      await c.query(
        `insert into app.diario_edicoes (escritorio_id, diario_id, data, origem, status, paginas, encontradas, erro)
         values ($1, $2, $3, $4, $5, $6, $7, $8)
         on conflict (diario_id, data) do update set origem = excluded.origem, status = excluded.status, paginas = excluded.paginas,
           encontradas = excluded.encontradas, erro = excluded.erro, criado_em = now()`,
        [escritorioId, diarioId, data, origem, status, paginas, encontradas, erro]);
      const d = (await c.query<{ falhas_seguidas: number; nome: string; criado_por: string }>(
        `update app.diarios_complementares set ultima_leitura_em = now(), ultimo_erro = $2,
                falhas_seguidas = case when $2::text is null then 0 else falhas_seguidas + 1 end
          where id = $1 returning falhas_seguidas, nome, criado_por`, [diarioId, erro])).rows[0];
      if (d && erro && d.falhas_seguidas === FALHAS_PARA_AVISAR) {
        await c.query(
          `insert into app.alertas (escritorio_id, destinatario_id, nivel, tipo, titulo, corpo, chave_dedup)
           values ($1, $2, 'alto', 'captura_falhando', $3, $4, $5) on conflict (escritorio_id, destinatario_id, chave_dedup) do nothing`,
          [escritorioId, d.criado_por, `Leitura do ${d.nome} falhando`,
            `As últimas ${FALHAS_PARA_AVISAR} leituras falharam (${erro}). Confira o endereço do diário em Configurações ou envie o PDF da edição.`,
            `diario_falhando:${diarioId}:${data}`]);
      }
    });
  }

  /** Leitura automática: edições de hoje e dos 2 dias anteriores que ainda não foram lidas. */
  async lerPendentes(): Promise<void> {
    if (this.rodando || Date.now() - this.ultimaRodada < INTERVALO_MS) return;
    this.rodando = true;
    this.ultimaRodada = Date.now();
    try {
      const pendentes = await this.banco.comoSistema(async (c) => (await c.query<{ id: string; data: string }>(
        `select d.id, x.data::text data
           from app.diarios_complementares d
           join app.escritorios e on e.id = d.escritorio_id
           cross join lateral generate_series((now() at time zone e.fuso_horario)::date - 2, (now() at time zone e.fuso_horario)::date, interval '1 day') x(data)
          where d.ativo and d.url_modelo is not null
            -- Site fora do ar por horas: depois de 10 falhas, tenta de 6 em 6 horas em vez de parar de vez.
            and (d.falhas_seguidas < 10 or d.ultima_leitura_em is null or d.ultima_leitura_em < now() - interval '6 hours')
            -- "Sem edição" pode ter sido uma página de manutenção: dentro da janela de 3 dias, confere
            -- de novo depois de 6 horas, para não perder a edição que saiu atrasada.
            and not exists (select 1 from app.diario_edicoes ed where ed.diario_id = d.id and ed.data = x.data::date
                               and ed.status <> 'erro' and not (ed.status = 'sem_edicao' and ed.criado_em < now() - interval '6 hours'))
          order by x.data limit 30`)).rows);
      for (const p of pendentes) {
        try {
          await this.lerEdicao(p.id, p.data, 'automatica');
        } catch (erro) {
          this.log.warn(`Diário ${p.id} (${p.data}): ${(erro as Error).message}`);
        }
      }
    } finally {
      this.rodando = false;
    }
  }
}
