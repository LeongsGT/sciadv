import { criarSala, editarSala, removerIa, salvarIa, salvarPontosRevisao, testarIa, salvarConfigCobranca, testarCobranca, salvarConfigAssinatura, testarAssinatura } from "@/app/acoes";
import { FormAcao, SelectSalva } from "@/components/formularios";
import { campo, rotuloCampo } from "@/lib/estilos";
import { Secao } from "@/components/estado";
import { api } from "@/lib/api";

/** Salas do escritório para reservar nos compromissos (backlog 74). */
export async function Salas({ gestor }: { gestor: boolean }) {
  const salas = await api.salas().catch(() => null);
  if (!salas) return null;
  return (
    <Secao titulo="Salas do escritório" contagem={salas.filter((x) => x.ativa).length}>
      {salas.length > 0 && (
        <ul className="divide-y divide-borda">
          {salas.map((x) => (
            <li key={x.id} className={`flex flex-wrap items-center justify-between gap-2 px-4 py-2 text-sm ${x.ativa ? "" : "opacity-60"}`}>
              <span>{x.nome}{x.capacidade ? <span className="text-xs text-texto-suave"> · {x.capacidade} lugares</span> : null}{!x.ativa && " · desativada"}</span>
              {gestor && (
                <SelectSalva acao={editarSala} id={x.id} nome="ativa" rotulo="Situação" valor={String(x.ativa)}
                             opcoes={[{ valor: "true", rotulo: "Ativa" }, { valor: "false", rotulo: "Desativada" }]} />
              )}
            </li>
          ))}
        </ul>
      )}
      <div className="border-t border-borda px-4 py-3">
        {gestor ? (
          <FormAcao acao={criarSala} rotulo="Cadastrar sala" limparAoSalvar className="grid gap-3 sm:grid-cols-4">
            <div className="sm:col-span-2">
              <label className={rotuloCampo} htmlFor="sl-nome">Nome</label>
              <input id="sl-nome" name="nome" required maxLength={80} placeholder="Ex.: Sala de reuniões 1" className={campo} />
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="sl-cap">Lugares</label>
              <input id="sl-cap" name="capacidade" type="number" min={1} max={500} className={campo} />
            </div>
          </FormAcao>
        ) : (
          <p className="text-xs text-texto-suave">Reserve a sala ao criar o compromisso. Só sócio e coordenação cadastram salas.</p>
        )}
      </div>
    </Secao>
  );
}

