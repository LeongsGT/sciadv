# 0006. Dependências só depois de 2 semanas publicadas

Situação: em vigor.

## Contexto

Ataques à cadeia de pacotes do npm acontecem. São versões comprometidas que ficam no ar por horas ou dias até serem retiradas. Um sistema que guarda dados sigilosos de clientes não pode instalar a versão publicada hoje de manhã.

## Decisão

O pnpm 11 recusa versões com menos de 14 dias (`minimumReleaseAge`). Pacotes com script de instalação só rodam se estiverem liberados em `allowBuilds`, no `pnpm-workspace.yaml`.

A atualização automática (Dependabot, `.github/dependabot.yml`, backlog 216) segue a mesma regra:

- só propõe versões com 14 dias de publicadas (`cooldown`);
- agrupa por produção e desenvolvimento;
- deixa a mudança de versão maior para revisão à mão.

Cada proposta passa pelo CI inteiro antes de entrar.

## Consequências

**O que se ganha:**

- tempo para a comunidade achar uma versão comprometida antes de ela chegar aqui;
- dependências em dia sem esforço manual.

**O que se paga:**

- uma correção de segurança urgente de uma dependência espera 2 semanas, a não ser que alguém a libere à mão;
- os pull requests do Dependabot precisam de alguém para juntar quando o CI passa.
