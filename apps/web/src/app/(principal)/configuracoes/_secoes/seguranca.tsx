import { headers } from "next/headers";
import { salvarPermissoes, salvarPolitica, salvarLoginExterno } from "@/app/acoes";
import { FormAcao } from "@/components/formularios";
import { campo, rotuloCampo } from "@/lib/estilos";
import { Secao } from "@/components/estado";
import { api, type PermissaoPapel, type Permissao, type PoliticaSeguranca as PoliticaSegurancaT } from "@/lib/api";
import { papel } from "@/lib/formato";

const NOMES_PERMISSAO: Record<Permissao, [string, string]> = {
  financeiro: ["Financeiro", "ver e lançar honorários, contratos e despesas"],
  dar_baixa: ["Dar baixa em prazo", "com comprovante de protocolo (sem comprovante é sempre só sócio ou coordenação)"],
  triar_intimacoes: ["Triar intimações", "dar ciência, vincular e agendar audiência pela intimação"],
  excluir: ["Excluir", "documentos, partes e vínculos entre processos"],
  sigilo: ["Sigilo de processo", "definir quem enxerga um processo sigiloso"],
  auditoria: ["Ver a auditoria", "quem fez o quê e quando"],
  relatorios: ["Painel da gestão", "produtividade da equipe, carteira por área e indicadores de êxito"],
};

const PAPEIS_CONFIG = ["coordenador", "associado", "estagiario"] as const;

