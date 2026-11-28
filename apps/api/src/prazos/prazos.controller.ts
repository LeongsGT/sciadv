import { BadRequestException, Body, Controller, Post, UseGuards } from '@nestjs/common';
import { calcularMarcos, calcularPrazo, type MarcoInterno, type Unidade } from '@sciadv/prazos';
import { BancoService } from '../banco/banco.service.js';
import { CalendarioService } from '../calendario/calendario.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';

interface CorpoCalculo {
  tribunalId?: number;
  comarcaId?: number;
  dataDisponibilizacao?: string;
  dataPublicacao?: string;
  quantidade?: number;
  unidade?: Unidade;
  emDobro?: boolean;
}

const UNIDADES: readonly Unidade[] = ['dias_uteis', 'dias_corridos'];

@Controller('prazos')
@UseGuards(ContextoGuard)
export class PrazosController {
  constructor(
    private readonly banco: BancoService,
    private readonly calendario: CalendarioService,
  ) {}

  /**
   * Calcula vencimento e marcos internos sem gravar nada (painel de ação da Central de Intimações).
   * Devolve a memória de cálculo completa para o advogado conferir (RF-M5.5).
   */
  @Post('calcular')
  async calcular(@Contexto() ctx: ContextoRequisicao, @Body() corpo: CorpoCalculo) {
    const { quantidade, unidade, emDobro = false } = corpo;
    if (typeof quantidade !== 'number' || !unidade || !UNIDADES.includes(unidade)) {
      throw new BadRequestException('Informe quantidade (número) e unidade (dias_uteis ou dias_corridos)');
    }
    const referencia = corpo.dataDisponibilizacao ?? corpo.dataPublicacao;
    if (!referencia) {
      throw new BadRequestException('Informe dataDisponibilizacao ou dataPublicacao');
    }

    return this.banco.comEscritorio(ctx, async (c) => {
      const eventos = await this.calendario.eventos(c, referencia, corpo.tribunalId ?? null, corpo.comarcaId ?? null);
      const escritorio = await c.query<{ marcos_padrao: { tipo: string; dias_antes: number; hora_limite?: string }[] }>(
        'select marcos_padrao from app.escritorios where id = app.tenant_atual()',
      );
      const marcosConfig: MarcoInterno[] = (escritorio.rows[0]?.marcos_padrao ?? []).map((m) => ({
        tipo: m.tipo,
        diasUteisAntes: m.dias_antes,
        ...(m.hora_limite ? { horaLimite: m.hora_limite } : {}),
      }));

      try {
        const resultado = calcularPrazo({
          ...(corpo.dataDisponibilizacao ? { dataDisponibilizacao: corpo.dataDisponibilizacao } : {}),
          ...(corpo.dataPublicacao ? { dataPublicacao: corpo.dataPublicacao } : {}),
          quantidade,
          unidade,
          emDobro,
          eventos,
        });
        return { ...resultado, marcos: calcularMarcos(resultado, marcosConfig, eventos) };
      } catch (erro) {
        throw new BadRequestException((erro as Error).message);
      }
    });
  }
}
