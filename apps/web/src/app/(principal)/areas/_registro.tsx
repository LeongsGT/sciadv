import { apagarRegistroArea, salvarRegistroArea } from "@/app/acoes";
import { Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import type { CampoRegistro, Linha, Registro } from "@/lib/api/areas";
import { campo, rotuloCampo } from "@/lib/estilos";

// O cadastro das áreas (backlog 373 a 383): a tela é montada a partir do catálogo que a API
// devolve, então um campo novo no catálogo aparece aqui sem mexer na tela.

const ROTULO_ENUM: Record<string, string> = {
  federal: "Federal", estadual: "Estadual", municipal: "Municipal",
  em_aberto: "Em aberto", parcelado: "Parcelado", compensado: "Compensado", suspenso: "Suspenso",
  quitado: "Quitado", ajuizado: "Ajuizado",
  precatorio: "Precatório", rpv: "RPV", idade: "Idade", doenca: "Doença", deficiencia: "Deficiência",
  procedente: "Procedente", parcial: "Parcial", improcedente: "Improcedente", acordo: "Acordo",
  primeira: "Primeira", segunda: "Segunda", superior: "Superior",
  locacao: "Locação", compra_venda: "Compra e venda", prestacao_servico: "Prestação de serviço",
  fornecimento: "Fornecimento", comodato: "Comodato", outro: "Outro", outra: "Outra",
  nenhuma: "Nenhuma", automatica: "Automática", negociada: "Negociada",
  fianca: "Fiança", caucao: "Caução", seguro: "Seguro", titulo: "Título", aval: "Aval",
  hipoteca: "Hipoteca", alienacao: "Alienação", penhora: "Penhora",
  trabalhista: "Trabalhista", garantia_real: "Garantia real", quirografario: "Quirografário",
  me_epp: "ME e EPP", extraconcursal: "Extraconcursal",
  pedida: "Pedida", admitida: "Admitida", impugnada: "Impugnada", rejeitada: "Rejeitada", paga: "Paga",
  aprovado: "Aprovado", rejeitado: "Rejeitado", suspensa: "Suspensa", sem_quorum: "Sem quórum",
  deferida: "Deferida", aguardando_quesitos: "Aguardando quesitos", agendada: "Agendada",
  realizada: "Realizada", laudo_entregue: "Laudo entregue", encerrada: "Encerrada",
  nao_precisa: "Não precisa", a_pedir: "A pedir", cumprida: "Cumprida", frustrada: "Frustrada",
  inicial: "Inicial", recurso: "Recurso", preparo: "Preparo", execucao: "Execução",
  ipca: "IPCA", inpc: "INPC", ipca_e: "IPCA-E", igpm: "IGP-M", selic: "SELIC",
  f: "Feminino", m: "Masculino",
  contribuicao: "Tempo de contribuição", professor: "Professor", especial: "Especial",
  rural: "Rural", invalidez: "Invalidez",
  empregado: "Empregado", contribuinte_individual: "Contribuinte individual", facultativo: "Facultativo",
  militar: "Militar", servidor: "Servidor",
  percentual_rendimento: "Percentual do rendimento", salarios_minimos: "Salários mínimos", valor_fixo: "Valor fixo",
  credor: "Credor", devedor: "Devedor",
  fechado: "Fechado", semiaberto: "Semiaberto", aberto: "Aberto",
  detracao: "Detração", remicao_trabalho: "Remição por trabalho", remicao_estudo: "Remição por estudo",
  falta_grave: "Falta grave", nova_condenacao: "Nova condenação", progressao: "Progressão", livramento: "Livramento",
  flagrante: "Flagrante", preventiva: "Preventiva", temporaria: "Temporária", definitiva: "Definitiva",
  sem_acordo: "Sem acordo", adiada: "Adiada", instrucao: "Instrução",
};

const legivel = (v: string) => ROTULO_ENUM[v] ?? v.replace(/_/g, " ");

/** Mostra o valor como a pessoa lê: data em dd/mm/aaaa, dinheiro com R$, sim/não. */
function Valor({ campo: c, valor }: { campo: CampoRegistro; valor: unknown }) {
  if (valor === null || valor === undefined || valor === "") return <span className="text-texto-suave">—</span>;
  if (c.tipo === "data") return <>{String(valor).slice(0, 10).split("-").reverse().join("/")}</>;
  if (c.tipo === "dinheiro") return <>{Number(valor).toLocaleString("pt-BR", { style: "currency", currency: "BRL" })}</>;
  if (c.tipo === "booleano") return <>{valor ? "sim" : "não"}</>;
  if (c.tipo === "enum") return <>{legivel(String(valor))}</>;
  if (c.tipo === "jsonb") return <span className="text-texto-suave">{Object.keys((valor as object) ?? {}).length} item(ns)</span>;
  if (c.tipo === "uuid") return <span className="font-mono text-xs text-texto-suave">{String(valor).slice(0, 8)}</span>;
  return <>{String(valor)}</>;
}

function Entrada({ c, valor }: { c: CampoRegistro; valor?: unknown }) {
  const comum = { id: c.nome, name: c.nome, className: campo, required: c.obrigatorio };
  const texto = valor === null || valor === undefined ? "" : String(valor);
  if (c.tipo === "enum") {
    return (
      <select {...comum} defaultValue={texto || (c.obrigatorio ? (c.opcoes?.[0] ?? "") : "")}>
        {!c.obrigatorio && <option value="">—</option>}
        {(c.opcoes ?? []).map((o) => <option key={o} value={o}>{legivel(o)}</option>)}
      </select>
    );
  }
  if (c.tipo === "texto_longo") return <textarea {...comum} rows={3} maxLength={c.max} defaultValue={texto} />;
  if (c.tipo === "booleano") {
    return (
      <label className="flex items-center gap-2 text-sm">
        <input type="checkbox" id={c.nome} name={c.nome} defaultChecked={valor === undefined ? true : !!valor} />
        {c.rotulo}
      </label>
    );
  }
  if (c.tipo === "data") return <input {...comum} type="date" defaultValue={texto.slice(0, 10)} />;
  if (c.tipo === "inteiro") return <input {...comum} type="number" step="1" min={c.min} max={c.max} defaultValue={texto} />;
  if (c.tipo === "numero" || c.tipo === "dinheiro") return <input {...comum} type="number" step="0.01" min={c.min} defaultValue={texto} />;
  if (c.tipo === "jsonb") {
    return <textarea {...comum} rows={3} placeholder='{"2024-01": 3000}' defaultValue={texto && texto !== "{}" ? texto : ""} />;
  }
  return <input {...comum} maxLength={c.max} defaultValue={texto} />;
}

/** Uma área de cadastro: o que ela resolve, a lista do que já está lá e o formulário. */
export function CadastroArea({ registro, linhas, filtros }: { registro: Registro; linhas: Linha[]; filtros?: Record<string, string> }) {
  const visiveis = registro.campos.filter((c) => c.tipo !== "jsonb" && c.tipo !== "texto_longo").slice(0, 6);
  const booleanos = registro.campos.filter((c) => c.tipo === "booleano").map((c) => c.nome).join(",");
  return (
    <div className="flex flex-col gap-4">
      <p className="text-sm text-texto-suave">{registro.paraQue}</p>

      {linhas.length === 0
        ? <Vazio texto={`Nada cadastrado em ${registro.titulo.toLowerCase()} ainda.`} />
        : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[40rem] text-sm">
              <thead>
                <tr className="border-b border-borda text-left text-xs uppercase tracking-wide text-texto-suave">
                  {visiveis.map((c) => <th key={c.nome} className="py-2 pr-3 font-medium">{c.rotulo}</th>)}
                  <th className="py-2 font-medium">Ações</th>
                </tr>
              </thead>
              <tbody>
                {linhas.map((l) => (
                  <tr key={l.id} className="border-b border-borda/50">
                    {visiveis.map((c) => (
                      <td key={c.nome} className="py-2 pr-3 align-top"><Valor campo={c} valor={l[c.nome]} /></td>
                    ))}
                    <td className="py-2 align-top">
                      <FormAcao acao={apagarRegistroArea} rotulo="Apagar" variante="perigo" pendente="Apagando…" className="flex items-center gap-2">
                        <input type="hidden" name="chave" value={registro.chave} />
                        <input type="hidden" name="id" value={l.id} />
                      </FormAcao>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

      <details className="rounded-md border border-borda bg-superficie p-3">
        <summary className="cursor-pointer text-sm font-medium">Cadastrar em {registro.titulo.toLowerCase()}</summary>
        <div className="mt-3">
          <FormAcao acao={salvarRegistroArea} rotulo="Cadastrar" limparAoSalvar>
            <input type="hidden" name="chave" value={registro.chave} />
            <input type="hidden" name="_booleanos" value={booleanos} />
            {Object.entries(filtros ?? {}).map(([nome, valor]) => (
              <input key={nome} type="hidden" name={nome} value={valor} />
            ))}
            <div className="grid gap-3 sm:grid-cols-2">
              {registro.campos.filter((c) => !(filtros ?? {})[c.nome]).map((c) => (
                <div key={c.nome} className={c.tipo === "texto_longo" || c.tipo === "jsonb" ? "sm:col-span-2" : ""}>
                  {c.tipo !== "booleano" && (
                    <label htmlFor={c.nome} className={rotuloCampo}>
                      {c.rotulo}{c.obrigatorio ? " *" : ""}
                    </label>
                  )}
                  <Entrada c={c} />
                </div>
              ))}
            </div>
          </FormAcao>
        </div>
      </details>
    </div>
  );
}
