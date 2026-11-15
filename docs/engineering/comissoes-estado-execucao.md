# Comissões: estado de execução (2026-11-16)

Resumo para quem retoma o trabalho. Plano: `comissoes-plano-implementacao.md`. Backlog: `docs/product/comissoes-priorizacao.md`.
Nada foi commitado. Nenhuma migration foi aplicada em banco algum. Sem testes em navegador e sem E2E (decisão do usuário).

## Validação final
`npx vitest run --project fast` (rodada limpa, sem outros agentes em execução): 130 arquivos, 3536 passaram, 108 expected fail, 78 todo, 0 falhas.
Não executados: `typecheck` completo, E2E, `tests/db` fora do teste da M-2 (rodado em transação com rollback no container local), queries V-0..V-6 em dados reais.
Algumas rodadas de `eslint` não foram refeitas após o último `--fix`. Erros preexistentes conhecidos: `render.ts`, `payment.delete.ts`, `f1-static`, `pay-entries-bulk` (no-empty), `events.ts`.

## Entregue (código + testes), por PR
| PR | Tema | Observação |
|---|---|---|
| PR-0 | Caracterização e helpers | `docs/testing/comissoes-pr0-verificacao.md` |
| PR-1 | Pagamento individual idempotente (US-02, P2-8) | 409 "já paga"; reserva condicional antes de movimentar |
| PR-2 | Lote de pagamento (US-03, US-17) | Contrato `results[]`; só commission e bonus elegíveis |
| PR-4 | Exclusão com estorno e motivo + lote (US-01) | Sem migration: reutiliza colunas de exclusão existentes |
| PR-5 | Cancelar/excluir OS com comissão paga = 409 (US-11) | Delete condicional (corrida P5-F1) |
| PR-6 | "Filtrar por" entrada/geração/pagamento (US-05) | `dateField`; função única de filtro |
| PR-7 | Relatório coerente (US-12) | Ignora excluídos; gráfico = KPI; filtro de pagamento |
| PR-8 | Recálculo com preview, motivo e regeração com data (US-06) | Backend + modal; sem aviso de cutover |
| PR-9 | Recálculo sem perda (P1-3) | Insere antes de remover |
| PR-10 | Edição de OS: aviso + notificação (US-10) | `total_amount`/`status` no servidor BLOQUEADO (D-1) |
| PR-11 | Modal de resultado do lote (US-15) | |
| PR-12 | Pendente de funcionário removido recolhido (P2-3) | |
| PR-13 | Override vence a regra do plano (P2-2) | |
| PR-14 | Trilha de auditoria por registro (US-08) | Limite de 100 registros por evento |
| PR-15a | `payment_date` em fuso de Brasília (US-14), compatível com date e timestamptz | |
| PR-15b | Migration M-2 ESCRITA, NÃO APLICADA | `supabase/migrations/20240101000111_*.sql`, reversão em `supabase/rollbacks/`, runbook em `docs/engineering/runbooks/comissoes-m2-payment-date.md` |
| PR-16 | Vigência por versão de regra (P2-4) | Valida `effectiveFrom` e conflito |

Revisões independentes (relatórios): `docs/reviews/code/comissoes-pr*.md`, `docs/reviews/tests/comissoes-*.md`, `docs/security/comissoes-pagamento-isolamento.md`, `docs/financial/audits/comissoes/desenho-estorno-pagamento.md`, `docs/data-integrity/audits/comissoes-us14-payment-date-impacto.md`.
A revisão de testes das PR-5 a PR-16 foi por amostragem (mutação mental não concluída).

## NÃO feito / bloqueado (precisa do usuário)
1. **PR-3 (US-16, conta obrigatória no pagamento individual):** adiada. A Q-G não se aplica como decidida (o pagamento de comissão não tem forma de pagamento escolhida). Decidir como sugerir a conta (primeira ativa? conta com forma preferencial?). Inclui SEC-01 (conta excluída/inativa ainda aceita para pagar) e o select de "forma de pagamento preferencial" no modal de conta.
2. **D-1 (PR-10):** `total_amount` e `status` ainda vêm do cliente. Falta a fórmula (hoje só `subtotal - desconto` inline em `CreateModal.vue`) e a regra do status. 3 `it.todo`.
3. **Aviso de OS anterior ao cutover (US-06):** "cutover" não está definido no código.
4. **Q-D/M-1:** a migration M-1 foi descartada (colunas de exclusão já existiam). Confirmar.
5. **Regeração de comissão sem ponto de entrada na tela:** o modal suporta o modo, mas nenhuma tela o chama (fluxo "estornar e regerar").
6. **M-1 da revisão PR-8A:** o recebimento após estorno libera nova comissão pendente (comportamento caracterizado, "a confirmar").
7. **D-6:** extrato ativo de despesa excluída pela tela Financeiro não é estornado; a regeração pode permitir pagamento em dobro.
8. **Exportação** ainda exclui bônus sem OS, enquanto a tela os mostra.
9. **KF-26** recolhe pendente sem evento no histórico.
10. **Bugs correlatos fora do escopo:** `bank_transfer` em EmployeesFilters/SalesItemsFilters/DebtorsFilters; filtro "Sem pagamento" do relatório de funcionários; 5 endpoints que gravam "hoje em UTC" (compras, entrada, parcela, `process-payment`, pagamento extra); exportação do funcionário (`employee-commission-report.ts`).
11. **Adiados pelo usuário:** P0-7 (cadastro duplicado), P1-4 (UNIQUE/RPC), P2-1 (parcial), P2-7.

## Riscos aceitos (registrar em `pending.md` se confirmados)
- **R-1 lost update de saldo:** leitura+escrita sem atomicidade entre escritores (pagamento, lote, recebimentos). O estorno tem lock em memória por instância (`bank-balance.ts`), que não vale entre instâncias. Solução real: RPC/update atômico (exigiria migration).
- **Auditoria grande:** `changes` de lote de 200 itens chega a ~44 KB (teto de 32 KB só se aplica a before/after, `extra` sem teto). Testes S1/S2 como `it.fails`.
- **Duplicidade temporária:** falha na remoção dos antigos no recálculo deixa pendentes duplicados (500 lista os ids).
- **Cancelamento com várias pendentes:** se o 409 vem da segunda em diante, as anteriores já foram apagadas.
- **`snapshotDate`:** pagamento às 21:00:00.000 BRT em ponto é lido como o dia seguinte no histórico (a `timestamptz` da M-2 elimina).
- UNIQUE em Postgres real: detecção por código 23505 não verificada, só por mensagem no fake.
- Notificação: deduplicação lê e insere sem unicidade.

## Produção (executa o usuário)
Ordem obrigatória: (1) deploy do código (inclui PR-15a); (2) backup; (3) M-2 conforme `comissoes-m2-payment-date.md`; (4) smoke "pagar às 21h30 e conferir o dia". Se a M-2 rodar antes do código, todo pagamento novo aparece no dia anterior.
Dados (D-01 a D-21 do backlog) continuam sem correção; nenhuma alteração de dados foi feita nem proposta como executada.