/** Perfis de permissão por papel (backlog 16). Sócio administrador sempre pode tudo. */
export async function Permissoes() {
  let linhas: PermissaoPapel[];
  try {
    linhas = await api.permissoes();
  } catch {
    return null;
  }
  const pode = (pa: string, pe: string) => linhas.some((l) => l.papel === pa && l.permissao === pe && l.permitido);
  return (
    <Secao titulo="Perfis de permissão">
      <div className="px-4 py-3">
        <p className="mb-3 text-sm text-texto-suave">O que cada papel pode fazer. Sócio administrador pode tudo e não é afetado.</p>
        <FormAcao acao={salvarPermissoes} rotulo="Salvar permissões" className="flex flex-col gap-3">
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="text-left text-xs text-texto-suave">
                  <th className="py-1 pr-3 font-normal">Permissão</th>
                  {PAPEIS_CONFIG.map((pa) => <th key={pa} className="px-2 py-1 text-center font-normal">{papel(pa)}</th>)}
                </tr>
              </thead>
              <tbody className="divide-y divide-borda">
                {(Object.keys(NOMES_PERMISSAO) as Permissao[]).map((pe) => (
                  <tr key={pe}>
                    <td className="py-2 pr-3">
                      <p>{NOMES_PERMISSAO[pe][0]}</p>
                      <p className="text-xs text-texto-suave">{NOMES_PERMISSAO[pe][1]}</p>
                    </td>
                    {PAPEIS_CONFIG.map((pa) => (
                      <td key={pa} className="px-2 py-2 text-center">
                        <input type="checkbox" name="permitida" value={`${pa}:${pe}`} defaultChecked={pode(pa, pe)}
                               aria-label={`${NOMES_PERMISSAO[pe][0]}: ${papel(pa)}`} className="h-4 w-4" />
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </FormAcao>
      </div>
    </Secao>
  );
}

/** Política de senha, 2FA e inatividade do escritório (backlog 18 e 22). */
export async function PoliticaSeguranca() {
  let p: PoliticaSegurancaT;
  try {
    p = await api.politica();
  } catch {
    return null;
  }
  return (
    <Secao titulo="Política de segurança">
      <div className="px-4 py-3">
        <FormAcao acao={salvarPolitica} rotulo="Salvar política" className="grid gap-3 sm:grid-cols-3">
          <div>
            <label className={rotuloCampo} htmlFor="ps-min">Senha com no mínimo (caracteres)</label>
            <input id="ps-min" name="senhaMinima" type="number" min={8} max={64} defaultValue={p.senha_minima} className={campo} />
          </div>
          <div>
            <label className={rotuloCampo} htmlFor="ps-val">Trocar a senha a cada (dias)</label>
            <input id="ps-val" name="senhaValidadeDias" type="number" min={30} max={365} defaultValue={p.senha_validade_dias ?? ""} placeholder="Nunca" className={campo} />
          </div>
          <div>
            <label className={rotuloCampo} htmlFor="ps-ina">Encerrar sessão parada há (minutos)</label>
            <input id="ps-ina" name="inatividadeMinutos" type="number" min={5} max={480} defaultValue={p.inatividade_minutos ?? ""} placeholder="Não encerrar" className={campo} />
          </div>
          <label className="flex items-center gap-2 text-sm sm:col-span-3"><input type="checkbox" name="senhaVariada" defaultChecked={p.senha_variada} /> Senha precisa ter letras e números</label>
          <label className="flex items-center gap-2 text-sm sm:col-span-3"><input type="checkbox" name="exigir2fa" defaultChecked={p.exigir_2fa} /> Verificação em duas etapas obrigatória para todos (quem não tiver é levado a ligar no próximo acesso)</label>
          <p className="text-xs text-texto-suave sm:col-span-3">A regra de senha vale para as próximas trocas. Senha vencida leva a pessoa à tela &quot;Minha segurança&quot; até trocar.</p>
          <div className="sm:col-span-3">
            <label className={rotuloCampo} htmlFor="ps-fora">Acesso de fora do escritório (celular, casa, fórum)</label>
            <select id="ps-fora" name="acessoExterno" defaultValue={p.acesso_externo} className={`${campo} max-w-md`}>
              <option value="bloqueado">Desligado: só na rede do escritório</option>
              <option value="com_2fa">Só para quem tem verificação em duas etapas (recomendado)</option>
              <option value="liberado">Liberado para todos</option>
            </select>
          </div>
        </FormAcao>
        <details className="mt-3 text-sm">
          <summary className="cursor-pointer font-medium text-destaque">Como acessar de fora do escritório</summary>
          <div className="mt-2 flex flex-col gap-2 text-texto-suave">
            <p>O SciAdv continua no computador servidor; um túnel seguro leva até ele, sem abrir portas no roteador. O servidor tem uma
              porta própria para isso, <span className="font-mono">47801</span>, que marca todo acesso como &quot;de fora&quot;.</p>
            <p><strong className="text-texto">Tailscale (recomendado)</strong>: instale o Tailscale (tailscale.com) no servidor e no celular ou notebook de cada
              pessoa, todos na mesma conta do escritório. No servidor, abra o Prompt de Comando e rode <span className="font-mono">tailscale serve --bg 47801</span>.
              O endereço fica como <span className="font-mono">https://nome-do-servidor.sua-rede.ts.net</span>. Só quem está na rede do Tailscale do escritório alcança.</p>
            <p><strong className="text-texto">Cloudflare Tunnel</strong>: para um endereço próprio (ex.: sciadv.seuescritorio.com.br), crie um túnel no painel da
              Cloudflare apontando para <span className="font-mono">http://localhost:47801</span> e instale o conector no servidor. Fica aberto na internet:
              use com a opção &quot;só com verificação em duas etapas&quot;.</p>
          </div>
        </details>
      </div>
    </Secao>
  );
}

/** Login com Google ou Microsoft (backlog 21): o escritório registra o app e cola aqui os dados. */
export async function LoginExterno({ socio }: { socio: boolean }) {
  const cfg = await api.configLoginExterno().catch(() => null);
  if (!cfg) return null;
  const h = await headers();
  const retorno = `${h.get("x-forwarded-proto")?.split(",")[0] || "http"}://${h.get("x-forwarded-host") ?? h.get("host")}/entrar/externo/retorno`;
  return (
    <Secao titulo="Login com Google ou Microsoft">
      <div className="flex flex-col gap-3 px-4 py-3 text-sm">
        <p className="text-texto-suave">
          A equipe entra com a conta Google (Workspace) ou Microsoft 365 do escritório, sem outra senha. Só entra quem tem o mesmo e-mail
          de uma pessoa ativa da equipe; quem tem verificação em duas etapas no SciAdv digita o código depois.
        </p>
        <p>Situação: Google {cfg.google ? <strong>ligado</strong> : "desligado"} · Microsoft {cfg.microsoft ? <strong>ligado</strong> : "desligado"}</p>
        <div className="rounded-md bg-fundo px-3 py-2 text-xs">
          <p>Endereço de retorno para cadastrar no Google Cloud (credencial &quot;Aplicativo da Web&quot;) e no Microsoft Entra (plataforma &quot;Web&quot;):</p>
          <p className="mt-1 break-all font-mono">{retorno}</p>
          <p className="mt-1 text-texto-suave">O Google e a Microsoft só aceitam endereço com https (pelo túnel de acesso externo) ou http://localhost.
            Cadastre o endereço de cada forma de acesso que a equipe usa.</p>
        </div>
        {socio ? (
          <FormAcao acao={salvarLoginExterno} rotulo="Salvar">
            <div className="grid gap-3 sm:grid-cols-6">
              <div className="sm:col-span-3">
                <label className={rotuloCampo} htmlFor="lx-gid">Google: ID do cliente</label>
                <input id="lx-gid" name="googleClientId" defaultValue={cfg.googleClientId ?? ""} placeholder="....apps.googleusercontent.com" className={`${campo} font-mono`} />
              </div>
              <div className="sm:col-span-3">
                <label className={rotuloCampo} htmlFor="lx-gs">Google: chave secreta {cfg.google ? "(em branco: mantém)" : ""}</label>
                <input id="lx-gs" name="googleSegredo" type="password" autoComplete="off" className={`${campo} font-mono`} />
              </div>
              <div className="sm:col-span-2">
                <label className={rotuloCampo} htmlFor="lx-mid">Microsoft: ID do aplicativo</label>
                <input id="lx-mid" name="microsoftClientId" defaultValue={cfg.microsoftClientId ?? ""} placeholder="00000000-0000-..." className={`${campo} font-mono`} />
              </div>
              <div className="sm:col-span-2">
                <label className={rotuloCampo} htmlFor="lx-ms">Microsoft: segredo do cliente {cfg.microsoft ? "(em branco: mantém)" : ""}</label>
                <input id="lx-ms" name="microsoftSegredo" type="password" autoComplete="off" className={`${campo} font-mono`} />
              </div>
              <div className="sm:col-span-2">
                <label className={rotuloCampo} htmlFor="lx-mt">Microsoft: ID do locatário</label>
                <input id="lx-mt" name="microsoftTenant" defaultValue={cfg.microsoftTenant} className={`${campo} font-mono`} />
              </div>
            </div>
            <p className="text-xs text-texto-suave">Para desligar, apague o ID e salve. Na Microsoft, use o ID do locatário do escritório (mais seguro que &quot;organizations&quot;).</p>
          </FormAcao>
        ) : (
          <p className="text-xs text-texto-suave">Só o sócio administrador configura.</p>
        )}
      </div>
    </Secao>
  );
}
