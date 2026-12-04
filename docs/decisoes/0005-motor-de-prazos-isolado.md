# 0005. Motor de prazos isolado, determinístico e testado à parte

Situação: em vigor.

## Contexto

Errar um prazo é o pior erro possível para um escritório. As regras são muitas:

- disponibilização e publicação;
- dias úteis e corridos;
- feriados e recesso;
- dobro;
- ritos;
- prazos em horas.

E elas mudam por lei e por entendimento dos tribunais.

## Decisão

O cálculo mora em `packages/prazos`, sem dependências e sem acesso ao banco:

- **mesma entrada, mesma saída**;
- quem chama fornece o calendário;
- cada resultado traz a memória de cálculo (dias excluídos, prorrogações, avisos) e a versão do motor.

Ele tem três camadas de teste:

1. **Testes de unidade e casos de referência.** Foram calculados à mão, por rito (`test/casos/referencia.json`, `docs/CASOS-PRAZO.md`), e esperam a conferência de um advogado.
2. **Cobertura com piso alto**: 95% das linhas e 100% das funções (backlog 214).
3. **Testes de mutação** com o Stryker (backlog 217). O motor é alterado de propósito e algum teste precisa falhar. O piso é 90% dos mutantes pegos.

## Consequências

**O que se ganha:**

- dá para provar o comportamento do motor sem subir nada;
- a mudança de uma regra aparece como diferença nos casos de referência.

**O que se paga:**

- toda regra nova precisa de caso de referência e de teste que pegue o mutante;
- o calendário (feriados locais, portarias) fica fora do motor e precisa estar certo no banco.
