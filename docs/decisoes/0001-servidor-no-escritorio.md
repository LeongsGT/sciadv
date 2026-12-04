# 0001. Servidor no próprio escritório, num app de desktop

Situação: em vigor.

## Contexto

O público é o escritório de advocacia de 4 a 35 pessoas, quase sempre sem TI. Há três pontos a pesar:

- **Sigilo.** Processos, documentos de clientes e dados pessoais sensíveis exigem cuidado com sigilo profissional e LGPD.
- **Desconfiança.** Muitos escritórios desconfiam de guardar tudo "na nuvem de outra empresa".
- **Custo e conexão.** Uma assinatura mensal por pessoa pesa, e a internet de muitos escritórios cai.

## Decisão

O SciAdv é um app de Windows feito em Electron. Num dos computadores do escritório, o app sobe três processos:

- o banco;
- a API;
- a interface web.

Os outros computadores, e o celular, acessam pela rede local, na porta 47801.

A versão hospedada (Docker, `deploy/`) é uma segunda forma de instalar. Ela não substitui esta.

## Consequências

**O que se ganha:**

- os dados ficam no escritório;
- o app funciona sem internet, exceto a captura e as integrações;
- não há custo de servidor.

**O que se paga:**

- **Backup é do escritório.** Por isso vieram o backup diário, a cópia externa cifrada, o teste de restauração mensal e a restauração num computador novo (backlog 121, 122 e 203).
- **Atualização é por instalador.** O app se atualiza sozinho e precisa de um endereço público para as releases (backlog 102).
- **O computador servidor precisa ficar ligado.** Daí o servidor reserva (`docs/SERVIDOR-RESERVA.md`).
