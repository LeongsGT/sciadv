import type { Metadata } from "next";
import Link from "next/link";
import { Suspense } from "react";
import { Carregando, ErroCarga } from "@/components/estado";
import { BotaoImprimir } from "@/components/imprimir";
import { api, ErroApi, type Ripd } from "@/lib/api";
import { dataBr, dataLocal, documentoBr } from "@/lib/formato";

export const metadata: Metadata = { title: "Relatório de impacto (RIPD)" };

const A_PREENCHER = <span className="rounded bg-atencao-fundo px-1 text-atencao">[preencher]</span>;

export default function PaginaRipd() {
  return (
    <div className="mx-auto flex max-w-3xl flex-col gap-5">
      <Suspense fallback={<Carregando />}>
        <Conteudo />
      </Suspense>
    </div>
  );
}

function Titulo({ n, children }: { n: number; children: React.ReactNode }) {
  return <h2 className="mt-6 border-b border-borda pb-1 text-base font-semibold">{n}. {children}</h2>;
}

async function Conteudo() {
  let r: Ripd;
  try {
    r = await api.ripd();
  } catch (erro) {
    if (erro instanceof ErroApi) return <ErroCarga mensagem={erro.message} />;
    throw erro;
  }
  const e = r.escritorio;
  const v = r.volumes;
  const s = r.servicos;
  // Operadores e serviços de fora que recebem dados, conforme o que o escritório ligou.
  const operadores: [string, string, boolean][] = [
    ["Anthropic (assistente de IA)", "Trechos de intimações e processos enviados para classificar e resumir. Não usados para treinar modelos (termos comerciais da API). Servidores nos EUA.", s.ia],
    ["Asaas (cobranças e notas fiscais)", "Nome, CPF/CNPJ, e-mail e valores do cliente para boletos, PIX e NFS-e.", s.asaas],
    ["ZapSign (assinatura eletrônica)", "Documento a assinar, nome, e-mail e telefone dos signatários.", s.zapsign],
    ["Google (login)", "E-mail da pessoa da equipe na hora do login.", s.google],
    ["Microsoft (login)", "E-mail da pessoa da equipe na hora do login.", s.microsoft],
    ["Provedor de e-mail do escritório (SMTP)", "Resumos e avisos enviados à equipe, com títulos de prazos e processos.", s.email],
    ["Serviço de avisos do navegador (Google, Mozilla, Apple)", "Avisos cifrados para o celular da equipe (o serviço não lê o conteúdo).", s.push],
    [`Destino da cópia externa do backup (${s.copiaExterna === "s3" ? "armazenamento S3" : "pasta sincronizada com a nuvem ou HD externo"})`, "Banco e documentos, cifrados com a senha da cópia: o provedor não consegue ler.", Boolean(s.copiaExterna)],
    ["Armazenamento S3 dos anexos", "Documentos, já cifrados com a chave dos anexos.", s.anexosS3],
    ["Provedor da hospedagem do SciAdv", "Todos os dados (versão hospedada).", r.hospedado],
  ];
  const ligados = operadores.filter(([, , on]) => on);
  return (
    <article className="flex flex-col gap-2 text-sm leading-relaxed">
      <div className="flex flex-wrap items-start justify-between gap-3 print:hidden">
        <Link href="/lgpd" className="text-destaque hover:underline">← LGPD</Link>
        <BotaoImprimir />
      </div>
      <h1 className="text-2xl font-semibold tracking-tight">Relatório de impacto à proteção de dados pessoais</h1>
      <p className="text-texto-suave">
        Rascunho gerado pelo SciAdv em {dataBr(dataLocal(r.geradoEm))} com a configuração atual. Revise cada item, complete o que
        está marcado e guarde a versão aprovada (LGPD, art. 38; Resolução CD/ANPD nº 2/2022 para agentes de pequeno porte).
      </p>

      <Titulo n={1}>Identificação</Titulo>
      <p><strong>Controlador:</strong> {e.nome}{e.cnpj ? `, CNPJ ${documentoBr(e.cnpj)}` : ""}{e.cidade ? `, ${e.cidade}${e.uf ? `/${e.uf}` : ""}` : ""}.</p>
      <p><strong>Encarregado (DPO):</strong> {A_PREENCHER} (nome e contato; escritórios de pequeno porte podem indicar só um canal de contato).</p>
      <p><strong>Sistema:</strong> SciAdv, gestão de processos, prazos, clientes, documentos e financeiro{r.hospedado ? ", na versão hospedada" : ", instalado em computador do próprio escritório"}.</p>

      <Titulo n={2}>Descrição do tratamento</Titulo>
      <p><strong>Finalidades:</strong> prestar os serviços de advocacia contratados; acompanhar processos, intimações e prazos; guardar documentos;
        atender e se comunicar com clientes; cobrar honorários e emitir notas fiscais; cumprir obrigações legais e do Estatuto da OAB.</p>
      <p><strong>Titulares:</strong> clientes ({v.clientes}); partes contrárias, testemunhas, peritos e outras pessoas dos processos ({v.outras_pessoas});
        equipe do escritório ({v.equipe}).</p>
      <p><strong>Dados:</strong> identificação (nome, CPF/CNPJ, RG, nascimento, estado civil, profissão), contato (e-mail, telefone, endereço),
        dados processuais ({v.processos} processo(s), {v.sigilosos} sob sigilo interno), documentos ({v.documentos}) e dados financeiros.
        Pode haver <strong>dados sensíveis</strong> (saúde em causas previdenciárias e trabalhistas, dados de crianças e adolescentes em família,
        antecedentes criminais): {A_PREENCHER} (marque as áreas em que o escritório atua).</p>
      <p><strong>Origem:</strong> o próprio titular; publicações oficiais (DJEN e diários); dados públicos dos tribunais (DataJud/CNJ); a equipe.</p>

      <Titulo n={3}>Bases legais</Titulo>
      <ul className="list-disc pl-5">
        <li>Execução do contrato de prestação de serviços com o cliente (art. 7º, V).</li>
        <li>Exercício regular de direitos em processo judicial, administrativo ou arbitral (art. 7º, VI; dados sensíveis: art. 11, II, d).</li>
        <li>Cumprimento de obrigação legal ou regulatória: guarda fiscal, Estatuto e Código de Ética da OAB (art. 7º, II).</li>
        <li>Legítimo interesse para a gestão interna e a segurança da informação (art. 7º, IX), com os cuidados do item 6.</li>
      </ul>

      <Titulo n={4}>Compartilhamento e operadores</Titulo>
      <p>Poder Judiciário e órgãos públicos, nos próprios processos. Serviços de fora ligados neste escritório:</p>
      {ligados.length === 0 ? <p className="text-texto-suave">Nenhum serviço de fora ligado: os dados ficam só no computador do escritório.</p> : (
        <ul className="list-disc pl-5">{ligados.map(([nome, oque]) => <li key={nome}><strong>{nome}:</strong> {oque}</li>)}</ul>
      )}
      {(s.ia || s.google || s.microsoft || s.push || r.hospedado) && (
        <p><strong>Transferência internacional:</strong> parte dos serviços acima fica fora do Brasil (EUA). Base: cláusulas contratuais dos
          provedores (art. 33, II). {A_PREENCHER} (anexar os termos de cada provedor).</p>
      )}

      <Titulo n={5}>Retenção e eliminação</Titulo>
      <ul className="list-disc pl-5">
        <li>Processos encerrados: {e.guarda_anos ? `${e.guarda_anos} anos depois do encerramento` : "sem prazo definido (defina em LGPD → Guarda)"}; depois, documentos e textos das intimações são eliminados com confirmação do sócio.</li>
        <li>Dados financeiros: 5 anos (obrigação fiscal).</li>
        <li>Backups: os das últimas 48 horas e um por dia por 14 dias no servidor{s.copiaExterna ? "; na cópia externa, o número de cópias configurado" : ""}.</li>
        <li>Trilha de auditoria (quem fez o quê e quem abriu cada documento): guardada para segurança e prestação de contas (art. 37).</li>
        <li>Pedidos dos titulares: registrados com prazo de 15 dias; eliminação a pedido quando nada obriga a guardar.</li>
      </ul>

      <Titulo n={6}>Medidas de segurança em uso</Titulo>
      <ul className="list-disc pl-5">
        <li>Isolamento por escritório e por papel no próprio banco de dados (segurança em nível de linha); processos sigilosos só para quem foi designado.</li>
        <li>Anexos cifrados no disco (AES-256-GCM){s.copiaExterna ? "; cópia externa cifrada com a senha da cópia" : ""}; senhas guardadas com scrypt.</li>
        <li>Verificação em duas etapas: {v.com_2fa} de {v.equipe} pessoa(s) com o aplicativo autenticador{e.exigir_2fa ? " (obrigatória no escritório)" : ""}; chave de segurança (FIDO2) disponível.</li>
        <li>Senha com no mínimo {e.senha_minima} caracteres{e.senha_validade_dias ? `, trocada a cada ${e.senha_validade_dias} dias` : ""}; sessão encerrada após {e.inatividade_minutos ?? "—"} minutos sem uso.</li>
        <li>Acesso de fora do escritório: {e.acesso_externo === "bloqueado" ? "desligado" : e.acesso_externo === "com_2fa" ? "só com verificação em duas etapas" : "liberado"}; aviso de login de aparelho novo; sessões por aparelho que podem ser encerradas.</li>
        <li>Trilha de auditoria imutável, inclusive de quem abriu ou baixou cada documento{e.marca_dagua ? "; marca d'água com nome e data nos PDFs baixados por quem não é sócio" : ""}.</li>
        <li>Acesso somente leitura e com data de fim para auditores e estagiários temporários.</li>
        <li>Backup automático com teste mensal de restauração e avisos de falha; links do portal do cliente com validade ({v.links_portal} ativos).</li>
        <li>{A_PREENCHER} Medidas do escritório: criptografia do disco (BitLocker), antivírus, atualizações do Windows, acordo de confidencialidade da equipe, treinamento.</li>
      </ul>

      <Titulo n={7}>Riscos e tratamento</Titulo>
      <table className="w-full border-collapse text-xs">
        <thead><tr className="text-left"><th className="border border-borda p-1.5">Risco</th><th className="border border-borda p-1.5">Probab./Impacto</th><th className="border border-borda p-1.5">Tratamento</th></tr></thead>
        <tbody>
          {[
            ["Acesso indevido por pessoa da equipe", "Média / Alto", "Papéis e permissões, sigilo interno, auditoria das leituras, somente leitura para temporários."],
            ["Roubo ou perda do computador servidor", "Baixa / Alto", "Anexos cifrados, cópia externa cifrada, BitLocker no disco (a confirmar)."],
            ["Ransomware ou falha de disco", "Média / Alto", "Backup diário, cópia externa fora do computador, teste mensal de restauração."],
            ["Roubo de senha (phishing)", "Média / Alto", "Duas etapas ou chave de segurança, aviso de login suspeito, encerrar sessões por aparelho."],
            ["Documento repassado para fora", "Média / Médio", "Marca d'água com nome e data, registro de quem baixou."],
            ["Guarda além do necessário", "Alta / Médio", "Prazo de guarda com aviso e eliminação confirmada pelo sócio."],
            ["Falha de um operador (item 4)", "Baixa / Médio", "Contrato com cláusulas de proteção de dados; só os serviços necessários ligados."],
            ["Perda do prazo de resposta ao titular", "Baixa / Médio", "Registro dos pedidos com prazo e aviso 3 dias antes."],
          ].map(([a, b, c]) => <tr key={a}><td className="border border-borda p-1.5">{a}</td><td className="border border-borda p-1.5">{b}</td><td className="border border-borda p-1.5">{c}</td></tr>)}
        </tbody>
      </table>

      <Titulo n={8}>Aprovação</Titulo>
      <p>Encarregado: ______________________________ Data: ___/___/______</p>
      <p>Sócio responsável: ______________________________ Data: ___/___/______</p>
      <p className="text-xs text-texto-suave">Revise este relatório quando ligar um serviço novo, mudar a forma de trabalho ou a cada 12 meses.</p>
    </article>
  );
}