/** Assistente de IA do escritório (backlog 42 e 51): chave da Anthropic, liga e desliga, teste. */
export async function AssistenteIa({ socio }: { socio: boolean }) {
  const cfg = await api.configIa().catch(() => null);
  if (!cfg) return null;
  return (
    <Secao titulo="Assistente de IA">
      <div className="flex flex-col gap-3 px-4 py-3 text-sm">
        <p className="text-texto-suave">
          Resume os andamentos de cada processo e classifica as intimações que as regras automáticas não reconhecem. Usa o modelo Claude
          com a chave da API da Anthropic do escritório (criada em console.anthropic.com); o custo é cobrado pela Anthropic, por uso.
          Por padrão, só saem do escritório os andamentos e as intimações do Diário, que já são públicos; notas internas, clientes e documentos não são enviados.
        </p>
        <p className="text-texto-suave">
          <strong className="font-medium text-texto">Documentos para a IA</strong> (opcional): libera o rascunho de peça a partir da intimação,
          o resumo de documentos, a revisão de contratos e as perguntas ao acervo. Nesses casos o conteúdo do documento, que pode ter dados
          pessoais de clientes, vai para a Anthropic. Cada envio fica na auditoria. Confira o seu contrato com a Anthropic e o RIPD antes de ligar.
        </p>
        <p>
          {cfg.configurada
            ? <>Situação: <strong>{cfg.ativo ? "ligado" : "desligado"}</strong>{cfg.chaveFinal ? ` · chave terminada em …${cfg.chaveFinal}` : ""}{cfg.classificarComIa ? " · classificando intimações" : ""}{cfg.enviarDocumentos ? " · documentos liberados" : ""}</>
            : "Ainda não configurado."}
        </p>
        {socio ? (
          <FormAcao acao={salvarIa} rotulo="Salvar" className="grid gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className={rotuloCampo} htmlFor="ia-chave">Chave da API da Anthropic {cfg.configurada ? "(em branco: mantém a atual)" : "*"}</label>
              <input id="ia-chave" name="chave" type="password" autoComplete="off" placeholder="sk-ant-..." required={!cfg.configurada} className={`${campo} font-mono`} />
            </div>
            <label className="flex items-center gap-2"><input type="checkbox" name="ativo" defaultChecked={cfg.configurada ? cfg.ativo : true} /> Assistente ligado</label>
            <label className="flex items-center gap-2"><input type="checkbox" name="classificarComIa" defaultChecked={cfg.classificarComIa} /> Classificar intimações que as regras não reconhecem</label>
            <label className="flex items-center gap-2 sm:col-span-2"><input type="checkbox" name="enviarDocumentos" defaultChecked={cfg.enviarDocumentos} /> Mandar documentos para a IA (rascunho, resumo, revisão de contratos e perguntas)</label>
            <label className="flex items-center gap-2"><input type="checkbox" name="copiloto" defaultChecked={cfg.copiloto} /> Copiloto: perguntas sobre os dados do escritório</label>
            <label className="flex items-center gap-2"><input type="checkbox" name="resumoAutomatico" defaultChecked={cfg.resumoAutomatico} /> Manter os resumos de processo e da semana em dia</label>
            <div>
              <label className={rotuloCampo} htmlFor="ia-teto">Teto de gasto por mês (R$, em branco: sem teto)</label>
              <input id="ia-teto" name="tetoMesReais" inputMode="decimal" defaultValue={cfg.tetoMesCentavos === null ? "" : (cfg.tetoMesCentavos / 100).toFixed(2)} className={campo} />
            </div>
            <div>
              <label className={rotuloCampo} htmlFor="ia-base">Servidor de IA do escritório (opcional)</label>
              <input id="ia-base" name="baseUrl" defaultValue={cfg.baseUrl ?? ""} placeholder="http://127.0.0.1:4000" className={campo} />
            </div>
            <div className="sm:col-span-2">
              <label className={rotuloCampo} htmlFor="ia-modelo-local">Modelo que esse servidor atende</label>
              <input id="ia-modelo-local" name="modeloLocal" defaultValue={cfg.modeloLocal ?? ""} placeholder="modelo-da-casa" className={campo} />
              <p className="mt-1 text-xs text-texto-suave">
                Com o servidor preenchido, nada sai do escritório: as chamadas vão para ele. Ele precisa atender a mesma API de mensagens
                (um Ollama, LM Studio ou llama.cpp atrás de um proxy compatível, por exemplo).
              </p>
            </div>
          </FormAcao>
        ) : (
          <p className="text-xs text-texto-suave">Só o sócio administrador cadastra a chave.</p>
        )}
        <PontosRevisao socio={socio} />
        {cfg.configurada && (
          <div className="flex flex-wrap gap-2">
            <FormAcao acao={testarIa} rotulo="Testar conexão" pendente="Testando…" variante="secundario" className="flex flex-wrap items-center gap-2">{null}</FormAcao>
            {socio && <FormAcao acao={removerIa} rotulo="Remover chave" pendente="Removendo…" variante="perigo" className="flex flex-wrap items-center gap-2">{null}</FormAcao>}
          </div>
        )}
      </div>
    </Secao>
  );
}

/** Lista de pontos de atenção que a IA confere nos contratos (backlog 167). */
async function PontosRevisao({ socio }: { socio: boolean }) {
  const pontos = await api.pontosRevisao().catch(() => null);
  if (!pontos) return null;
  return (
    <details className="rounded-md border border-borda px-3 py-2">
      <summary className="cursor-pointer text-sm font-medium">Pontos de atenção na revisão de contratos ({pontos.length})</summary>
      {socio ? (
        <FormAcao acao={salvarPontosRevisao} rotulo="Salvar a lista" className="mt-2 flex flex-col gap-2">
          <label className={rotuloCampo} htmlFor="ia-pontos">Um ponto por linha</label>
          <textarea id="ia-pontos" name="pontos" rows={10} defaultValue={pontos.join(String.fromCharCode(10))} className={campo} />
        </FormAcao>
      ) : (
        <ul className="mt-2 list-disc pl-5 text-sm">{pontos.map((p) => <li key={p}>{p}</li>)}</ul>
      )}
    </details>
  );
}

