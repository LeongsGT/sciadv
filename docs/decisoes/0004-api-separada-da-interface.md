# 0004. API separada da interface; só a API fala com o banco

Situação: em vigor.

## Contexto

A interface em Next.js poderia consultar o banco direto pelas Server Actions. Mas há três pontos a considerar:

- **Outros clientes.** O app do celular, o portal do cliente, a API pública (backlog 199) e as rotinas de fundo precisam das mesmas regras.
- **Rede.** A interface é a única parte exposta na rede do escritório.
- **Uma conexão só.** O PGlite aceita uma conexão por vez (decisão 0002).

## Decisão

A **API (NestJS)** escuta só em 127.0.0.1 e é a única que fala com o banco. Ela concentra:

- validação, permissões e contexto de RLS;
- rotinas: captura, vigia, cobranças, cópia externa;
- integrações.

A **web (Next.js)** é uma camada de tela:

- as páginas e as Server Actions chamam a API pelo cliente em `apps/web/src/lib/api/`, com o token da sessão;
- a web não guarda regra de negócio, a não ser a formatação.

Os tipos das respostas ficam em `packages/contratos` (backlog 213). A web usa todos. As rotas da API que declaram o retorno com eles são conferidas pelo compilador.

## Consequências

**O que se ganha:**

- uma regra vale para todos os clientes;
- o banco nunca fica exposto;
- a API é testada de ponta a ponta sem navegador, nos arquivos `apps/api/test/e2e-*.test.ts`.

**O que se paga:**

- cada função nova mexe em duas pontas: rota na API e chamada e tela na web;
- os contratos ainda não cobrem todas as rotas. O plano é adotá-los nas rotas que forem mexidas.
