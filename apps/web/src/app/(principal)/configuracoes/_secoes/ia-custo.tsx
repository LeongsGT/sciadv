import Link from "next/link";
import { apagarPrecoIa, salvarModeloIa, salvarPrecoIa } from "@/app/acoes";
import { ErroCarga, Secao, Vazio } from "@/components/estado";
import { FormAcao } from "@/components/formularios";
import { api, ErroApi } from "@/lib/api";
import { campo, rotuloCampo } from "@/lib/estilos";
import { dinheiro } from "@/lib/formato";

// Custo da IA, modelo por tarefa, acerto e limites (backlog 322, 324, 338, 339 e 340).

async function carregar<T>(fn: () => Promise<T>): Promise<T | { erro: string }> {
  try {
    return await fn();
  } catch (erro) {
    if (erro instanceof ErroApi) return { erro: erro.message };
    throw erro;
  }
}
const falhou = (x: unknown): x is { erro: string } => !!x && typeof x === "object" && !Array.isArray(x) && "erro" in x;
const reais = (centavos: number | null) => (centavos === null ? "—" : dinheiro(centavos / 100));

/** 322: onde o dinheiro da IA foi, por mês, por uso e por pessoa. */
export async function CustoDaIa() {
  const r = await carregar(() => api.custoIa(6));
  // Quem não vê o financeiro não vê esta seção (a API devolve vazio, e a RLS garante).
  if (falhou(r)) return null;
  if (!r.porMes.length && !r.porRecurso.length) return null;
  return (
    <Secao titulo="Custo da IA">
      <div className="flex flex-col gap-3 px-4 py-3 text-sm">
        <p>
          Este mês: <strong>{reais(r.gastoCentavos)}</strong>
          {r.tetoCentavos === null ? " (sem teto definido)" : ` de um teto de ${reais(r.tetoCentavos)}`}
          {r.situacao.aviso ? <span className="text-aviso"> · {r.situacao.aviso}</span> : null}
        </p>
        {r.semPreco.length ? (
          <p className="text-xs text-aviso">
            O SciAdv não inventa preço: cadastre abaixo quanto custa cada modelo para a conta sair em reais. Sem isso, só os tokens são
            contados. Sem preço: {r.semPreco.join(", ")}.
          </p>
        ) : null}
        {r.porModelo.length ? (
          <div>
            <h3 className="text-sm font-medium">Por modelo, mês a mês</h3>
            <ul className="mt-1 flex flex-col gap-0.5 text-sm">
              {r.porModelo.map((x) => (
                <li key={`${x.mes}-${x.modelo}`} className="flex flex-wrap justify-between gap-2">
                  <span><span className="text-xs text-texto-suave">{x.mes}</span> <span className="font-mono text-xs">{x.modelo}</span></span>
                  <span className="text-xs text-texto-suave">
                    {x.chamadas} chamada(s) · {Number(x.entrada).toLocaleString("pt-BR")} / {Number(x.saida).toLocaleString("pt-BR")} tokens · {reais(x.centavos)}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <div>
          <h3 className="text-sm font-medium">Por uso, neste mês</h3>
          {!r.porRecurso.length ? <p className="text-xs text-texto-suave">Nenhuma chamada ainda.</p> : (
            <ul className="mt-1 flex flex-col gap-0.5 text-sm">
              {r.porRecurso.map((x) => (
                <li key={x.recurso} className="flex flex-wrap justify-between gap-2">
                  <span>{x.rotulo}</span>
                  <span className="text-xs text-texto-suave">{x.chamadas} chamada(s) · {reais(x.centavos)} · {x.modelos}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <h3 className="text-sm font-medium">Por pessoa, neste mês</h3>
          <ul className="mt-1 flex flex-col gap-0.5 text-sm">
            {r.porPessoa.map((x) => (
              <li key={x.pessoa} className="flex flex-wrap justify-between gap-2">
                <span>{x.pessoa}</span>
                <span className="text-xs text-texto-suave">{x.chamadas} chamada(s) · {reais(x.centavos)}</span>
              </li>
            ))}
          </ul>
        </div>
        <details>
          <summary className="cursor-pointer text-sm font-medium text-destaque">Preço dos modelos</summary>
          <p className="mt-1 text-xs text-texto-suave">
            Em centavos por milhão de tokens, como está na página de preços de quem fornece o modelo. Ex.: US$ 3,00 por milhão ≈ 1650
            centavos com o dólar a R$ 5,50 — use o valor que faz sentido para o seu contrato.
          </p>
          {r.precos.length ? (
            <ul className="mt-1 flex flex-col gap-1 text-sm">
              {r.precos.map((p) => (
                <li key={p.modelo} className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-xs">{p.modelo}</span>
                  <span className="text-xs text-texto-suave">entrada {p.entrada} · saída {p.saida}</span>
                  <FormAcao acao={apagarPrecoIa} rotulo="Remover" variante="secundario" className="contents">
                    <input type="hidden" name="modelo" value={p.modelo} />
                  </FormAcao>
                </li>
              ))}
            </ul>
          ) : null}
          <FormAcao acao={salvarPrecoIa} rotulo="Guardar preço" limparAoSalvar className="mt-2 grid grid-cols-1 gap-2 sm:grid-cols-3">
            <div>
              <label className={rotuloCampo} htmlFor="pr-modelo">Modelo</label>
              <input id="pr-modelo" name="modelo" required maxLength={100} className={campo} list="modelos-sem-preco" />
              <datalist id="modelos-sem-preco">{r.semPreco.map((m) => <option key={m} value={m} />)}</datalist>
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="pr-entrada">Entrada (centavos/milhão)</label>
              <input id="pr-entrada" name="entrada" inputMode="decimal" required className={campo} />
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="pr-saida">Saída (centavos/milhão)</label>
              <input id="pr-saida" name="saida" inputMode="decimal" required className={campo} />
            </div>
          </FormAcao>
        </details>
        <details>
          <summary className="cursor-pointer text-sm font-medium text-destaque">Mês a mês</summary>
          <ul className="mt-1 flex flex-col gap-0.5 text-sm">
            {r.porMes.map((m) => (
              <li key={m.mes} className="flex flex-wrap justify-between gap-2">
                <span>{m.mes}</span>
                <span className="text-xs text-texto-suave">
                  {m.chamadas} chamada(s) · {Number(m.entrada).toLocaleString("pt-BR")} + {Number(m.saida).toLocaleString("pt-BR")} tokens · {reais(m.centavos)}
                  {m.falhas ? ` · ${m.falhas} falha(s)` : ""}
                </span>
              </li>
            ))}
          </ul>
        </details>
      </div>
    </Secao>
  );
}

/** 324: qual modelo cada tarefa usa. */
export async function ModelosDaIa({ gestao }: { gestao: boolean }) {
  const r = await carregar(() => api.modelosIa());
  if (falhou(r)) return <ErroCarga mensagem={r.erro} />;
  return (
    <Secao titulo="Modelo de cada tarefa">
      <div className="flex flex-col gap-2 px-4 py-3 text-sm">
        <p className="text-xs text-texto-suave">
          Tarefa simples (classificar, triar) pede modelo rápido e barato; peça e revisão pedem o mais forte. Em branco, vale o padrão do
          SciAdv.{r.local.base_url ? " Com o servidor do escritório ligado, o padrão passa a ser o modelo da casa." : ""}
        </p>
        <ul className="flex flex-col divide-y divide-borda">
          {r.itens.map((m) => (
            <li key={m.recurso} className="py-2">
              {gestao ? (
                <FormAcao acao={salvarModeloIa} rotulo="Salvar" variante="secundario" className="grid grid-cols-1 items-end gap-2 sm:grid-cols-[1fr_1fr_auto_auto]">
                  <input type="hidden" name="recurso" value={m.recurso} />
                  <div>
                    <label className={rotuloCampo} htmlFor={`m-${m.recurso}`}>{m.rotulo}</label>
                    <input id={`m-${m.recurso}`} name="modelo" defaultValue={m.padrao ? "" : m.modelo} placeholder={m.modeloPadrao} maxLength={100} className={`${campo} font-mono text-xs`} />
                  </div>
                  <div>
                    <label className={rotuloCampo} htmlFor={`e-${m.recurso}`}>Esforço</label>
                    <select id={`e-${m.recurso}`} name="esforco" defaultValue={m.esforco} className={campo}>
                      <option value="low">Rápido</option>
                      <option value="medium">Médio</option>
                      <option value="high">Caprichado</option>
                    </select>
                  </div>
                </FormAcao>
              ) : (
                <p className="flex flex-wrap justify-between gap-2">
                  <span>{m.rotulo}</span>
                  <span className="font-mono text-xs text-texto-suave">{m.modelo} · {m.esforco}</span>
                </p>
              )}
            </li>
          ))}
        </ul>
      </div>
    </Secao>
  );
}

/** 339 e 340: o quanto a IA acerta, pelas conferências de gente. */
export async function AcertoDaIa() {
  const r = await carregar(() => api.qualidadeIa(90));
  if (falhou(r)) return null;
  return (
    <Secao titulo={`Acerto da IA (${r.janela} dias)`}>
      <div className="flex flex-col gap-2 px-4 py-3 text-sm">
        {r.aviso ? (
          <p className="text-aviso">
            {r.aviso.rotulo} está sendo corrigido na maior parte das vezes ({r.aviso.acerto}% de acerto). Vale rever ou desligar este uso.
          </p>
        ) : null}
        {!r.itens.length ? <Vazio texto="Ainda não há conferências. Cada vez que alguém aceita ou corrige uma sugestão da IA, ela entra aqui." /> : (
          <ul className="flex flex-col gap-0.5">
            {r.itens.map((i) => (
              <li key={i.recurso} className="flex flex-wrap justify-between gap-2">
                <span>{i.rotulo}</span>
                <span className={`text-xs ${i.confiavel && (i.acerto ?? 100) < 60 ? "text-aviso" : "text-texto-suave"}`}>
                  {i.acerto}% em {i.amostras} conferência(s){i.confiavel ? "" : " (poucas ainda)"}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </Secao>
  );
}

/** 338: o que a IA não pode fazer, com o porquê e onde está a trava. */
export async function LimitesDaIa() {
  const r = await carregar(() => api.limitesIa());
  if (falhou(r)) return null;
  return (
    <Secao titulo="O que a IA não faz">
      <ul className="flex flex-col gap-2 px-4 py-3 text-sm">
        {r.itens.map((l) => (
          <li key={l.o_que}>
            <p className="font-medium">{l.o_que}</p>
            <p className="text-xs text-texto-suave">{l.porque}</p>
            <p className="text-xs text-texto-suave">Onde: {l.onde}</p>
          </li>
        ))}
        <li className="text-xs text-texto-suave">
          As regras que o escritório montou ficam em <Link href="/regras" className="text-destaque underline">Regras do escritório</Link>,
          com o registro de tudo o que elas fizeram.
        </li>
      </ul>
    </Secao>
  );
}