/** Boleto, PIX e nota fiscal de serviço (backlog 87 e 89). */
export async function Cobranca({ socio }: { socio: boolean }) {
  const cfg = await api.configCobranca().catch(() => null);
  if (!cfg) return null;
  return (
    <Secao titulo="Cobrança e nota fiscal">
      <div className="flex flex-col gap-3 px-4 py-3 text-sm">
        <p className="text-texto-suave">
          <strong className="font-medium text-texto">PIX copia e cola</strong>: com a chave PIX do escritório, cada receita em aberto ganha um
          código PIX com o valor certo, para enviar ao cliente. Não precisa de contrato com banco; a baixa é feita por você ao ver o crédito.
        </p>
        <p className="text-texto-suave">
          <strong className="font-medium text-texto">Asaas</strong> (asaas.com): emite boleto e PIX, dá baixa sozinho quando o cliente paga
          (o SciAdv consulta a cada 30 minutos) e emite a nota fiscal de serviço na prefeitura. As tarifas são cobradas pelo Asaas.
          Crie a conta, cadastre lá os dados da prefeitura para notas fiscais e copie a chave da API em Integrações.
        </p>
        <p>
          Asaas: {cfg.asaas ? <strong>conectado ({cfg.ambiente === "sandbox" ? "sandbox de testes" : "produção"}) · chave terminada em …{cfg.asaasFinal}</strong> : "não configurado"}
          {" · "}PIX copia e cola: {cfg.pixChave ? <strong>chave {cfg.pixChave}</strong> : "não configurado"}
        </p>
        {socio ? (
          <FormAcao acao={salvarConfigCobranca} rotulo="Salvar" className="grid gap-3 sm:grid-cols-6">
            <p className="text-xs font-medium sm:col-span-6">PIX do escritório</p>
            <div className="sm:col-span-2">
              <label className={rotuloCampo} htmlFor="cb-pix">Chave PIX</label>
              <input id="cb-pix" name="pixChave" defaultValue={cfg.pixChave ?? ""} placeholder="CNPJ, e-mail, celular ou aleatória" className={campo} />
            </div>
            <div className="sm:col-span-2">
              <label className={rotuloCampo} htmlFor="cb-nome">Nome de quem recebe (até 25 letras)</label>
              <input id="cb-nome" name="pixNome" maxLength={25} defaultValue={cfg.pixNome ?? ""} className={campo} />
            </div>
            <div className="sm:col-span-2">
              <label className={rotuloCampo} htmlFor="cb-cidade">Cidade (até 15 letras)</label>
              <input id="cb-cidade" name="pixCidade" maxLength={15} defaultValue={cfg.pixCidade ?? ""} className={campo} />
            </div>

            <p className="mt-2 text-xs font-medium sm:col-span-6">Asaas</p>
            <div className="sm:col-span-4">
              <label className={rotuloCampo} htmlFor="cb-chave">Chave da API do Asaas {cfg.asaas ? "(em branco: mantém a atual)" : ""}</label>
              <input id="cb-chave" name="asaasChave" type="password" autoComplete="off" placeholder="$aact_..." className={`${campo} font-mono`} />
            </div>
            <div className="sm:col-span-2">
              <label className={rotuloCampo} htmlFor="cb-amb">Ambiente</label>
              <select id="cb-amb" name="ambiente" defaultValue={cfg.ambiente} className={campo}>
                <option value="producao">Produção (cobranças reais)</option>
                <option value="sandbox">Sandbox (testes)</option>
              </select>
            </div>
            {cfg.asaas && <label className="flex items-center gap-2 text-xs sm:col-span-6"><input type="checkbox" name="removerAsaas" /> Desconectar o Asaas (apaga a chave)</label>}

            <p className="mt-2 text-xs font-medium sm:col-span-6">Nota fiscal de serviço (emitida pelo Asaas)</p>
            <div className="sm:col-span-2">
              <label className={rotuloCampo} htmlFor="cb-cod">Código do serviço na prefeitura</label>
              <input id="cb-cod" name="nfseServicoCodigo" defaultValue={cfg.nfseServicoCodigo ?? ""} placeholder="Ex.: 17.14" className={campo} />
            </div>
            <div className="sm:col-span-3">
              <label className={rotuloCampo} htmlFor="cb-serv">Nome do serviço</label>
              <input id="cb-serv" name="nfseServicoNome" defaultValue={cfg.nfseServicoNome ?? ""} placeholder="Ex.: Advocacia" className={campo} />
            </div>
            <div className="sm:col-span-1">
              <label className={rotuloCampo} htmlFor="cb-iss">ISS (%)</label>
              <input id="cb-iss" name="nfseIss" inputMode="decimal" defaultValue={cfg.nfseIss ? String(Number(cfg.nfseIss)).replace(".", ",") : ""} className={campo} />
            </div>
            <div className="sm:col-span-6">
              <label className={rotuloCampo} htmlFor="cb-obs">Observações que vão em toda nota</label>
              <textarea id="cb-obs" name="nfseObservacoes" rows={2} defaultValue={cfg.nfseObservacoes ?? ""} className={campo} />
            </div>
          </FormAcao>
        ) : (
          <p className="text-xs text-texto-suave">Só o sócio administrador muda esta configuração.</p>
        )}
        {cfg.asaas && <FormAcao acao={testarCobranca} rotulo="Testar conexão com o Asaas" pendente="Testando…" variante="secundario" className="flex flex-wrap items-center gap-2">{null}</FormAcao>}
      </div>
    </Secao>
  );
}

