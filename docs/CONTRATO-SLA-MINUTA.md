# Minuta de Contrato de Licenciamento, SLA e Privacidade do SciAdv

> **AVISO IMPORTANTE (item 500 — 🟡):** Este texto é uma **minuta estrutural inicial** para
> facilitar o trabalho do advogado responsável pela operação comercial do SciAdv. Nenhum prazo de
> SLA, multa, foro ou condição comercial definitiva entra em vigor sem revisão e assinatura jurídica
> pelo titular do produto.

## 1. Objeto e modalidades
- **Instalação local (no servidor do escritório)**: os dados permanecem integralmente na máquina do
  escritório, com banco de dados e anexos cifrados (AES-256-GCM) sob controle exclusivo do cliente.
- **Versão hospedada (SaaS)**: o operador mantém a infraestrutura com isolamento lógico por
  escritório (Row-Level Security) e cópias de segurança cifradas.

## 2. Propriedade dos dados e portabilidade sem reféns
- Todos os dados cadastrados (processos, clientes, documentos, financeiro e auditoria) pertencem
  exclusivamente ao escritório contratante.
- O escritório pode exportar a base completa a qualquer momento em formato aberto (JSON + CSV +
  dicionário de campos + documentos decifrados), inclusive após eventual encerramento do contrato.

## 3. Privacidade e LGPD (Lei 13.709/2018)
- O escritório figura como **Controlador** dos dados pessoais de seus clientes e partes; na versão
  hospedada, o operador do SciAdv atua como **Operador** sob instruções do Controlador.
- Telemetria técnica é opcional, desligada por padrão e jamais coleta dados de clientes, números
  CNJ, peças ou valores financeiros.
- Acesso remoto de suporte ocorre exclusivamente mediante autorização expressa e temporária do
  sócio administrador, registrada em trilha de auditoria.

## 4. Nível de Serviço (SLA) — campos a definir pelo titular
- Disponibilidade alvo na versão hospedada: `[DEFINIR % — ex.: 99,5% mensal]`
- Janela de manutenção programada: `[DEFINIR — respeitando a janela escolhida pelo escritório]`
- Tempo de primeira resposta do suporte por criticidade: `[DEFINIR]`
- Foro e vigência: `[DEFINIR]`
