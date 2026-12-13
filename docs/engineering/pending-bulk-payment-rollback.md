# Pendência: rollback silencioso em pagamentos em lote

Status: **aberta, aguarda decisão de negócio**. Origem: lint `no-empty` (5 erros), levantado na análise de lint de 2026-11-12.

## Onde

- `server/api/financial/pay-commissions-bulk.post.ts`, linhas 196 a 214 (três `try { ... } catch {}` no rollback do `catch` principal)
- `server/api/financial/pay-entries-bulk.post.ts`, linhas 147 e 148 (`no-empty`), mesma lógica

## Comportamento atual (verificado no código)

Quando um item do lote falha, o rollback tenta, em best-effort:

1. apagar o extrato bancário criado (`bank_account_statements`);
2. restaurar `current_balance` da conta (`bank_accounts`) para o valor anterior;
3. fazer soft delete do lançamento financeiro (`softDeleteFinancialTransaction`).

Cada passo tem seu próprio `catch {}` vazio. Falha de rollback é engolida sem log. A linha do lote sai como `status: 'failed'` com a mensagem do erro original, então quem consome a API não sabe que o desfazer falhou.

## Risco

- Falha no passo 2: saldo da conta fica incorreto, sem aviso.
- Falha no passo 1 ou 3: extrato ou lançamento órfão, sem aviso.

Classificação: integridade de dados e dinheiro. Risco alto.

## Ponto a confirmar (hipótese)

O cliente Supabase normalmente **não lança exceção** quando o banco recusa `.delete()` ou `.update()`: ele devolve `{ error }`. Se for assim, os `catch` quase nunca executam, e a falha passa sem nenhum sinal. Confirmar com um teste que force erro no banco antes de corrigir.

## Opções (escolha de negócio, não de lint)

1. **Só logar** o erro de rollback. Resposta da API inalterada. Não corrige o saldo, só torna a falha visível. Requer escolher o logger do projeto.
2. **Expor na resposta** (ex.: `rollback_failed: true` por linha). Muda o contrato da API; front e testes precisam acompanhar.
3. **Tratar como incidente de integridade**: levar ao `data-integrity-auditor` antes de alterar, avaliando se é preciso reconciliação manual dos saldos já afetados.

Recomendação: 3 antes de 1 ou 2, e depois 1 como correção mínima.

## Antes de mudar qualquer linha

- Confirmar o comportamento do Supabase com teste de falha forçada (`pnpm test:db`).
- Não trocar o `catch` vazio por `/* ignore */` nem por `eslint-disable`.
- Não alterar a ordem das operações do rollback nem o payload da resposta sem aprovação.
- Verificar se já há saldos inconsistentes em produção, sem acesso a dados reais sem autorização.

## Relacionados

- Análise de lint: `docs/engineering/typecheck-lint-analysis.md`
