Versão de desenvolvimento do MVP do SciAdv para rodar no Windows com dados de demonstração.

## Como baixar e executar

1. Baixe o arquivo **SciAdv-vX.Y.Z.zip** abaixo, em "Assets", e extraia numa pasta.
2. Abra a pasta `SciAdv` e dê dois cliques em **`Iniciar SciAdv.cmd`**.

Não é preciso instalar nada antes. Na primeira execução (uns 3 a 5 minutos, precisa de internet) ele:
- baixa uma cópia portátil do Node.js 22 de nodejs.org, confere a assinatura SHA-256 e guarda em `%LOCALAPPDATA%\SciAdv\runtime`, se o Node 22 não estiver instalado;
- instala as dependências do projeto.

Em seguida ele sobe o banco, a API e o web e abre o navegador em http://localhost:3000. Nas próximas vezes abre em segundos. Para encerrar, feche a janela preta.

Se o Windows mostrar "O Windows protegeu o computador", clique em "Mais informações" e depois em "Executar assim mesmo". O aviso aparece porque o arquivo veio da internet e não é assinado.

## O que tem nesta versão

- Cockpit "Meu dia": alertas críticos, prazos fatais dos próximos 5 dias úteis com marcos internos, audiências de hoje, revisões pendentes e intimações.
- Diretório de processos com busca por número CNJ, classe ou parte.
- Motor de prazos (dias úteis e corridos, recesso, feriados, prazo em dobro) exposto em `POST /prazos/calcular`.
- Banco em memória com um escritório de demonstração, recriado a cada início.

## Limitações

- Não há login: o usuário da demonstração é definido em `apps/web/.env.local`.
- Os dados são de demonstração e somem ao fechar.
- Regras de prazo e calendário ainda pendentes de validação por especialista.
