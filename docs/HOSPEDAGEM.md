# SciAdv hospedado (Docker)

Preparação da versão hospedada (backlog 128), para quem não quer servidor no escritório. **Ainda não
é um serviço pronto.** Faltam:

- o provedor de nuvem e o contrato (com DPA, por causa da LGPD);
- o cadastro de escritórios novos pela internet (hoje, o primeiro acesso cria um escritório só);
- a cobrança;
- a revisão de segurança externa (item 137).

O que já existe e o CI testa a cada envio: a imagem monta, sobe com PostgreSQL e responde.

## O que roda

| Serviço | Imagem | O quê |
|---|---|---|
| `postgres` | `postgres:18` | banco (volume `banco`) |
| `migrar` | `sciadv` | aplica as migrações e termina |
| `api` | `sciadv` | API, só na rede interna do Docker; anexos no volume `arquivos` |
| `web` | `sciadv` | interface na porta 3000 |

A imagem roda com `SCIADV_HOSPEDADO=sim`. Nesse modo, as telas de servidor (disco, backup, cópia
externa e S3) não aparecem para os escritórios, porque a infraestrutura é do provedor.

## Subir

```
cp deploy/exemplo.env deploy/.env      # e troque todos os valores
docker compose -f deploy/docker-compose.yml --env-file deploy/.env up -d --build
```

- `SCIADV_CHAVE_ARQUIVOS` são 32 bytes em base64:
  `node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"`. Guarde uma cópia
  fora do servidor: sem ela os anexos não abrem.
- Ponha um proxy com HTTPS na frente (Caddy, Nginx, Cloudflare) e só então abra para a internet.
  A web confia em `x-forwarded-proto` para o cookie seguro.

## Backup na hospedagem

- **Banco**: o `pg_dump` diário do provedor ou do próprio contêiner. O PostgreSQL gerenciado já
  costuma ter backup (RDS, Cloud SQL, Neon).
- **Anexos**: o volume `arquivos`, já cifrado com a chave dos anexos. Copie para um S3 com
  versionamento.
- Teste a restauração uma vez por mês, num ambiente separado.
