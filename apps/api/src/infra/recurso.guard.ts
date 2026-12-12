// Recursos por plano valendo no servidor (backlog 494).
//
// A tela de Licença e plano mostra quais recursos o plano contratado tem, e o sócio pode desligar
// algum deles para o escritório. Mostrar não é o mesmo que aplicar: sem esta guarda, um escritório
// com jurimetria desligada continuava chamando /jurimetria/... direto, e o recurso "desativado"
// seguia funcionando. Agora cada controlador de recurso pago diz a qual recurso pertence, e a
// guarda recusa com uma explicação que o advogado entende, em vez de uma tela vazia.

import { CanActivate, type ExecutionContext, ForbiddenException, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import type pg from 'pg';
import { BancoService } from '../banco/banco.service.js';
import type { ContextoRequisicao } from '../auth/contexto.js';
import { avaliarLicenca, type PlanoLicenca, type RecursoPlano } from './licenca.js';

const CHAVE = 'sciadv:recurso';

/** Marca um controlador (ou uma rota) como parte de um recurso do plano. */
export const ExigirRecurso = (recurso: RecursoPlano) => SetMetadata(CHAVE, recurso);

/** Nome do recurso como ele aparece na tela de Licença e plano, para a recusa fazer sentido. */
const NOME: Record<RecursoPlano, string> = {
  jurimetria: 'Jurimetria',
  ia: 'Inteligência artificial',
  empresa: 'Cliente empresa',
  open_finance: 'Open Finance',
  api_publica: 'API pública',
  filiais: 'Filiais',
  assinatura_propria: 'Assinatura própria',
};

/**
 * Diz se um recurso do plano está valendo para um escritório.
 *
 * Fica fora da guarda porque não é só a requisição do advogado que precisa respeitar o plano: a
 * rotina que puxa extrato pelo Open Finance roda sozinha, de madrugada, sem requisição nenhuma, e
 * continuaria puxando num escritório com o recurso desligado. Recebe a conexão de quem chama e o
 * escritório explícito, então serve tanto na conexão do escritório (com RLS) quanto na do sistema.
 */
export async function recursoAtivo(c: pg.PoolClient, escritorioId: string, recurso: RecursoPlano): Promise<boolean> {
  const lic = (await c.query<{
    plano: PlanoLicenca; assentos: number; valida_ate: string | null; situacao: string; recursos: Record<string, boolean> | null;
  }>(`select plano, assentos, valida_ate::text valida_ate, situacao, recursos
        from app.licencas where escritorio_id = $1`, [escritorioId])).rows[0];
  // Instalação sem licença gravada (uso local, demonstração): nada a restringir.
  if (!lic) return true;
  const usuarios = (await c.query<{ n: number }>(
    'select count(*)::int n from app.usuarios where ativo and escritorio_id = $1', [escritorioId])).rows[0]!.n;
  const hoje = (await c.query<{ d: string }>(
    'select (now() at time zone fuso_horario)::date::text d from app.escritorios where id = $1', [escritorioId])).rows[0]!.d;
  return avaliarLicenca(lic, usuarios, hoje).recursosAtivos[recurso] === true;
}

@Injectable()
export class RecursoGuard implements CanActivate {
  constructor(private readonly reflector: Reflector, private readonly banco: BancoService) {}

  async canActivate(contexto: ExecutionContext): Promise<boolean> {
    const recurso = this.reflector.getAllAndOverride<RecursoPlano | undefined>(CHAVE, [
      contexto.getHandler(), contexto.getClass(),
    ]);
    if (!recurso) return true;

    // Esta guarda vem DEPOIS do ContextoGuard no @UseGuards do controlador: é ele quem descobre de
    // qual escritório é a requisição. Por isso ela não serve como guarda global, que rodaria antes.
    const req = contexto.switchToHttp().getRequest<{ contexto?: ContextoRequisicao }>();
    const ctx = req.contexto;
    if (!ctx) return true; // sem sessão, a recusa é da guarda de sessão e não desta.

    const ativo = await this.banco.comEscritorio(ctx, (c) => recursoAtivo(c, ctx.escritorioId, recurso));

    if (!ativo) {
      throw new ForbiddenException(
        `${NOME[recurso]} não está disponível no plano contratado deste escritório. `
        + 'Veja em Licença e plano o que o plano inclui; o sócio administrador também pode ter desligado este recurso ali.',
      );
    }
    return true;
  }
}
