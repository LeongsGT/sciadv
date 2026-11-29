import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, Logger } from '@nestjs/common';
import type { Response } from 'express';

interface ErroPg extends Error {
  code?: string;
  constraint?: string;
  detail?: string;
}

// Erros do Postgres viram respostas legíveis. As travas do banco (trava de evidência,
// checks, RLS) já trazem mensagens em português; as genéricas ganham uma tradução.
const MENSAGENS: Record<string, string> = {
  '23505': 'Já existe um registro com esses dados.',
  '23503': 'Referência inválida: o item relacionado não existe ou não é deste escritório.',
  '23502': 'Preencha todos os campos obrigatórios.',
  '22P02': 'Valor em formato inválido.',
  '22007': 'Data inválida.',
  '22008': 'Data inválida.',
};

@Catch()
export class ErrosFilter implements ExceptionFilter {
  private readonly log = new Logger('Erros');

  catch(erro: unknown, host: ArgumentsHost) {
    const res = host.switchToHttp().getResponse<Response>();

    if (erro instanceof HttpException) {
      // HttpException criada só com texto devolve string: padroniza em { statusCode, message }.
      const corpo = erro.getResponse();
      res.status(erro.getStatus()).json(typeof corpo === 'string' ? { statusCode: erro.getStatus(), message: corpo } : corpo);
      return;
    }

    const pg = erro as ErroPg;
    if (typeof pg?.code === 'string' && /^[0-9A-Z]{5}$/.test(pg.code)) {
      const proibido = pg.code === '42501';
      const status = proibido ? 403 : pg.code === '23505' ? 409 : 400;
      let mensagem = MENSAGENS[pg.code] ?? pg.message;
      if (pg.code === '23514' && pg.constraint) mensagem = traduzirCheck(pg.constraint, pg.message);
      if (proibido && /row-level security/.test(pg.message)) mensagem = 'Você não tem acesso a este item.';
      res.status(status).json({ statusCode: status, message: mensagem });
      return;
    }

    this.log.error(pg?.stack ?? String(erro));
    res.status(500).json({ statusCode: 500, message: 'Erro inesperado. Tente de novo.' });
  }
}

function traduzirCheck(restricao: string, original: string): string {
  if (restricao.startsWith('prazos_check')) {
    return 'Dados do prazo inconsistentes: confira as datas, a justificativa de ajuste e o comprovante.';
  }
  if (restricao.startsWith('preferencias_alerta')) return 'Alertas críticos não podem ser desligados.';
  return original;
}
