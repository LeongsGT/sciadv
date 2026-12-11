// Implantação com acompanhamento nas 2 primeiras semanas (backlog 473) e
// treinamento por papel com prova curta e registro de quem fez (backlog 474).

import { BadRequestException, Body, Controller, Get, HttpCode, Param, Post, Query, UseGuards } from '@nestjs/common';
import { Contexto, ContextoGuard, type ContextoRequisicao, exigirGestor } from '../auth/contexto.js';
import { BancoService } from '../banco/banco.service.js';
import { texto, umDe } from '../validacao.js';

const ROTEIRO_DIARIO = [
  { dia: 1, titulo: 'Intimações do dia', descricao: 'Conferir se todas as publicações das OABs cadastradas chegaram na Central de Intimações.' },
  { dia: 2, titulo: 'Prazos em paralelo', descricao: 'Comparar os prazos fatais da semana com o sistema anterior (ou planilha) e conferir feriados locais.' },
  { dia: 3, titulo: 'Agenda e audiências', descricao: 'Validar as audiências dos próximos 15 dias e os lembretes para a equipe.' },
  { dia: 4, titulo: 'Triagem e delegação', descricao: 'Verificar se a equipe está zerando a caixa de intimações e delegando tarefas com prazo interno.' },
  { dia: 5, titulo: 'Fechamento da 1ª semana', descricao: 'Revisar os alertas críticos, baixar prazos com comprovante e abrir chamado ao suporte para qualquer dúvida.' },
  { dia: 6, titulo: 'Documentos e modelos', descricao: 'Testar a busca dentro de PDFs e gerar ao menos uma peça ou procuração com bloco reutilizável.' },
  { dia: 7, titulo: 'Portal do cliente', descricao: 'Enviar um link real do portal a um cliente piloto e conferir o que ele enxerga.' },
  { dia: 8, titulo: 'Financeiro e honorários', descricao: 'Conferir lançamentos importados, régua de cobrança e permissões de quem vê o financeiro.' },
  { dia: 9, titulo: 'Backup e segurança', descricao: 'Confirmar a cópia externa cifrada, 2FA da gestão e o painel de saúde do servidor.' },
  { dia: 10, titulo: 'Encerramento da coexistência', descricao: 'Assinar a conferência dos lotes importados e decidir o desligamento do sistema antigo.' },
] as const;

const PAPEIS_PROVA = ['socio_admin', 'coordenador', 'advogado', 'estagiario', 'secretaria', 'financeiro'] as const;

/**
 * A prova de cada papel do SciAdv. O app tem quatro papéis (`app.papel`), e as trilhas de
 * secretaria e financeiro existem para escritórios que separam essas funções — hoje essas pessoas
 * entram com um dos quatro papéis, então essas duas trilhas servem para estudo (a leitura permite
 * ver qualquer uma) e não para registro, que é sempre o papel de quem responde.
 */
const PROVA_DO_PAPEL: Record<string, PapelProva> = {
  socio_admin: 'socio_admin',
  coordenador: 'coordenador',
  associado: 'advogado',
  estagiario: 'estagiario',
};
type PapelProva = (typeof PAPEIS_PROVA)[number];

interface PerguntaProva {
  enunciado: string;
  opcoes: readonly string[];
  correta: number;
  explicacao: string;
}

