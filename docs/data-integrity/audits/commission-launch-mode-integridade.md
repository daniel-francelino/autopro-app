# Auditoria de integridade — Modo de comissão como configuração da organização

- Data: 2026-11-14
- Escopo: diff do working tree (branch `dev`) + migração `20240101000110`. Read-only; nenhuma migração executada.
- Referências: `docs/engineering/commission-launch-mode-implementation-plan.md`, `docs/business/commission-launch-mode-org-setting.md` (9.1), `docs/data-integrity/audits/comissoes-integridade.md` (DI-10).
- Validação executada: `npx vitest run tests/fast/service-orders/commission-mode-sync.test.ts tests/fast/settings/organizations-put-commission-mode.test.ts` → 2 arquivos, 42 testes passando. Nenhum teste contra banco real.

## Veredito

**Aprovado com ressalvas (sem achados bloqueantes).** A migração é segura e aditiva, a parte de DI-10 "gravação do modo antes das validações" está fechada, e a corrida no sync é de baixa severidade e não justifica mudança agora. Ressalvas: ordem de deploy obrigatória (migração antes do código) e uma lacuna de abrangência para OS legadas que já têm plano e ainda não liberaram comissão (DIC-03), que precisa de confirmação do stakeholder.

## Verificações

### Migração 20240101000110 (Verificado)

- `ADD COLUMN commission_release_mode varchar(20) NOT NULL DEFAULT 'full'` + `CHECK (IN ('proportional','full'))`, mesmo domínio e mesmo tipo de `service_orders.commission_release_mode` (migração 74). Sem DML; `service_orders` não é tocada.
- Default constante com NOT NULL: no Postgres 11+ é só metadado (sem rewrite). O CHECK faz um scan de `organizations` (tabela pequena). Lock ACCESS EXCLUSIVE curto.
- Postgres: `supabase/config.toml` tem `major_version = 17` (ambiente local). A versão de produção não pode ser verificada pelo repositório.
- Reversível: `DROP CONSTRAINT` + `DROP COLUMN` (descrito no plano, §Rollback). O drop não corrompe histórico, porque cada OS guarda o próprio modo.
- Não é idempotente (sem `IF NOT EXISTS`), o que segue o padrão das migrações do projeto. Aceitável.

### Ordem de deploy (Verificado)

- Código antigo + migração nova: compatível (o código antigo ignora a coluna).
- Código novo sem a migração: quebra. `index.post.ts` lê `organizations.commission_release_mode` e lança 500 se a coluna não existir, o que bloqueia a criação de OS. O mesmo vale para `process-payment` (via sync) e para o PUT da org quando o campo é enviado.
- Conclusão: a ordem migração → código é obrigatória (DIC-01).

### DI-10, parte "gravação antes das validações": FECHADA (Verificado)

- A gravação do modo por escolha do usuário (`releaseCommissionsInFull`) foi removida de `process-payment.post.ts`, junto com o evento `commission.release_mode_changed`. O tipo continua registrado em `os-history/events.ts:38` e `render.ts:234`, o que é compatível com os eventos já gravados.
- `syncOrderReleaseModeFromOrg` roda depois de todas as validações:
  - caminho de reconciliação: status, plano existente e `balanceDue >= -0.01`;
  - caminho normal: linhas não vazias e soma = saldo.
- O sync roda antes de qualquer gravação de parcela.
- Resíduo aceitável: falhas depois do sync (insert de parcela, `createIncomeTransaction`, link) deixam o modo atualizado sem plano. Isso já não é defeito, porque o valor gravado é o modo da org (o mesmo que seria aplicado de novo) e nenhuma comissão foi liberada, então a próxima tentativa ressincroniza. A atomicidade parcial do loop continua sob DI-11.
- A outra parte de DI-10 (`payment.delete` não reseta o modo; em `full` não há claw-back) continua aberta por decisão de negócio (FIN-3 / KF-40). Está fora deste escopo.

### `.neq` com NULL (Verificado)

- `service_orders.commission_release_mode` é `NOT NULL DEFAULT 'proportional'` (migração 74:21). Não existem linhas NULL, então a armadilha de `<> NULL` do PostgREST não se aplica.
- `organizations.commission_release_mode` também é NOT NULL. O guard `!org?.commission_release_mode` → 500 é só defesa extra.

### OS legadas (default 'proportional' da migração 74) (Verificado + Hipótese)

- **OS com comissão já liberada:** o count > 0 impede o sync, e o modo fica como está. Isso atende a 9.1.
- **OS concluídas sem plano e sem comissão:** no próximo `process-payment` passam para o modo da org (`full`). Isso atende 9.1, linha 114 (interpretação do analista, a confirmar).
- **OS com plano já gerado antes do deploy e nenhuma comissão liberada** (por exemplo, todas as parcelas pendentes em `proportional`): `process-payment` nunca roda de novo, porque devolve 409 quando já existe plano. `pay.post`, `receive-extra-payment` e `generate-commissions` não sincronizam. Essas OS ficam em `proportional` para sempre (DIC-03).
- Hipótese: o motor não insere registro quando o delta é ≈ 0. Isso explica por que a OS fica sem comissão liberada mesmo com plano gerado.

