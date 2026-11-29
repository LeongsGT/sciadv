import { BadRequestException, Body, Controller, HttpCode, Post, UseGuards } from '@nestjs/common';
import { BancoService } from '../banco/banco.service.js';
import { Contexto, ContextoGuard, type ContextoRequisicao } from '../auth/contexto.js';
import { camposCliente } from './clientes.controller.js';
import { dataBrParaIso, lerPlanilha, ROTULOS } from './importacao.js';

const MAX_LINHAS = 2000;

/**
 * Importar clientes de planilha (backlog 29). Primeiro a prévia (confirmar=false): colunas
 * reconhecidas, linhas válidas e os erros de cada linha; depois a importação das válidas.
 */
@Controller('clientes')
@UseGuards(ContextoGuard)
export class ImportarClientesController {
  constructor(private readonly banco: BancoService) {}

  @Post('importar')
  @HttpCode(200)
  async importar(@Contexto() ctx: ContextoRequisicao, @Body() b: Record<string, unknown>) {
    const nome = typeof b.arquivoNome === 'string' ? b.arquivoNome : '';
    const dados = Buffer.from(typeof b.arquivoBase64 === 'string' ? b.arquivoBase64 : '', 'base64');
    if (!dados.length) throw new BadRequestException('Anexe a planilha.');
    if (dados.length > 10 * 1024 * 1024) throw new BadRequestException('A planilha pode ter no máximo 10 MB.');
    let planilha;
    try {
      planilha = lerPlanilha(dados, nome);
    } catch (erro) {
      throw new BadRequestException((erro as Error).message.startsWith('zip') ? 'Não consegui abrir a planilha. Salve de novo em .xlsx ou .csv.' : (erro as Error).message);
    }
    if (planilha.linhas.length > MAX_LINHAS) throw new BadRequestException(`A planilha tem ${planilha.linhas.length} linhas; o máximo por vez é ${MAX_LINHAS}.`);
    const confirmar = b.confirmar === true || b.confirmar === 'true';

    return this.banco.comEscritorio(ctx, async (c) => {
      const existentes = new Set((await c.query<{ documento: string }>('select documento from app.pessoas where documento is not null')).rows.map((r) => r.documento));
      const vistos = new Set<string>();
      const linhas = planilha.linhas.map((l, i) => {
        const corpo: Record<string, unknown> = { ...l, tipo: undefined };
        if (l.nascimento) corpo.nascimento = dataBrParaIso(l.nascimento);
        let campos: [string, unknown][] | null = null;
        let erro: string | null = null;
        try {
          campos = camposCliente(corpo, true);
        } catch (e) {
          erro = (e as Error).message;
        }
        const doc = (campos?.find(([k]) => k === 'documento')?.[1] as string | null) ?? null;
        if (!erro && doc && existentes.has(doc)) erro = 'Já cadastrado (mesmo CPF/CNPJ).';
        if (!erro && doc && vistos.has(doc)) erro = 'CPF/CNPJ repetido na planilha.';
        if (doc) vistos.add(doc);
        return { linha: i + 2, nome: l.nome ?? '', documento: doc, erro, campos };
      });
      let importados = 0;
      if (confirmar) {
        for (const l of linhas) {
          if (l.erro || !l.campos) continue;
          const cols = [...l.campos.map(([k]) => k), 'eh_cliente', 'criado_por'];
          await c.query(`insert into app.pessoas (${cols.join(', ')}) values (${cols.map((_, i) => `$${i + 1}`).join(', ')})`,
            [...l.campos.map(([, v]) => v), true, ctx.usuarioId]);
          importados++;
        }
      }
      return {
        colunas: planilha.colunas.map((x) => ({ titulo: x.titulo, campo: x.campo, rotulo: x.campo ? ROTULOS[x.campo] : null })),
        total: linhas.length,
        validas: linhas.filter((l) => !l.erro).length,
        linhas: linhas.slice(0, 500).map(({ linha, nome: n, documento, erro }) => ({ linha, nome: n, documento, erro })),
        importados,
      };
    });
  }
}