const PROVAS: Record<PapelProva, readonly PerguntaProva[]> = {
  socio_admin: [
    {
      enunciado: 'Qual é a regra do SciAdv para baixar um prazo fatal sem anexar comprovante de protocolo?',
      opcoes: ['Qualquer usuário pode baixar sem comprovante', 'Apenas sócio ou coordenação, registrando justificativa auditada', 'O sistema baixa sozinho após o vencimento'],
      correta: 1,
      explicacao: 'A baixa sem comprovante é exceção restrita à gestão e fica registrada para conferência.',
    },
    {
      enunciado: 'O que acontece com os processos sigilosos internos?',
      opcoes: ['Todos os advogados do escritório enxergam normalmente', 'Apenas quem foi explicitamente designado enxerga (ou via quebra do vidro auditada)', 'Ficam públicos no portal do cliente'],
      correta: 1,
      explicacao: 'O sigilo interno é imposto na camada de segurança do banco (RLS).',
    },
    {
      enunciado: 'Antes de aplicar uma importação real de outro sistema, qual é o fluxo seguro?',
      opcoes: ['Rodar o ensaio sem gravar, conferir o relatório e só então confirmar (podendo desfazer o lote depois)', 'Importar direto e apagar manualmente se der erro', 'Desligar o backup durante a importação'],
      correta: 0,
      explicacao: 'O ensaio valida todas as linhas sem gravar nada, e o lote real pode ser desfeito integralmente.',
    },
  ],
  coordenador: [
    {
      enunciado: 'Quando uma intimação chega marcada como "Verificar: possível homônimo", o que fazer?',
      opcoes: ['Ignorar automaticamente', 'Ler o teor e confirmar se pertence mesmo a um advogado do escritório antes de criar prazo', 'Criar prazo imediatamente sem ler'],
      correta: 1,
      explicacao: 'A captura por nome pode trazer homônimos; a conferência humana evita prazos falsos.',
    },
    {
      enunciado: 'Como funciona a edição em massa de processos?',
      opcoes: ['Altera sem aviso e não permite voltar atrás', 'Mostra a conferência prévia antes de aplicar e oferece botão Desfazer logo após', 'Só altera um processo por vez'],
      correta: 1,
      explicacao: 'A simulação prévia mostra exatamente o que vai mudar, e o snapshot permite desfazer.',
    },
    {
      enunciado: 'Onde o coordenador acompanha a carga de trabalho da equipe em pontos?',
      opcoes: ['Na tela de Produtividade e Pauta de Reunião', 'No portal do cliente', 'Na lixeira'],
      correta: 0,
      explicacao: 'A carga em pontos e o teto de carteira ficam visíveis para redistribuição equilibrada.',
    },
  ],
  advogado: [
    {
      enunciado: 'O que é obrigatório para dar baixa definitiva em um prazo fatal?',
      opcoes: ['Apenas marcar como concluído', 'Anexar o comprovante de protocolo (salvo liberação registrada da gestão)', 'Enviar um e-mail para o cliente'],
      correta: 1,
      explicacao: 'O comprovante de protocolo anexado ao processo protege contra perda de prazo.',
    },
    {
      enunciado: 'Como abrir a busca única em qualquer tela do SciAdv sem usar o mouse?',
      opcoes: ['Ctrl + K (ou Cmd + K no Mac)', 'Alt + F4', 'F12'],
      correta: 0,
      explicacao: 'Ctrl + K busca processos, clientes, prazos, documentos, pessoas, tarefas e telas.',
    },
    {
      enunciado: 'Ao gerar uma peça ou rascunho com apoio da IA, qual é o papel do advogado?',
      opcoes: ['Protocolar direto sem conferir', 'Conferir fatos, pedidos, datas e citações e marcar como revisado antes de usar', 'Deixar a IA assinar com certificado'],
      correta: 1,
      explicacao: 'A IA nunca assina, protocola nem dá baixa em prazo: a revisão humana é obrigatória.',
    },
  ],
  estagiario: [
    {
      enunciado: 'Como registrar o tempo gasto numa tarefa ou peça?',
      opcoes: ['Pelo cronômetro ▶ no cartão da tarefa ou na tela Horas', 'Escrevendo no nome do arquivo', 'Não é possível registrar horas'],
      correta: 0,
      explicacao: 'As horas apontadas alimentam o controle de jornada e a rentabilidade dos casos.',
    },
    {
      enunciado: 'Se você apagar um documento ou processo por engano, o que fazer?',
      opcoes: ['Cadastrar tudo de novo do zero', 'Restaurar pela tela Lixeira dentro do prazo de guarda', 'Fechar o navegador'],
      correta: 1,
      explicacao: 'A lixeira preserva vínculos e permite restaurar com registro de auditoria.',
    },
    {
      enunciado: 'Onde consultar as orientações internas de como o escritório faz cada procedimento?',
      opcoes: ['Na Base de Conhecimento da Equipe e na ajuda F1 de cada tela', 'No portal do cliente', 'Nas configurações de SMTP'],
      correta: 0,
      explicacao: 'A tecla F1 abre a ajuda contextual da tela atual em qualquer lugar do app.',
    },
  ],
  secretaria: [
    {
      enunciado: 'O que o cliente enxerga ao abrir o link do Portal do Cliente?',
      opcoes: ['Todos os prazos internos, anotações e financeiro do escritório', 'Apenas os processos dele, andamentos, audiências e documentos marcados para compartilhar', 'Os processos de todos os clientes'],
      correta: 1,
      explicacao: 'O portal filtra estritamente os dados daquele cliente e nunca expõe anotações internas.',
    },
    {
      enunciado: 'Para que serve o QR Code impresso na etiqueta da pasta física?',
      opcoes: ['É um link público de acesso aos arquivos', 'Carrega apenas o código da pasta para localizar no Arquivo Físico sem expor dados', 'Serve para pagar boleto'],
      correta: 1,
      explicacao: 'Como a etiqueta fica visível na lombada, o QR Code nunca leva link de acesso.',
    },
    {
      enunciado: 'Como registrar uma nova pessoa (perito, parte contrária ou correspondente) para reutilizar em vários processos?',
      opcoes: ['Na tela Contatos', 'Repetindo o nome à mão em cada documento', 'Na tela de Auditoria'],
      correta: 0,
      explicacao: 'Contatos centraliza partes contrárias, peritos, testemunhas e correspondentes.',
    },
  ],
  financeiro: [
    {
      enunciado: 'O que acontece na régua de cobrança quando o lançamento é baixado como pago?',
      opcoes: ['Continua cobrando até o fim do mês', 'Para automaticamente de enviar cobranças daquele lançamento', 'Apaga o cliente do sistema'],
      correta: 1,
      explicacao: 'A régua verifica o pagamento antes de cada envio e interrompe assim que quita.',
    },
    {
      enunciado: 'Quem consegue ver os valores e lançamentos do módulo Financeiro?',
      opcoes: ['Todos os usuários cadastrados', 'Apenas quem tem a permissão de financeiro configurada no perfil', 'Qualquer pessoa com o link do portal'],
      correta: 1,
      explicacao: 'As permissões e a RLS protegem os dados financeiros de quem não tem acesso.',
    },
    {
      enunciado: 'Na conciliação automática do extrato, o que o sistema faz quando há dois lançamentos empatados?',
      opcoes: ['Escolhe o primeiro aleatoriamente', 'Para de propósito e deixa para a pessoa decidir qual casar', 'Cancela os dois lançamentos'],
      correta: 1,
      explicacao: 'O sistema só casa automaticamente o que não tem dúvida; empates aguardam conferência humana.',
    },
  ],
};

