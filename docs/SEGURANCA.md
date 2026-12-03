# Segurança do SciAdv: escopo para a revisão externa (pentest)

Material para contratar e orientar a revisão de segurança externa antes de abrir o acesso pela
internet (backlog 137). Ele descreve o que existe e onde estão os pontos sensíveis. **A revisão em si
ainda não foi feita.**

## O que testar

| Superfície | Onde | Observação |
|---|---|---|
| Interface web | porta 47800 (rede) e 47801 (túnel: Tailscale/Cloudflare) | Next.js. A 47801 marca todo pedido como "de fora" |
| Login | `/entrar`; senha, código TOTP, chave FIDO2, Google/Microsoft (OIDC com PKCE e nonce) | limite de tentativas no banco; aviso de aparelho novo |
| Sessão | cookie httpOnly com token HMAC-SHA256 (12 h) + `auth.sessoes` | pode ser encerrada por aparelho; "de fora" segue a política do escritório |
| Portal do cliente | `/portal/<token>` | sem login: vale o link, com validade e revogação; limite de erros |
| Agenda iCal | `/ical/<token>` | link por pessoa |
| API | só em 127.0.0.1 | quem fala com ela é a web; nunca exposta |
| Banco | só em 127.0.0.1 | PGlite ou PostgreSQL |

## Controles que o pentest deve tentar quebrar

1. **Isolamento entre escritórios e papéis.** Toda tabela tem RLS (`isolamento_escritorio`), com
   camadas restritivas por cima:
   - `sigilo_interno`: processo sigiloso, só para quem foi designado;
   - `so_gestao`: financeiro e LGPD;
   - `so_dono`: agenda externa e celular.

   O papel nunca vem do pedido, e sim de `app.usuarios`. Tente ler um processo sigiloso, o financeiro
   como associado, ou dados de outro escritório (versão hospedada).
2. **Somente leitura.** Quem tem esse acesso só faz GET, com exceção da própria conta (`contexto.ts`,
   `permitidoSoLeitura`). Tente escrever por rotas fora da lista.
3. **Documentos.**
   - Os anexos ficam cifrados no disco (AES-256-GCM).
   - A rota `/documentos/:id/arquivo` confere a RLS, registra a leitura e põe marca d'água para quem
     não é sócio.
   - Tente: path traversal pela `storage_key`, tirar a marca d'água, abrir um documento eliminado.
4. **Acesso de fora.** O pedido é marcado como "de fora" pelo endereço usado ou pela porta 47801.
   Tente forjar `x-sciadv-externo`, `x-forwarded-for` ou o `host`.
5. **Segredos.**
   - Os segredos das integrações ficam cifrados no banco (`cifra.ts`).
   - A cópia externa vai cifrada com a senha da cópia (scrypt + AES-256-GCM).
   - Confira se algum segredo aparece em respostas, registros ou na exportação.
6. **CSRF e cabeçalhos.** As Server Actions do Next conferem a origem. Confira os cabeçalhos em
   `next.config.ts` (CSP, `frame-ancestors`, `nosniff`).
7. **Atualização automática e instalador.** A assinatura de código fica em
   `docs/ASSINATURA-DE-CODIGO.md`, e o canal de atualização no item 102.

## Antes de abrir para a internet

- [ ] Revisão externa feita e achados críticos e altos corrigidos.
- [ ] Acesso de fora configurado como "só com verificação em duas etapas" (ou chave de segurança).
- [ ] Túnel com HTTPS (Tailscale Funnel ou Cloudflare Tunnel). Nunca abrir a porta 47800 no roteador.
- [ ] BitLocker ligado no servidor, Windows atualizado e antivírus ativo.
- [ ] Cópia externa ligada e teste de restauração em dia (Servidor e dados).
- [ ] RIPD revisado e aprovado (LGPD → Relatório de impacto).

## Como relatar uma vulnerabilidade

Escreva para o suporte do SciAdv com os passos para reproduzir. Não teste em escritórios reais sem
autorização por escrito.
