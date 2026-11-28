# @sciadv/web

Front-end Next.js 16 (App Router, Cache Components, Tailwind 4). Veja o README da raiz para rodar.

- `src/app/page.tsx`: Cockpit "Meu dia"
- `src/app/processos/page.tsx`: diretório de processos com busca
- `src/lib/api.ts`: cliente da API (só no servidor)

Toda busca de dados sem cache fica dentro de `<Suspense>`: com `cacheComponents` ligado, o build falha se não ficar.