@Controller()
@UseGuards(ContextoGuard)
export class MigracaoImplantacaoController {
  constructor(private readonly banco: BancoService) {}

  // --- 473: Acompanhamento das 2 primeiras semanas (10 dias úteis) -----------------------------

  @Get('implantacao/acompanhamento')
  async listarAcompanhamento(@Contexto() ctx: ContextoRequisicao) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const registros = (await c.query<{
        dia: number; situacao: 'pendente' | 'ok' | 'problema'; observacao: string | null; atualizado_em: string; atualizado_por: string;
      }>(
        `select d.dia, d.situacao, d.observacao, d.atualizado_em, u.nome atualizado_por
           from app.implantacao_diario d
           join app.usuarios u on u.id = d.atualizado_por
          order by d.dia`,
      )).rows;
      const mapa = new Map(registros.map((r) => [r.dia, r]));
      const dias = ROTEIRO_DIARIO.map((item) => {
        const reg = mapa.get(item.dia);
        return {
          ...item,
          situacao: reg?.situacao ?? 'pendente',
          observacao: reg?.observacao ?? null,
          atualizado_por: reg?.atualizado_por ?? null,
          atualizado_em: reg?.atualizado_em ?? null,
        };
      });
      return {
        concluidos: dias.filter((d) => d.situacao === 'ok').length,
        problemas: dias.filter((d) => d.situacao === 'problema').length,
        total: dias.length,
        dias,
      };
    });
  }

  @Post('implantacao/acompanhamento/:dia')
  @HttpCode(200)
  async marcarDiaAcompanhamento(
    @Contexto() ctx: ContextoRequisicao,
    @Param('dia') diaBruto: string,
    @Body() b: Record<string, unknown>,
  ) {
    const dia = Number(diaBruto);
    if (!Number.isInteger(dia) || dia < 1 || dia > 10) {
      throw new BadRequestException('Informe um dia entre 1 e 10.');
    }
    const situacao = umDe(b.situacao, 'a situação do dia', ['pendente', 'ok', 'problema'] as const)!;
    const observacao = texto(b.observacao, 'a observação', { max: 1000, obrigatorio: false });
    return this.banco.comEscritorio(ctx, async (c) => {
      exigirGestor((await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel);
      await c.query(
        `insert into app.implantacao_diario (dia, situacao, observacao, atualizado_por, atualizado_em)
         values ($1, $2, $3, app.usuario_atual(), now())
         on conflict (escritorio_id, dia) do update
           set situacao = excluded.situacao, observacao = excluded.observacao,
               atualizado_por = app.usuario_atual(), atualizado_em = now()`,
        [dia, situacao, observacao],
      );
      return { dia, situacao };
    });
  }

  // --- 474: Treinamento por papel com prova curta e registro de quem fez -----------------------

  @Get('treinamento-prova')
  async lerProva(@Contexto() ctx: ContextoRequisicao, @Query('papel') papelQuery?: string) {
    return this.banco.comEscritorio(ctx, async (c) => {
      const eu = (await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]!;
      const papelAlvo: PapelProva = (PAPEIS_PROVA as readonly string[]).includes(papelQuery ?? '')
        ? (papelQuery as PapelProva)
        : ((PAPEIS_PROVA as readonly string[]).includes(eu.papel) ? (eu.papel as PapelProva) : 'advogado');
      const perguntas = PROVAS[papelAlvo].map((p, indice) => ({
        indice,
        enunciado: p.enunciado,
        opcoes: p.opcoes,
      }));
      const registros = (await c.query<{
        id: string; usuario_id: string; usuario_nome: string; papel: string; acertos: number; total: number; aprovado: boolean; concluido_em: string;
      }>(
        `select tp.id, tp.usuario_id, u.nome usuario_nome, tp.papel, tp.acertos, tp.total, tp.aprovado, tp.concluido_em
           from app.treinamento_provas tp
           join app.usuarios u on u.id = tp.usuario_id
          order by tp.concluido_em desc
          limit 100`,
      )).rows;
      return { papel: papelAlvo, perguntas, registros };
    });
  }

  @Post('treinamento-prova')
  @HttpCode(200)
  async responderProva(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const pedido = umDe(b.papel, 'o papel', PAPEIS_PROVA)!;
    if (!Array.isArray(b.respostas)) {
      throw new BadRequestException('Envie as respostas da prova.');
    }

    // A prova registrada é a do papel de quem está respondendo, e não a que vier no pedido.
    //
    // Sem esta amarra, um estagiário respondia a prova de sócio administrador e ficava registrado
    // como sócio aprovado, sem nunca ter feito a prova dele. O registro por papel é o que a gestão
    // olha para saber quem está treinado para quê: se qualquer um escolhe o papel do próprio
    // registro, a lista não quer dizer nada.
    const papelAlvo = await this.banco.comEscritorio(ctx, async (c) => {
      const meu = (await c.query<{ papel: string }>('select app.papel_atual() papel')).rows[0]?.papel ?? '';
      return PROVA_DO_PAPEL[meu] ?? 'advogado';
    });
    if (pedido !== papelAlvo) {
      throw new BadRequestException(
        `Esta é a prova de ${pedido.replace('_', ' ')}, e a sua é a de ${papelAlvo.replace('_', ' ')}. `
        + 'Você pode ler as perguntas de qualquer papel para estudar, mas a prova que fica registrada é a do seu.',
      );
    }
    const perguntas = PROVAS[papelAlvo];
    if (b.respostas.length !== perguntas.length) {
      throw new BadRequestException(`Responda todas as ${perguntas.length} perguntas da prova.`);
    }
    const respostas = b.respostas.map((r) => Number(r));
    if (respostas.some((r, i) => !Number.isInteger(r) || r < 0 || r >= perguntas[i]!.opcoes.length)) {
      throw new BadRequestException('Uma das respostas escolhidas é inválida.');
    }

    let acertos = 0;
    const gabarito = perguntas.map((p, i) => {
      const acertou = respostas[i] === p.correta;
      if (acertou) acertos++;
      return { indice: i, acertou, correta: p.correta, explicacao: p.explicacao };
    });
    const total = perguntas.length;
    const aprovado = acertos >= Math.ceil(total * 0.66);

    return this.banco.comEscritorio(ctx, async (c) => {
      const ins = (await c.query<{ id: string; concluido_em: string }>(
        `insert into app.treinamento_provas (papel, acertos, total, aprovado)
         values ($1, $2, $3, $4)
         returning id, concluido_em`,
        [papelAlvo, acertos, total, aprovado],
      )).rows[0]!;
      return { id: ins.id, papel: papelAlvo, acertos, total, aprovado, concluido_em: ins.concluido_em, gabarito };
    });
  }
}
