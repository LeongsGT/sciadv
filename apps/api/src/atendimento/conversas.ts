import type pg from 'pg';

// Escrita da caixa de atendimento (backlog 301 e 307), em funções soltas e não num serviço, para
// o WhatsApp, o portal, o e-mail e a tela do atendimento usarem o mesmo caminho sem que os
// serviços passem a depender um do outro.

export type Canal = 'whatsapp' | 'email' | 'portal' | 'telefone' | 'presencial';

export interface NovaMensagem {
  pessoaId: string;
  canal: Canal;
  texto: string;
  processoId?: string | null;
  externoId?: string | null;
  anexo?: { tipo: string; nome: string; documentoId?: string | null } | null;
  autorId?: string | null;        // quem do escritório escreveu (só na saída)
  erro?: string | null;
  conversaId?: string | null;     // quando quem chama já sabe a conversa
  assunto?: string | null;
}

/**
 * A conversa aberta da pessoa naquele canal, criando se não houver. Uma por pessoa e canal
 * (índice `conversas_abertas`): a mensagem nova entra na conversa que já está aberta, em vez de
 * espalhar o mesmo assunto em várias.
 */
export async function garantirConversa(
  c: pg.PoolClient,
  escritorioId: string,
  o: { pessoaId: string; canal: Canal; processoId?: string | null; oportunidadeId?: string | null; assunto?: string | null; atendenteId?: string | null },
): Promise<{ id: string; nova: boolean }> {
  // Conversa resolvida há poucos dias e a pessoa volta a escrever: é o mesmo assunto, reabre. Mais
  // tarde do que isso, começa uma conversa nova, para o histórico não virar um fio sem fim.
  const recente = await c.query<{ id: string }>(
    `update app.conversas set estado = 'aberta', resolvida_em = null
      where id = (select id from app.conversas
                   where escritorio_id = $1 and pessoa_id = $2 and canal = $3
                     and estado = 'resolvida' and resolvida_em > now() - interval '7 days'
                   order by resolvida_em desc limit 1)
        and not exists (select 1 from app.conversas x
                         where x.escritorio_id = $1 and x.pessoa_id = $2 and x.canal = $3 and x.estado <> 'resolvida')
      returning id`, [escritorioId, o.pessoaId, o.canal]);
  if (recente.rows[0]) return { id: recente.rows[0].id, nova: false };
  const r = await c.query<{ id: string; nova: boolean }>(
    `insert into app.conversas (escritorio_id, pessoa_id, canal, processo_id, oportunidade_id, assunto, atendente_id)
     values ($1, $2, $3, $4, $5, $6, $7)
     on conflict (escritorio_id, pessoa_id, canal) where estado <> 'resolvida'
       do update set processo_id = coalesce(app.conversas.processo_id, excluded.processo_id),
                     oportunidade_id = coalesce(app.conversas.oportunidade_id, excluded.oportunidade_id),
                     assunto = coalesce(app.conversas.assunto, excluded.assunto)
     returning id, (criado_em = atualizado_em) nova`,
    [escritorioId, o.pessoaId, o.canal, o.processoId ?? null, o.oportunidadeId ?? null, o.assunto?.slice(0, 200) ?? null, o.atendenteId ?? null]);
  return r.rows[0]!;
}

/**
 * Mensagem que chegou. Marca o começo da espera (`primeira_em`) quando é a primeira sem resposta:
 * é desse marco que sai o tempo de primeira resposta do 307.
 */
export async function registrarEntrada(c: pg.PoolClient, escritorioId: string, m: NovaMensagem): Promise<{ conversaId: string; mensagemId: string | null; nova: boolean }> {
  const conv = m.conversaId
    ? { id: m.conversaId, nova: false }
    : await garantirConversa(c, escritorioId, { pessoaId: m.pessoaId, canal: m.canal, processoId: m.processoId, assunto: m.assunto });
  const r = await c.query<{ id: string }>(
    `insert into app.mensagens_cliente (escritorio_id, conversa_id, pessoa_id, processo_id, canal, direcao, texto, externo_id, anexo)
     values ($1, $2, $3, $4, $5, 'entrada', $6, $7, $8)
     on conflict do nothing returning id`,
    [escritorioId, conv.id, m.pessoaId, m.processoId ?? null, m.canal, m.texto.slice(0, 5000), m.externoId ?? null, m.anexo ?? null]);
  if (!r.rows[0]) return { conversaId: conv.id, mensagemId: null, nova: conv.nova };   // repetida (o WhatsApp reenvia)
  await c.query(
    `update app.conversas
        set ultima_entrada_em = now(), estado = 'aberta', resolvida_em = null,
            primeira_em = case when primeira_resposta_em is null and primeira_em is not null then primeira_em else now() end,
            primeira_resposta_em = null
      where id = $1`, [conv.id]);
  return { conversaId: conv.id, mensagemId: r.rows[0].id, nova: conv.nova };
}

/** Mensagem que saiu. Fecha a conta do tempo de primeira resposta e põe a conversa em espera. */
export async function registrarSaida(c: pg.PoolClient, escritorioId: string, m: NovaMensagem): Promise<string> {
  const conv = m.conversaId
    ? { id: m.conversaId }
    : await garantirConversa(c, escritorioId, { pessoaId: m.pessoaId, canal: m.canal, processoId: m.processoId, assunto: m.assunto, atendenteId: m.autorId });
  await c.query(
    `insert into app.mensagens_cliente (escritorio_id, conversa_id, pessoa_id, processo_id, canal, direcao, texto, autor_id, externo_id, erro, anexo)
     values ($1, $2, $3, $4, $5, 'saida', $6, $7, $8, $9, $10)`,
    [escritorioId, conv.id, m.pessoaId, m.processoId ?? null, m.canal, m.texto.slice(0, 5000), m.autorId ?? null, m.externoId ?? null, m.erro ?? null, m.anexo ?? null]);
  // Envio que falhou não conta como resposta ao cliente.
  if (!m.erro) {
    await c.query(
      `update app.conversas
          set ultima_saida_em = now(), estado = case when estado = 'resolvida' then estado else 'aguardando' end,
              primeira_resposta_em = coalesce(primeira_resposta_em, case when primeira_em is not null then now() end),
              atendente_id = coalesce(atendente_id, $2)
        where id = $1`, [conv.id, m.autorId ?? null]);
  }
  return conv.id;
}