/** Assinatura eletrônica dos contratos pela ZapSign (backlog 79). */
export async function AssinaturaEletronica({ socio }: { socio: boolean }) {
  const cfg = await api.configAssinatura().catch(() => null);
  if (!cfg) return null;
  return (
    <Secao titulo="Assinatura eletrônica">
      <div className="flex flex-col gap-3 px-4 py-3 text-sm">
        <p className="text-texto-suave">
          Com a <strong className="text-texto">ZapSign</strong> (zapsign.com.br), o contrato em PDF vai do SciAdv para o cliente assinar pelo celular;
          a ZapSign guarda as evidências (e-mail, IP, data e hora) e o contrato assinado volta para os documentos. Crie a conta, e em
          Configurações › Integração copie o token da API. O custo é cobrado pela ZapSign.
        </p>
        <p>Situação: {cfg.zapsign ? <strong>ligada ({cfg.ambiente === "sandbox" ? "sandbox de testes" : "produção"}) · token terminado em …{cfg.final}</strong> : "desligada"}</p>
        {socio ? (
          <FormAcao acao={salvarConfigAssinatura} rotulo="Salvar">
            <div className="grid gap-3 sm:grid-cols-6">
              <div className="sm:col-span-4">
                <label className={rotuloCampo} htmlFor="zs-token">Token da API da ZapSign {cfg.zapsign ? "(em branco: mantém o atual)" : ""}</label>
                <input id="zs-token" name="token" type="password" autoComplete="off" className={`${campo} font-mono`} />
              </div>
              <div className="sm:col-span-2">
                <label className={rotuloCampo} htmlFor="zs-amb">Ambiente</label>
                <select id="zs-amb" name="ambiente" defaultValue={cfg.ambiente} className={campo}>
                  <option value="producao">Produção</option>
                  <option value="sandbox">Sandbox (testes)</option>
                </select>
              </div>
            </div>
            {cfg.zapsign && <label className="flex items-center gap-2 text-xs"><input type="checkbox" name="remover" /> Desligar (apaga o token)</label>}
          </FormAcao>
        ) : (
          <p className="text-xs text-texto-suave">Só o sócio administrador muda esta configuração.</p>
        )}
        {cfg.zapsign && <FormAcao acao={testarAssinatura} rotulo="Testar conexão com a ZapSign" pendente="Testando…" variante="secundario" className="flex flex-wrap items-center gap-2">{null}</FormAcao>}
      </div>
    </Secao>
  );
}