### Corrida contagem → update em `syncOrderReleaseModeFromOrg` (Verificado, classificado Baixa)

- A sequência leitura da org → count → update condicional não é atômica.
- **Janela 1:** entre o count (0) e o update, outra requisição da mesma OS libera comissão no modo antigo. Exemplos: `generate-commissions` ou um segundo `process-payment` concorrente, que já é uma corrida pré-existente de plano duplicado. Resultado: existem registros liberados no modo A e a OS passa ao modo B, o que viola a regra "fixo após a primeira liberação". O motor reconcilia por delta no próximo release:
  - A→B = proportional→full: libera o restante;
  - full→proportional: faz claw-back de pendentes, ou emite um aviso se o valor já foi pago.

  Não há duplicação de valor, só aplicação do modo "errado" em uma janela de milissegundos.
- **Janela 2:** a org muda de modo entre a leitura e o update. A OS fica com o modo anterior, o que equivale a a requisição ter chegado um pouco antes. É benigno.
- O update usa `.eq(organization_id)` e `.neq(mode)` (idempotente). O isolamento de tenant foi preservado.
- Recomendação: **não corrigir agora.** O fluxo inteiro já não é transacional (DI-01/DI-11). Quando DI-01 for implementado (RPC transacional), incluir o sync na mesma transação com `UPDATE ... WHERE NOT EXISTS (SELECT 1 FROM employee_financial_records ...)` e um lock da OS (`SELECT ... FOR UPDATE`). Uma RPC só para isso não se justifica isoladamente.

### Critério do count (Verificado)

- O count usa `organization_id + service_order_id + record_type='commission'`, sem filtro de `deleted_at`. É a mesma chave de `existingRecords` no motor (`service-order-commissions.ts:435-439`), então há consistência.
- Registros soft-deleted também "travam" o modo (DIC-05). É conservador e aceitável.

### PUT da organização com auditoria (Verificado)

- Whitelist inclui `commission_release_mode`. Valor fora do domínio, incluindo `null`, retorna 400 antes do banco. O CHECK no banco é a segunda barreira.
- O "antes" é lido somente quando o campo vem no body. `recordAudit` só é chamado se o update deu certo e o valor realmente mudou, e anexa antes/depois à linha de auditoria da própria requisição (`resourceType: 'organization'`, sem I/O e sem lançar exceção). Atende 9.1 (quem, quando, anterior, novo).
- Leitura e update não são atômicos. Com dois PUTs concorrentes, o "antes" de um deles pode estar defasado (DIC-04). O "depois" sempre vem do retorno do update, então o valor final está correto.

## Findings

| ID | Severidade | Status | Descrição | Recomendação |
|---|---|---|---|---|
| DIC-01 | Média (operacional) | Verificado | Código novo sem a migração 110 retorna 500 na criação de OS, no process-payment e no PUT da org. | Deploy obrigatório na ordem migração → código; checar a coluna em produção antes de liberar o código. Backup conforme a prática do projeto. |
| DIC-02 | Baixa | Verificado | Corrida count → update em `syncOrderReleaseModeFromOrg`: a OS pode ficar em modo diferente do usado na primeira liberação, em uma janela de milissegundos. Não há duplicação de valor. | Aceitar e documentar. Incorporar ao RPC transacional de DI-01 (update condicional `NOT EXISTS` + `FOR UPDATE`). |
| DIC-03 | Média (abrangência) | Verificado (comportamento) / Hipótese (volume) | OS com plano gerado antes do deploy e sem comissão liberada nunca sincronizam (o sync só existe em process-payment, que devolve 409 quando já há plano). Isso diverge da interpretação de 9.1, linha 114. Vale também para OS novas cuja org muda de modo depois do plano. | Confirmar com o stakeholder se "no pagamento" = só na geração do plano (comportamento atual, coerente com o comentário da migração) ou se deve valer também em `pay.post`/`receive-extra-payment`. Medir o volume com uma consulta read-only autorizada: OS com parcelas, sem `employee_financial_records` de commission, e `commission_release_mode <> org`. |
| DIC-04 | Baixa | Verificado | O "antes" auditado no PUT da org pode estar defasado com PUTs concorrentes. | Aceitar. Se precisar de exatidão: `UPDATE ... RETURNING` com o valor antigo via RPC, ou trigger de auditoria. |
| DIC-05 | Informativo | Verificado | Registros de comissão soft-deleted contam como "liberada" e fixam o modo. | Manter (conservador). Documentar caso a semântica de "excluir comissão" (DI-08) mude. |
| DIC-06 | Informativo | Verificado | DI-10, parte "gravação antes das validações": fechada. Parte "delete/estorno em full": aberta (FIN-3/KF-40). | Atualizar o status de DI-10 em `comissoes-integridade.md`. |

## Testes de regressão sugeridos (não implementados)

- process-payment com validação falhando (soma ≠ saldo, linhas vazias, plano existente) não altera o modo da OS. Já está coberto em parte por `commission-mode-sync.test.ts`; confirmar o caso 409.
- OS com plano pré-existente e sem comissão + org `full`: pagar uma parcela mantém o modo atual (documenta DIC-03 até a decisão).
- Migração: em um banco local de teste, inserir uma org sem a coluna resulta em `full`, e um valor inválido viola o CHECK.
