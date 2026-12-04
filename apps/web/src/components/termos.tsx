// Termos de uso e política de privacidade do SciAdv (backlog 207). Mudou o texto, muda a versão
// em apps/api/src/infra/implantacao.ts (TERMOS_VERSAO): todos aceitam de novo no próximo acesso.
// A versão 2026-12 ainda passa por revisão jurídica antes da versão comercial.

const h2 = "mt-5 text-base font-semibold";
const p = "mt-2 text-sm leading-relaxed";

export function TextoTermos() {
  return (
    <div>
      <h2 className={h2}>Termos de uso</h2>
      <p className={p}>
        <strong>1. O que é o SciAdv.</strong> Um sistema de gestão para escritórios de advocacia: intimações, prazos, processos, clientes,
        documentos, agenda e financeiro. O escritório recebe uma licença de uso, não exclusiva e intransferível, para as pessoas que ele cadastrar.
      </p>
      <p className={p}>
        <strong>2. O sistema auxilia, o advogado decide.</strong> A captura de intimações e o cálculo de prazos são ferramentas de apoio.
        Fontes oficiais podem atrasar, ficar fora do ar ou mudar de formato, e o calendário de feriados locais depende do que o escritório
        cadastra. A conferência dos prazos e a responsabilidade profissional pelos atos processuais continuam com o advogado.
      </p>
      <p className={p}>
        <strong>3. Onde ficam os dados.</strong> Na instalação no escritório, os dados ficam no computador servidor do próprio escritório.
        Manter esse computador, o backup e a cópia externa funcionando é responsabilidade do escritório; o SciAdv avisa quando algo falha.
      </p>
      <p className={p}>
        <strong>4. Serviços de terceiros.</strong> Integrações como assistente de IA, cobrança, assinatura eletrônica, e-mail e login com
        Google ou Microsoft só funcionam quando o escritório as liga, com contas próprias, e seguem os termos de cada fornecedor.
        Ao ligar o assistente de IA, os trechos enviados para análise vão ao fornecedor escolhido.
      </p>
      <p className={p}>
        <strong>5. Uso adequado.</strong> Cada pessoa usa a própria conta, guarda a senha e a verificação em duas etapas, e acessa só o que
        o seu papel no escritório permite. Tentativas de burlar controles de acesso ficam registradas na auditoria.
      </p>
      <p className={p}>
        <strong>6. Atualizações e suporte.</strong> As atualizações trazem correções e funções novas e podem mudar telas. O suporte atende
        pelos pedidos de ajuda feitos dentro do app; o diagnóstico técnico só vai junto quando a pessoa marca essa opção.
      </p>

      <h2 className={h2}>Política de privacidade</h2>
      <p className={p}>
        <strong>Quem decide sobre os dados.</strong> O escritório é o controlador dos dados pessoais de clientes, partes e equipe que guarda
        no SciAdv (LGPD, art. 5º, VI). O fornecedor do SciAdv só trata dados quando o escritório os envia: pedidos de ajuda e, se
        autorizado, o diagnóstico técnico, que não leva nomes, e-mails nem dados de clientes.
      </p>
      <p className={p}>
        <strong>O que o SciAdv registra sobre quem usa.</strong> Nome, e-mail, papel, entradas no sistema, aparelhos conectados, endereço IP
        e as ações feitas (auditoria), para segurança e para provar quem fez o quê.
      </p>
      <p className={p}>
        <strong>Direitos dos titulares.</strong> O escritório atende pedidos de acesso, correção e eliminação pelas ferramentas da tela LGPD,
        respeitando a guarda exigida por lei e pelo exercício regular de direitos.
      </p>
      <p className={p}>
        <strong>Segurança.</strong> Senhas guardadas só como hash, verificação em duas etapas, anexos e cópias cifrados, isolamento entre
        escritórios no banco de dados e trilha de auditoria que não pode ser alterada.
      </p>
      <p className={p}>
        <strong>Contato.</strong> Dúvidas sobre privacidade vão ao encarregado de dados do escritório e, sobre o software, ao suporte do SciAdv.
      </p>
    </div>
  );
}
