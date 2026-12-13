# Migração dos relatórios: guia de deploy (grupos de despesa, base de data por conclusão, comissões na Visão Geral)

> O nome do arquivo ficou do primeiro tema (grupos de despesa, BL-58). O documento agora cobre **vários temas** do mesmo pacote de relatórios e é o guia único de deploy deles. Não foi renomeado para não quebrar links existentes.

Escrito para: quem vai levar este pacote para produção (desenvolvedor responsável pelo deploy e responsável pelo produto). Status em 2026-11-21: implementado e validado **só no banco local e nos testes**; nada foi aplicado em produção.

## 0. Temas deste documento

| Tema | Migrations / código | Seção |
|---|---|---|
| **A. Grupos de despesa nas categorias** (BL-58) e Visão Geral por grupo | 116, 117 | 1 a 9 |
| **B. Receita por data de conclusão** (Visão Geral e Clientes) | 114 (flag), 117, 118, 119, 120 (editadas) | **11 (passo de atenção)** |
| **E. Gráfico "Faturamento vs Custo" mensal** (últimos 12 meses) | 122 | 14 |
| **D. Relatório de Comissões no banco** (RPCs `report_commissions` e `report_commission_base`; seletor "Filtrar por" com Conclusão e Referência) | 121 | 13 |
| **C. Comissões nos custos da Visão Geral** (pendentes e a lançar em Custo estimado) | sem migration: `server/utils/report-overview-commissions.ts` | 12 |
| **F. Data de vigência das comissões** (**PLANEJADO / NÃO IMPLEMENTADO**) | 3 migrations a definir (depois da 123): colunas na organização, `due_date` + backfill, RPC | **15 (passo de atenção)** |
| **G. Comportamento da categoria de despesa: Fixa / Variável** (BL-58, parte "Comportamento"; **IMPLEMENTADO no código, NÃO MIGRADO EM PRODUÇÃO**) | 133, 134 | **16 (passo de atenção: não esquecer em prod)** |

As migrations 111 a 113 (data de pagamento de comissão, agendamento automático, permissões de recebimento) não são tratadas aqui. A ordem entre elas e as deste pacote deve seguir a numeração.

> **Atenção antes do deploy (tema B):** a Receita bruta e o Relatório de Clientes mudaram de data de entrada para **data de conclusão**. Os totais de meses passados mudam para as OS cuja conclusão caiu em mês diferente da entrada. Leia a seção 11 e rode as consultas de impacto **antes** de liberar.

> **Atenção com as comissões (tema F, PLANEJADO / NÃO IMPLEMENTADO):** está planejada uma **data de vigência** para cada comissão, com migration que **converte o histórico** (comissões pagas passam a ter vigência = dia do pagamento; as sem pagamento, dia 5 do mês seguinte). Ela muda a coluna "Referência" do relatório de Comissões e a contagem de "+45 dias". As migrations e o código **ainda não existem**; leia a seção 15 antes de planejar qualquer deploy de comissões.

---

# Tema A: grupos de despesa (BL-58)

 Os números e exemplos abaixo vêm do banco local de desenvolvimento (uma organização de demonstração) e servem de guia: **refaça as consultas em produção antes de agir**.

> **Por que este tema é importante.** Esta feature muda números que o cliente já vê (custo bruto, lucro, margem). O que decide os números é o **grupo de cada categoria**, e as categorias de produção foram criadas livremente pelos clientes (nomes como "CUSTO VARIÁVEL" misturam peças, jurídico e frete). Subir o código sem categorizar e organizar as categorias entrega um relatório tecnicamente correto, mas com números enganosos. A categorização é **parte do deploy**, não um extra.

## 1. O que vai para produção

| Item | Arquivo | Efeito |
|---|---|---|
| Migration 116 | `supabase/migrations/20240101000116_add_expense_group_to_financial_categories.sql` | Coluna `financial_categories.expense_group` (padrão `unclassified`, com CHECK), classificação das categorias padrão de despesa e a coluna **`counts_in_result`** ("entra no lucro?", ver 16.8). Idempotente. |
| Migration 117 | `supabase/migrations/20240101000117_create_report_overview_rpc.sql` | Função `report_overview(uuid, date, date, text[])`, que agrega a Visão Geral no banco. **Depende da coluna da 116.** |
| Rollbacks (manuais) | `supabase/rollbacks/20240101000116_*.down.sql` e `…117_*.down.sql` | Ficam fora de `migrations/`: nunca rodam sozinhos. |
| Lista de grupos | `lib/utils/expense-groups.ts` | Fonte única: chave, rótulo, descrição e se o grupo entra no Resultado (`inResult`). |
| API e tela de categorias | `server/api/financial/categories/*`, `app/pages/app/financial/categories.vue`, `app/components/financial/categories/FormModal.vue` | Campo Grupo no cadastro, coluna Grupo na lista e aviso de categorias sem classificação. |
| Visão Geral | `server/api/reports/overview.get.ts`, `app/pages/app/reports/index.vue` | Cards novos (receita/custo/lucro estimados e previstos), popovers por grupo, grupos fora do Resultado. |
| Edge Function | `supabase/functions/stripe-webhook/index.ts` | Cópia da lista de categorias padrão, já com o grupo. **Precisa de redeploy** (ver seção 4). |

> A numeração importa. A RPC (117) referencia a coluna criada pela 116. Com a ordem invertida a criação da função falha com `column fc.expense_group does not exist` (verificado no banco local). Por isso a RPC é a 117 e não a 115.

### Regras de negócio embutidas (decididas no backlog BL-58, 2026-11-16, e em 2026-11-20)

- **Atualização (tema G, seção 16.8):** o que fica fora do Resultado agora é decidido **por categoria** (`financial_categories.counts_in_result`). A lista abaixo é só o **padrão sugerido pelo grupo** (backfill e valor inicial ao escolher o grupo); os relatórios leem o campo da categoria.
- Ficam **fora do Resultado** por padrão (aparecem só como informação, "fora do Resultado, só Caixa"): `investment` (Investimento), `owner_withdrawal` (Retirada do sócio), `debt_financing` (Dívidas e financiamentos) e, **desde 2026-11-21 (decisão do responsável), `parts_materials` (Peças e materiais)**, porque o custo das peças já entra pelo custo das OS finalizadas e contar a compra de novo duplicaria. Os demais grupos, incluindo `unclassified`, **entram** no Resultado.
- **Custo bruto** = despesas pagas dentro do Resultado + custo das peças das OS finalizadas. **Custo estimado** = despesas a pagar dentro do Resultado + custo das peças das OS em andamento.
- Categorias padrão não são editáveis; o grupo delas é fixo. Só as categorias personalizadas têm o grupo escolhido pelo cliente.
- O campo "Comportamento" (Fixa/Variável) do BL-58 foi implementado depois, no **tema G** (seção 16, migration 133).

## 2. Por que a categorização é obrigatória

1. **Todas as categorias personalizadas existentes nascem `unclassified`.** Enquanto ficarem assim, o relatório trata tudo como parte do Resultado, inclusive pró-labore, empréstimo, cartão de crédito e investimento. Os números ficam iguais aos de antes da feature, mas sem a separação que a feature promete.
2. **No momento em que alguém classifica** uma categoria como Retirada do sócio, Investimento ou Dívidas, os números do relatório **mudam de uma vez**. No banco local, em outubro/2026, o custo bruto foi de R$ 130.142,20 para R$ 101.256,62 (R$ 28.885,58 em 28 registros saíram do Resultado). O cliente vai notar.
3. **A categoria é o único sinal que o sistema tem.** Uma categoria que mistura grupos (ex.: "CUSTO VARIÁVEL" com peças e honorários) não pode ser classificada com precisão. Classificar pelo grupo dominante distorce o relatório.

## 3. Ordem recomendada

Classificar **antes** de subir o código novo, para o cliente já ver os números corretos no primeiro acesso:

1. **Backup** do banco de produção (ou ponto de restauração).
2. **Aplicar a migration 116.** O código atual ignora a coluna nova, então não há efeito visível.
3. **Categorizar e organizar as categorias** de cada organização (seções 5 e 6).
4. **Deploy do código** (backend e frontend) e **aplicar a migration 117**. O endpoint novo chama a RPC: se o código subir antes da 117, a Visão Geral devolve erro 500.
5. **Redeploy da Edge Function** `stripe-webhook` (seção 4).
6. **Validar** (seção 7) e só então comunicar o cliente.

> **Passo de atenção (tema B, seção 11):** antes do passo 4, aplicar também a migration 114 (anterior ao código) e rodar as consultas de impacto da seção 11.3. A 117 agora traz a Receita bruta por data de conclusão, e as RPCs 118, 119 e 120 (Clientes e pagamentos das OS) devem ir junto, na ordem da numeração. Os totais de meses passados mudam; avise junto com a mudança de grupos.

Sobre o item 4: a migration 117 só cria uma função (não altera tabelas nem dados). O código antigo não usa a função, então aplicar a 117 antes do deploy do código não quebra nada. A ordem segura é **117 primeiro, código depois**.

## 4. Edge Function e organizações novas

Organizações criadas pelo fluxo do Stripe recebem as categorias padrão de duas fontes duplicadas, que **precisam ficar iguais à mão**: `server/utils/financial-category-defaults.ts` e `supabase/functions/stripe-webhook/index.ts` (Deno). Sem o redeploy da função, organizações novas nascem com as padrão `unclassified`. Siga o processo de deploy de Edge Functions do projeto (não verificado neste documento).

A lista de grupos válidos também existe em três lugares: `lib/utils/expense-groups.ts`, o CHECK da migration 116 e o webhook. Um grupo novo exige alterar os três.

## 5. Como categorizar (por organização)

Quem classifica: o ideal é o **próprio cliente pela tela** de categorias (a tela mostra o aviso de "sem classificação"). Para organizações com muitas categorias ou clientes que não vão fazer, um responsável interno pode classificar por script, **com autorização, uma organização por vez e conferindo antes e depois**.

### 5.1 Listar as categorias e o uso (somente leitura)

```sql
SELECT fc.organization_id, fc.id, fc.name, fc.is_default, fc.expense_group,
       COUNT(t.id) AS lancamentos, COALESCE(SUM(t.amount), 0) AS total
FROM public.financial_categories fc
LEFT JOIN public.financial_transactions t
       ON t.category_id = fc.id AND t.deleted_at IS NULL
WHERE fc.type = 'expense' AND fc.deleted_at IS NULL
GROUP BY fc.organization_id, fc.id, fc.name, fc.is_default, fc.expense_group
ORDER BY fc.organization_id, total DESC;
```

Para saber **o que há dentro** de uma categoria (descrições dos lançamentos):

```sql
SELECT upper(btrim(description)) AS descricao, COUNT(*) AS n, SUM(amount) AS total
FROM public.financial_transactions
WHERE organization_id = '<ORG>' AND category_id = '<CATEGORIA>' AND deleted_at IS NULL
GROUP BY 1 ORDER BY total DESC LIMIT 20;
```

### 5.2 Guia de classificação

| Grupo (chave) | Para que serve | Exemplos de categoria |
|---|---|---|
| Peças e materiais (`parts_materials`) | Compra de peças, lubrificantes e insumos aplicados nas OS | PEÇAS, Fornecedores (padrão) |
| Serviços terceirizados (`outsourced_services`) | Retífica, usinagem, funilaria, mecânica parceira | TERCEIRIZADO |
| Pessoal (`personnel`) | Salários, encargos, 13º, comissões, alimentação | Salários (padrão), CUSTO COM PESSOAL |
| Instalações e utilidades (`facilities_utilities`) | Aluguel, energia, água, internet, telefone | Aluguel (padrão) |
| Administrativo e serviços (`administrative`) | Contabilidade, jurídico, sistema, seguros, tarifas bancárias | |
| Operacional (`operational`) | Ferramentas, material de consumo, frete, combustível, garantia | |
| Impostos e taxas (`taxes_fees`) | Simples/DAS, ISS, taxa de maquininha | Impostos (padrão) |
| Marketing (`marketing`) | Anúncios, brindes | Marketing (padrão) |
| Outros (`other`) | O que não encaixa | Outros (padrão) |
| **Fora do Resultado:** Investimento (`investment`) | Máquinas, reforma, imóvel, consórcio | Investimento |
| **Fora do Resultado:** Retirada do sócio (`owner_withdrawal`) | Pró-labore, retiradas, despesas pessoais pagas pela empresa | pró-labore |
| **Fora do Resultado:** Dívidas e financiamentos (`debt_financing`) | Parcelas de empréstimo, fatura de cartão | EMPRÉSTIMO, CARTÃO DE CRÉDITO |
| Sem classificação (`unclassified`) | Ainda não analisada | |

Esta lista de grupos é a proposta a partir do backlog e de uma pesquisa para oficinas; vale confirmar com um contador antes de apresentar ao cliente.

### 5.3 Aplicar a classificação por script (por organização)

Sempre em transação, só para categorias personalizadas, e conferindo o resultado antes do `COMMIT`:

```sql
BEGIN;
UPDATE public.financial_categories
SET expense_group = CASE name
      WHEN 'PEÇAS' THEN 'parts_materials'
      WHEN 'pró-labore' THEN 'owner_withdrawal'
      -- ... uma linha por categoria decidida
    END
WHERE organization_id = '<ORG>' AND type = 'expense' AND is_default = false
  AND deleted_at IS NULL AND expense_group = 'unclassified'
  AND name IN ('PEÇAS', 'pró-labore' /* , ... */);
SELECT name, expense_group FROM public.financial_categories
WHERE organization_id = '<ORG>' AND type = 'expense' AND deleted_at IS NULL ORDER BY expense_group, name;
-- conferiu? COMMIT; senão ROLLBACK;
```

### 5.4 Medir o impacto antes de liberar

Com a 117 aplicada, compare o mesmo período com e sem as exclusões (troque o período e a organização):

```sql
SELECT (public.report_overview('<ORG>', '2026-10-01', '2026-10-31', '{}'::text[]))->>'paidExpenses' AS sem_exclusao,
       (public.report_overview('<ORG>', '2026-10-01', '2026-10-31',
          ARRAY['investment','owner_withdrawal','debt_financing']))->>'paidExpenses' AS com_exclusao;
```

Registre a diferença por organização para o suporte saber explicar a mudança ao cliente.

## 6. Como organizar as categorias (limpeza dos dados)

A classificação só é precisa quando cada categoria representa **um** grupo. Problemas encontrados no banco local (exemplos reais de como os clientes usam o sistema):

| Problema | Exemplo | Efeito no relatório |
|---|---|---|
| **Categoria que mistura grupos** | "CUSTO VARIÁVEL" tem retífica e peças, honorários advocatícios, custas, motoboy e furadeira; "CUSTO FIXO" tem contabilidade, sistema, energia, locação de veículo, seguros e "APLICAÇÃO" (transferência para investimento); "DOAÇÃO" tem INSS, financiamento de imóvel e plano de saúde (despesas pessoais) | Qualquer grupo escolhido distorce parte do valor |
| **Lançamento na categoria errada** | Em "EMPRÉSTIMO": IPVA e licenciamento do veículo, boletos de retífica (peças) e parcelamentos do Simples | Custos reais saem do Resultado junto com a dívida |
| **Nomes duplicados por grafia** | "salarios" e "Salários"; "PROLABORE" e "pró-labore"; "CUSTO VARIAVEL" e "CUSTO VARIÁVEL" | Categorias separadas para a mesma coisa |
| **Juros misturados à dívida** | Parcelas de empréstimo (principal + juros) e linhas "JUROS …" na mesma categoria | O custo financeiro (juros) some do Resultado junto com a dívida |
| **Fatura de cartão** | "CARTÃO DE CRÉDITO" é a soma de compras que podem já estar lançadas em outras categorias | Se as compras não foram lançadas à parte, ficam fora do Resultado; se foram, há duplicidade |
| **Comissões em "Salários"** | O pagamento de comissão usa a categoria padrão "Salários" | Comissão e salário ficam no mesmo grupo (Pessoal), sem separar fixo de variável |

Passos de organização por organização:

1. **Unir duplicadas.** O endpoint `POST /api/financial/categories/:id/migrate` move **todos** os lançamentos de uma categoria para outra (em lotes de 500). Serve para unir "salarios" em "Salários".
2. **Dividir categorias mistas.** O endpoint acima não divide: ele move a categoria inteira. Para dividir "CUSTO VARIÁVEL", crie categorias novas (ex.: Jurídico, Frete, Ferramentas) e mova os lançamentos **um a um pela tela** (edição do lançamento) ou por script, selecionando por descrição. Script de movimentação em massa exige autorização e deve ser feito por organização, em transação, com a lista de descrições conferida antes.
3. **Corrigir lançamentos fora de lugar** (IPVA, licenciamento, boletos de retífica e Simples em "EMPRÉSTIMO") movendo-os para a categoria certa.
4. **Criar "Juros e tarifas bancárias"** (grupo Administrativo, entra no Resultado) para os juros, quando o cliente lançar juros à parte da parcela.
5. **Só então** classificar os grupos (seção 5).

Se não der para organizar tudo antes do deploy, deixe as categorias mistas como `unclassified`: elas continuam no Resultado e o aviso da tela chama o cliente para resolver.

## 7. Validação pós-deploy

- Migrations: a coluna existe, o CHECK está ativo e a função existe com 4 argumentos:
  ```sql
  SELECT column_name FROM information_schema.columns
   WHERE table_name = 'financial_categories' AND column_name = 'expense_group';
  SELECT proname, pg_get_function_identity_arguments(oid) FROM pg_proc WHERE proname = 'report_overview';
  ```
- Categorias padrão classificadas: Aluguel, Salários, Fornecedores, Impostos, Marketing e Outros (despesa) devem estar com grupo diferente de `unclassified`.
- Visão Geral de uma organização conhecida: Receita bruta e Ordens finalizadas iguais ao que o cliente via antes; Custo bruto diferente apenas pelo que foi classificado como fora do Resultado e pelo custo das OS.
- O popover de custo mostra grupos (não categorias) e a seção "Fora do Resultado".
- A tela de categorias mostra o grupo e o aviso de "sem classificação" coerente com o banco.
- Organização nova criada pelo fluxo do Stripe nasce com as padrão classificadas.

## 8. Rollback

Ordem inversa, e **só depois** de voltar o código ao anterior:

1. Voltar o deploy do código (o endpoint antigo não chama a RPC).
2. `supabase/rollbacks/20240101000117_create_report_overview_rpc.down.sql` (remove só a função; nenhum dado é alterado).
3. `supabase/rollbacks/20240101000116_add_expense_group_to_financial_categories.down.sql` (**remove a coluna e perde os grupos já classificados**: guarde um export de `id, expense_group` antes se já houver classificação).

## 9. Riscos e decisões em aberto

- **Peças e materiais: DECIDIDO (2026-11-21), fora do Resultado.** O custo das peças das OS já entra no custo bruto; o grupo `parts_materials` deixou de somar (continua listado como "fora do Resultado", informativo). Efeito no banco local, outubro/2026: o custo bruto das despesas pagas cai de R$ 58.793,02 para R$ 44.130,80 (R$ 14.662,22 em 33 registros saíram). **Clientes que classificaram categorias como Peças e materiais verão custo menor e lucro maior**; incluir na comunicação. A mudança é só do app (`lib/utils/expense-groups.ts`), sem migration. **Continua pendente:** `outsourced_services` (Serviços terceirizados) segue somando; confirmar com o responsável se também é custo já contido nas OS. No banco local, a categoria PEÇAS soma cerca de R$ 143 mil no histórico.
- **Juros** de empréstimo ficam fora do Resultado junto com `debt_financing` (ver seção 6).
- **Fatura de cartão:** não dá para saber, só pelo sistema, se as compras estão lançadas à parte.
- **Categorias padrão não editáveis:** se uma padrão ficar `unclassified` (por exemplo, renomeada fora do app), o cliente não consegue corrigir pela tela; o backfill da 116 casa o nome exato ("Salários" com acento).
- **Seeder de demonstração** (`supabase/seeders/demo`): não foi verificado se cria categorias; se criar, ficam `unclassified`.
- **Testes:** 4 testes de relatório falhavam antes desta feature por esperar o custo sem o custo das OS (`reports-consistency` R10, R33 e R35, e `reports-costs-profit` 3.1). Não foram ajustados e dependem da decisão de manter a regra de Custo bruto.
- **Comunicação ao cliente:** o custo bruto, o lucro e a margem mudam. Avise antes (e explique "fora do Resultado") para evitar a percepção de que o sistema errou.

## 10. Checklist

- [ ] Backup de produção feito.
- [ ] Decisão do responsável pelo produto sobre peças e terceirizados (ou aceite explícito de manter só o aviso).
- [ ] Migration 116 aplicada.
- [ ] Categorias de cada organização listadas (5.1), classificadas (5.3) e, quando possível, organizadas (seção 6).
- [ ] Impacto por organização medido (5.4) e registrado.
- [ ] Migration 117 aplicada **antes** do deploy do código.
- [ ] Deploy do código e redeploy da Edge Function `stripe-webhook`.
- [ ] Validação pós-deploy (seção 7).
- [ ] **Tema B:** migration 114 aplicada antes do código; migrations 118 a 120 aplicadas na ordem.
- [ ] **Tema B:** consultas da seção 11.3 rodadas por organização e diferença por mês registrada.
- [ ] **Tema B:** decisões pendentes da seção 11.5 (Comissões por conclusão, demais relatórios) registradas ou aceitas.
- [ ] **Tema C:** tempo de abertura da Visão Geral medido em uma organização grande (seção 12).
- [ ] **Tema D:** migration 121 aplicada **antes** do código; tempo do relatório de Comissões medido em organização grande (seção 13).
- [ ] **Tema E:** migration 122 aplicada **antes** do código (sem ela o gráfico mensal fica vazio; o resto da Visão Geral segue).
- [ ] **Tema F (migrations 124 a 127 criadas, não aplicadas):** consultas de impacto da seção 15.4 rodadas, backfill validado em banco local e decisões abertas do plano respondidas (`docs/architecture/comissoes-data-vigencia-plano.md`, seção 9).
- [ ] **Tema F (PLANEJADO):** migration 111 (data de pagamento `timestamptz`) aplicada antes do backfill; migrations do tema F na ordem 15.2.
- [ ] **Tema G (NÃO ESQUECER EM PRODUÇÃO):** campo **"Entra no lucro?" por categoria** vai dentro das migrations **116 a 134** (116 cria a coluna; 117, 122, 128, 129, 130, 132 e 134 usam o campo); conferir o backfill da 116 (seção 16.8) e as categorias de cada organização. Migrations **133 e 134** (nessa ordem; a 134 lê a coluna da 133) aplicadas **antes** do deploy do código (sem ela a tela de categorias e o cadastro devolvem erro 500); redeploy da Edge Function `stripe-webhook`; categorias de cada organização classificadas como Fixa/Variável pelo dono (seção 16.4).
- [ ] Clientes avisados da mudança nos números (grupos de despesa e base por data de conclusão).
- [ ] Rollback conhecido e testado em ambiente de teste.

---

# Tema B: Receita por data de conclusão (passo de atenção)

## 11. Receita por data de conclusão: o que mudou e o que checar antes do deploy

**Decisão** (responsável pelo produto, 2026-11-21; já registrada no backlog em 2026-11-16, item 1.3): a Receita bruta da Visão Geral e o período do Relatório de Clientes passam a usar a **data de conclusão** da OS (`service_orders.completion_date`), porque pagamentos, parcelas e comissões nascem na conclusão.

### 11.1 Regra aplicada (nas RPCs 117, 118, 119 e 120, editadas no lugar porque nenhuma foi para produção)

| População | Data usada no período |
|---|---|
| OS finalizadas (`completed`, `invoiced`, `delivered`) | `COALESCE(completion_date, entry_date)`: legado sem data de conclusão cai na entrada |
| OS em andamento (`open`, `in_progress`, `waiting_for_part`): Receita/Custo estimado | `entry_date` (ainda não têm conclusão) |
| Orçamento, canceladas, excluídas | fora, como antes |

Afeta: Receita bruta, custo das peças das OS finalizadas, ticket médio, ordens finalizadas, clientes ativos, gráfico diário, cards de pagamentos das OS (mesma população da receita) e, no Relatório de Clientes, período, "última visita" e "primeira OS". Não mudam: despesas (caixa/vencimento), novos clientes, Lucro, Painel, Itens vendidos, Funcionários, Devedores e Comissões (ver 11.5).

A Visão Geral devolve `breakdown.costs.completedWithoutCompletionDate` (OS finalizadas do período que usaram a entrada) e mostra uma linha no popover da Receita bruta quando for maior que zero.

### 11.2 Como a data de conclusão é gravada (verificado no código)

- Gravada em `server/api/service-orders/index.post.ts` (~L175-187) na **primeira** vez que a OS entra em concluída/faturada/entregue, como dia BRT. Nunca é regravada; o valor enviado pelo cliente é ignorado; não é editável na tela.
- Reabrir a OS **mantém** a data (`CLEAR_COMPLETION_ON_REOPEN = false`). Uma OS reaberta e concluída de novo continua no mês da primeira conclusão. A escolha "manter ou limpar" (backlog 1.3a) não existe.
- OS legadas: `completion_date` pode ser nula. O backfill planejado (backlog 1.3b) **não foi executado**. A nulidade foi lida no código, **não confirmada no banco**.

### 11.3 Consultas de impacto (somente leitura; rodar em produção por organização)

Quantas OS finalizadas não têm data de conclusão (usarão a entrada):

```sql
SELECT organization_id, COUNT(*) AS finalizadas,
       COUNT(*) FILTER (WHERE completion_date IS NULL) AS sem_conclusao
FROM public.service_orders
WHERE deleted_at IS NULL AND status IN ('completed','invoiced','delivered')
GROUP BY organization_id ORDER BY sem_conclusao DESC;
```

Quantas OS vão **trocar de mês** (conclusão em mês diferente da entrada) e quanto vale:

```sql
SELECT organization_id,
       date_trunc('month', entry_date)::date      AS mes_entrada,
       date_trunc('month', completion_date)::date AS mes_conclusao,
       COUNT(*) AS os, SUM(total_amount) AS valor
FROM public.service_orders
WHERE deleted_at IS NULL AND status IN ('completed','invoiced','delivered')
  AND completion_date IS NOT NULL
  AND date_trunc('month', entry_date) <> date_trunc('month', completion_date)
GROUP BY 1,2,3 ORDER BY organization_id, mes_entrada;
```

Comparar um mês fechado nas duas bases (troque organização e período):

```sql
SELECT
  (SELECT COALESCE(SUM(total_amount),0) FROM public.service_orders
    WHERE organization_id='<ORG>' AND deleted_at IS NULL AND status IN ('completed','invoiced','delivered')
      AND entry_date BETWEEN '2026-10-01' AND '2026-10-31') AS por_entrada,
  (SELECT COALESCE(SUM(total_amount),0) FROM public.service_orders
    WHERE organization_id='<ORG>' AND deleted_at IS NULL AND status IN ('completed','invoiced','delivered')
      AND COALESCE(completion_date, entry_date) BETWEEN '2026-10-01' AND '2026-10-31') AS por_conclusao;
```

Registre a diferença por organização para o suporte explicar a mudança.

### 11.4 Deploy e riscos

- **Migration 114** (coluna `completion_date_approx`, aditiva) deve ir **antes** do código. As RPCs não dependem da flag, mas o backfill dependerá.
- As RPCs 117 a 120 foram **editadas no lugar** (sem migration nova) porque nenhuma foi aplicada em produção. **Quem já aplicou essas migrations em um banco local ou de teste precisa reaplicar as quatro funções** (`CREATE OR REPLACE`); senão o banco continua na versão por entrada. Em produção basta a ordem normal.
- **Backfill de `completion_date` não é obrigatório para os números.** O fallback para a entrada reproduz o comportamento anterior nas OS legadas. O backfill só serve para marcar `completion_date_approx` e melhorar a rastreabilidade. **Não executar sem autorização**, por organização, em transação, registrando quais OS foram preenchidas (reversível). Usar o histórico de eventos da OS como fonte de uma data real é uma **hipótese não verificada**.
- **Totais passados mudam** para quem tem OS concluída fora do mês da entrada. Avisar antes e explicar. A Receita bruta deixa de bater com os relatórios que ainda usam entrada (Lucro, Painel, Itens, Funcionários, Devedores, Comissões) até eles migrarem; incluir isso na comunicação.
- **Recuo de status** mantém a data de conclusão: uma OS reaberta continua como receita do mês da primeira conclusão.

### 11.5 Pendências deste tema (decisão do responsável)

1. **Comissões: FEITO (2026-11-21).** O relatório de Comissões ganhou o modo "Conclusão da OS" (`dateField=completion`) como padrão (BL-22). O seletor "Filtrar por" da tela tem só duas opções: **Conclusão da OS** (sem conclusão usa a entrada) e **Referência** (data de referência da comissão, `dateField=generation`). "Entrada" e "Pagamento" saíram da tela (a pedido do responsável), mas a API e a exportação ainda aceitam `entry`, `generation`, `payment` e `completion`. Quem já tinha outro modo salvo no navegador (localStorage) mantém o que escolheu.
2. **Demais relatórios** (Lucro, Painel, Itens vendidos, Funcionários, Devedores, exportações) ainda por entrada. Ordem sugerida: Comissões e Funcionários, depois Lucro, Painel, Itens e Devedores, depois exportações, cada lote com revisão do financial-auditor e do reporting-analyst.
3. **Receita estimada** (OS em andamento) fica por data de entrada, com rótulo. Confirmar com o responsável.
4. **Recuo de status** (backlog 1.3a): manter a data por padrão ou limpar com confirmação.
5. O helper `server/utils/report-revenue-base.ts` (`completion_date ?? entry_date`) existe mas nenhum relatório o usa; a regra foi aplicada direto nas RPCs. Convém unificar.

---

# Tema C: comissões nos custos da Visão Geral

## 12. Comissões na Visão Geral

Sem migration própria (usa a 121 do tema D). Implementado em `server/utils/report-overview-commissions.ts` e `server/api/reports/overview.get.ts`:

- **Custo bruto:** as comissões pagas já entram pelas despesas pagas (por data de pagamento). Não são somadas de novo; o popover mostra uma linha informativa.
- **Custo estimado:** soma as comissões **pendentes** (registros `pending` das OS do período) e as **a lançar** (direito de comissão calculado pelo motor de planos menos o já lançado, pago ou pendente). OS cancelada, orçamento, OS excluída e bônus ficam de fora.
- **Bases de data (decisão de 2026-11-21):** paga por data de pagamento; pendente e a lançar pelo dia de competência da OS (`commissionOrderDay`): conclusão (fallback entrada) nas finalizadas e entrada nas em andamento, a mesma base da Receita bruta.
- **"A lançar" em duas partes, pelo modo de liberação da OS (2026-11-21):**
  - **OS concluídas** (Concluída, Faturada, Entregue): o que ainda não foi lançado, dividido em *liberável agora* e *aguardando recebimento*. A regra espelha o motor (`loadCommissionRecalcState`): no modo **integral**, a razão é 1 quando existe plano de parcelas (linha `installment`) ou o pago cobre a OS, senão 0; no modo **proporcional**, é recebido ÷ total (parcelas pagas), entre 0 e 1. Liberável agora = total × razão − já lançado.
  - **OS em andamento** (Aberta, Em andamento, Aguardando peça): estimativa; só pode ser lançada depois de concluir, então não há parte "liberável".
  - A soma das duas partes é igual ao "a lançar" anterior (o Custo estimado não mudou). O `report_commission_base` agora devolve também o estado de cada OS (`orderStates`: modo, total, recebido, plano), o que exigiu reaplicar a migration 121.
- **Relatório de Comissões alinhado:** usa o mesmo padrão (Conclusão da OS) e a **mesma função** (`computeUnlaunchedCommissions`) para dois cards novos, "A lançar · OS concluídas" e "A lançar · OS em andamento", que ficam **fora** do "Total comissões" (que continua pago + pendente). O card só aparece no período por Conclusão da OS e some quando os filtros o descaracterizam (status sem pendente, tipo sem comissão, filtro de pagamento da OS). O "Pagas" do relatório (por conclusão) **não** é o mesmo número das comissões pagas dos custos da Visão Geral (por data de pagamento): como o filtro por pagamento saiu da tela, essa conciliação só existe pela API (`dateField=payment`) e no teste de conciliação.
- **Diferença conhecida:** o relatório lista pendentes de qualquer OS que tenha o registro, inclusive de OS depois cancelada; a Visão Geral só conta OS em status calculável. Para dados normais não há diferença.
- Teste de conciliação: `tests/fast/reports/commissions-overview-reconciliation.test.ts`.
- Se o cálculo falhar, a Visão Geral continua e o popover mostra "indisponível no momento" (os custos ficam sem comissões, sem erro 500).
- Custo de execução: o cálculo lê as OS, os registros de comissão e as regras de plano da organização a cada abertura da Visão Geral (não é agregado no banco). Medir em organizações grandes antes de liberar.
- Risco aberto: dupla contagem entre comissão e despesa paga (o pagamento de comissão usa a categoria "Salários"), descrita no desenho da fase 7 e não resolvida.

---

# Tema D: relatório de Comissões processado no banco (migration 121)

## 13. RPCs `report_commissions` e `report_commission_base`

Antes, o relatório de Comissões baixava **todos** os registros de comissão, **todas** as OS e **todos** os funcionários da organização e filtrava, somava, ordenava e paginava em JavaScript; a Visão Geral repetia isso para calcular as comissões. A migration 121 move esse trabalho para o banco.

| Função | O que devolve | Quem usa |
|---|---|---|
| `report_commissions(...)` | Lista da página (já ordenada e paginada), resumo (pago, pendente, atrasadas, pendentes sem data, contagens), gráfico por funcionário | `GET /api/reports/commissions` |
| `report_commission_base(org, de, ate, status_os)` | Pago e pendente do período, ids das OS do período e o já lançado por OS e funcionário | Visão Geral (`overview.get.ts`) e card "A lançar" do relatório |

- O **direito de comissão** (motor de planos, regras versionadas) continua em TypeScript: o card "A lançar" busca só as OS do período (por id, em lotes) e calcula em `computeUnlaunchedCommissions`. A regra não foi duplicada em SQL.
- Regras espelhadas: datas por conclusão, entrada, geração ou pagamento (mesma lógica de `commission-date-filter.ts`), status normalizado (pago, cancelado, demais como pendente), totais só de `record_type = 'commission'`, atrasadas = pendentes com mais de 45 dias (dia civil de Brasília), registros e OS excluídos ignorados, funcionário removido como "Unknown".
- Na tela, o "Filtrar por" oferece **Conclusão da OS** (padrão) e **Referência**. O parâmetro `dateField` continua aceito pela API e pela exportação com os quatro valores (padrão: conclusão).
- **Exportação** (`export-commissions.post.ts`) e o **detalhe** (`commissions/[id].get.ts`) ainda processam em JavaScript. Ficam para uma próxima etapa; a exportação é pontual, mas lê tudo.

### 13.1 Deploy e rollback

- Aplicar a **121 antes do deploy do código**: sem ela o relatório de Comissões devolve erro 500 (a Visão Geral continua e mostra as comissões como indisponíveis).
- Rollback manual: `supabase/rollbacks/20240101000121_create_report_commissions_rpcs.down.sql` (remove só as duas funções). **Volte o código antes**, senão o relatório de Comissões falha.

### 13.2 Validação feita (2026-11-21)

- **Banco local (`autopro-dev-db`) atualizado em 2026-11-21:** as funções das migrations 117, 118, 119 e 120 (versões editadas, por conclusão) foram reaplicadas e a 121 foi aplicada e registrada em `public._e2e_migrations`. Como 117 a 120 já constavam como aplicadas, o `pnpm dev:stack:up` não as reaplicaria sozinho. Nos dados de demonstração nenhuma OS tem `completion_date` (as 102 finalizadas de outubro caem no fallback para a entrada), então os totais locais não mudaram.
- Antes de aplicar, o SQL foi executado no mesmo banco **dentro de transação com ROLLBACK**. Sobre 2.307 registros de comissão de uma organização: o total pago bateu com o SQL direto (R$ 204.202,39); o pendente por funcionário bateu (R$ 8.765,42); o pago de outubro/2026 pelo modo pagamento (R$ 15.211,56) bateu com o card da Visão Geral; ordenação por OS em ordem natural, por valor e por funcionário; filtros combinados; id de funcionário inválido não quebra.
- **Não** foi comparada linha a linha a saída do SQL com o JavaScript antigo, nem medido o ganho de tempo. A ordenação por nome usa uma tabela de acentos fixa, não a collation pt-BR do JavaScript: nomes com caracteres raros podem ordenar diferente. Medir o tempo em uma organização grande antes de liberar.
- Os testes automáticos usam uma implementação de referência em memória (`tests/support/report-commissions-reference.ts`, o algoritmo antigo); a equivalência com o SQL real foi conferida pelos números acima.

---

# Tema E: gráfico mensal da Visão Geral (migration 122)

## 14. "Faturamento vs Custo" por mês, últimos 12 meses

Decisão do responsável (2026-11-21): o gráfico deixa de mostrar um ponto por dia do período filtrado e passa a mostrar **uma barra de faturamento e uma de custo por mês, nos últimos 12 meses** (inclui o mês corrente, em Brasília), para dar uma visão melhor da empresa.

- **RPC `report_overview_monthly(org, de, ate, grupos_fora)`** (migration 122, rollback manual em `supabase/rollbacks/`). Devolve `{ 'AAAA-MM-01': { revenue, cost } }` só dos meses com movimento; o endpoint preenche os meses vazios com zero e devolve `overview.monthlyChart` (12 pontos, rótulo `mmm/aa`).
- **Mesma regra da série diária:** faturamento = OS finalizadas no mês da **data de conclusão** (legado sem conclusão usa a entrada); custo = custo de peças dessas OS no mesmo mês + despesas **pagas** no mês do vencimento, exceto grupos fora do Resultado (inclui Peças e materiais). Comissões pagas já são despesas pagas.
- **Independe do período dos filtros.** O restante da Visão Geral continua seguindo o período; só o gráfico é fixo em 12 meses. O campo diário `chartData` continua na resposta da API por compatibilidade (a tela não o usa mais).
- **Falha:** se a consulta falhar, o gráfico fica vazio e o resto da Visão Geral continua.
- **Deploy:** aplicar a 122 antes do código.
- **Validação (banco local, 2026-11-21):** a migration foi aplicada e registrada; o mês de outubro/2026 fechou com a Visão Geral (R$ 144.432,00 de faturamento; R$ 86.594,40 de custo = despesas pagas dentro do Resultado + custo das peças das OS). Não medi o tempo da consulta em organização grande.
- **Limite conhecido:** o custo mensal usa o vencimento da despesa paga, não a data de pagamento; é a mesma base do restante da Visão Geral hoje.

# Tema F: data de vigência das comissões (IMPLEMENTADO NO CÓDIGO; migrations NÃO aplicadas)

## 15. Data de vigência: o que vai mudar e o que checar antes do deploy

> **Atualização (2026-11-21): implementado no código; migrations 124 a 127 criadas e NÃO aplicadas em nenhum banco.** 124 (regra na organização), 125 (`employee_financial_records.due_date date NULL` + índice), 126 (backfill, só DML idempotente) e 127 (`report_commissions` com vigência, mesma assinatura da 123). Rollbacks manuais em `supabase/rollbacks/` (126 com corte por `created_at`: ver cabeçalho). Telas em andamento por outro desenvolvedor.
>
> **Ordem de deploy real: 111 (pré-condição), 123, 124, 125, deploy do código que grava `due_date`, 126 (backfill; reexecutável), 127 (RPC), telas.** A 127 lê `due_date`: sem a 125 o `CREATE` falha; a 126 aborta se 111 ou 125 faltarem. Subir a 127 antes da 126 apenas faz o relatório cair em `reference_date` nas linhas sem vigência.
>
> **Backfill aplicado (decisões D10, D13, D14, D15):** só `record_type='commission'`; com `payment_date` = dia BRT do pagamento (`payment_date` intacta); sem = dia 5 FIXO do mês seguinte à `reference_date`; inclui cancelados e excluídos; bônus fica NULL (relatório usa `COALESCE(due_date, reference_date)`); `updated_at` preservado (trigger desabilitado só dentro da transação; exige SHARE ROW EXCLUSIVE, rodar em janela de baixo uso).
>
> **ATENÇÃO com comissões:** (1) a `reference_date` é a entrada da OS, então pendentes antigos nascem "vencidos" e o card "+45 dias" (`pendingOverdue`, `pendingCompleted.overdue`) passa a medir ATRASO PELA VIGÊNCIA: o número muda; avisar o financeiro. Validação local (dev, em transação com ROLLBACK): no dev local, 298 comissões pendentes ficaram "+45" pela vigência (backfill simulado). (2) Pagamentos gravados à meia-noite UTC viram o dia anterior em BRT (ex.: `2026-03-10 00:00+00` gera vigência 09/03). (3) O filtro `dateField` payment/completion/entry NÃO mudou (D1); `generation` virou alias de `due`. (4) A regeração manual com data (D8) segue gravando `reference_date` = hoje; a vigência não acompanha. (5) Rollback do backfill não distingue linhas: use o corte por data de deploy.
>
> Validação: BEGIN ... ROLLBACK no Postgres local de desenvolvimento (123 a 127 em sequência, 2307 comissões preenchidas, 0 nulas, `updated_at` e `payment_date` intactos, segunda execução = 0 linhas); `tests/db/report-commissions.sql.test.ts` (paridade SQL x referência TS, 8 testes) passou com `OSH_PG_CONTAINER=autopro-dev-db`.

> (Histórico) **Status inicial: somente planejamento.** Nenhuma migration foi criada ou aplicada e não há código. Os números das migrations estão **a definir** (números reais: 124 a 127). Detalhes de desenho, regra de cálculo e perguntas abertas: `docs/architecture/comissoes-data-vigencia-plano.md` (não duplicado aqui).

### 15.1 O que muda (quando for implementado)

| Item | Efeito |
|---|---|
| Configurações da organização | Nova regra de vigência (dia fixo do mês seguinte, padrão dia 5, ou N dias após a conclusão), ao lado de "Liberação de comissão". Vale só para comissões geradas depois |
| `employee_financial_records.due_date` (`date`, nulável) | Vigência gravada como **cópia** na geração da comissão; não muda se a regra da organização mudar |
| **Backfill do histórico (atenção)** | Com `payment_date`: `due_date` = dia do pagamento em `America/Sao_Paulo` (a `payment_date` real não é alterada). Sem `payment_date`: dia 5 do mês seguinte à `reference_date`. Bônus: ver decisões abertas |
| Detalhe da OS | Mostra a vigência de cada comissão |
| Relatório de Comissões | "Referência" vira "Vigência"; "+45 dias" passa a contar pela vigência; filtro de período da visão por pagamento usa a vigência dos pendentes |

**Por que exige atenção:** a `reference_date` da comissão é, na prática, a data de **entrada** da OS (não a de geração nem a de conclusão). O backfill dos pendentes ("mês seguinte à `reference_date`") faz muitos pendentes antigos aparecerem **já vencidos** e alterará o número de "Pendentes há +45 dias". Avisar o financeiro antes.

### 15.2 Ordem de deploy (números reais: 124, 125, 126, 127; ver atualização acima)

1. (Pré-condição) migration 111 aplicada e código da PR-15a em produção; a 123 aplicada e validada (relatório de Comissões).
2. Migration A: colunas da regra em `organizations` (aditiva, sem DML) e migration B: `employee_financial_records.due_date` + índice (aditiva, sem DML).
3. Deploy do código que grava `due_date` (tolera a coluna ausente) e lê `due_date ?? reference_date`.
4. Migration C: **backfill** (idempotente, só linhas com `due_date IS NULL`; reexecutar logo após o deploy cobre comissões geradas na janela).
5. Migration D: recria `report_commissions` (corpo da 123, mesma assinatura) e deploy das telas que ordenam/filtram por `due_date`. **Nunca** subir essas telas antes do backfill.

### 15.3 Volume e bloqueios

`ADD COLUMN` nulável é instantâneo. O backfill é um `UPDATE` que reescreve as linhas de comissão e bônus; não bloqueia leitura nem escrita, mas gera WAL e *bloat*. Medir o volume (15.4, item 2); acima de dezenas de milhares de linhas, rodar em lotes por organização. Se houver trigger de `updated_at`, o campo será alterado em todas as linhas (hipótese a confirmar em banco local). Índice em tabela grande: criar `CONCURRENTLY`, fora de transação.

### 15.4 Consultas de impacto (somente leitura; rodar por organização, em produção só com autorização)

1. Distribuição: `SELECT record_type, status, (payment_date IS NOT NULL) AS tem_pgto, (deleted_at IS NOT NULL) AS excluido, COUNT(*), SUM(amount) FROM public.employee_financial_records GROUP BY 1,2,3,4;`
2. Volume do backfill: linhas com `record_type IN ('commission','bonus')` e `due_date IS NULL`, e `pg_total_relation_size('public.employee_financial_records')` (rodar só depois da coluna existir; antes, contar `record_type IN ('commission','bonus')`).
3. Anomalias: `paid` sem `payment_date` e `pending` com `payment_date`.
4. Divergência de data-base: pendentes cuja `reference_date` e `COALESCE(o.completion_date, o.entry_date)` da OS caem em meses diferentes, com soma de valor.
5. Antes e depois no relatório: total do card "Pendentes" e "Pendentes há +45 dias" para um período fechado.
6. Pós-backfill (deve dar 0): sem `due_date`; pagos com `due_date` diferente do dia BRT do pagamento; pendentes com `due_date` diferente do dia 5 do mês seguinte.

### 15.5 Riscos e decisões em aberto

- Data-base do backfill (entrada x conclusão) e se o backfill é fixo no dia 5: ver perguntas D13 e D15 do plano.
- Bônus e registros excluídos no backfill: perguntas D10 e D14.
- Mudança visível de "+45 dias" e da coluna "Referência"; comunicar.
- Gera dependência com o plano das duas visões (`docs/architecture/comissoes-duas-visoes-plano.md`): reabre D1 e D5 e antecipa a vigência para antes da visão por pagamento.

### 15.6 Rollback (planejado)

Rollbacks manuais em `supabase/rollbacks/` (um por migration), **voltando o código antes**: D (recria a função com o corpo da 123), C (zera `due_date`), B (remove coluna e índice) e A (remove as colunas da organização). A `due_date` gravada pelo código novo se perde ao remover a coluna (é derivável); a `payment_date` nunca é tocada.

# Tema G: comportamento da categoria de despesa, Fixa ou Variável (migration 133)

## 16. Comportamento (BL-58, parte "Comportamento")

> **ATENÇÃO, LEMBRETE PARA PRODUÇÃO:** implementado e testado só no código e nos testes automáticos. **A migration 133 NÃO foi aplicada em produção** (no banco de dev desta máquina ela já foi aplicada). Quando o pacote de relatórios for para produção, a 133 vai junto. Esquecer de aplicá-la **quebra** a lista e o cadastro de categorias (o código seleciona e grava a coluna nova).

**Objetivo:** o dono marca cada categoria de despesa como **Fixa** (valor parecido todo mês, como aluguel), **Variável** (muda com o movimento) ou **Sem classificação** (padrão). É a base para, numa próxima etapa, agrupar as despesas fixas e calcular o mínimo que a oficina precisa faturar (`docs/product/despesas-fixas-minimo-necessario.md`). **Esta entrega só cria o campo**: nenhum relatório, número de lucro ou ponto de equilíbrio muda.

### 16.1 O que vai para produção

| Item | Arquivo | Efeito |
|---|---|---|
| Migration 133 | `supabase/migrations/20240101000133_add_expense_behavior_to_financial_categories.sql` | Coluna `financial_categories.expense_behavior` (`varchar(20)`, `NOT NULL`, padrão `unclassified`) com CHECK (`fixed`, `variable`, `unclassified`). Aditiva, sem backfill, idempotente. |
| Rollback (manual) | `supabase/rollbacks/20240101000133_add_expense_behavior_to_financial_categories.down.sql` | Remove a coluna e o CHECK (perde a classificação). Volte o código antes. |
| Lista compartilhada | `lib/utils/expense-behavior.ts` | Chaves, rótulos e descrições. |
| API de categorias | `server/api/financial/categories/index.get.ts`, `index.post.ts`, `[id].put.ts` | Lê, grava e valida `expense_behavior` (400 com valor inválido; em categoria de entrada é ignorado e fica `unclassified`). |
| Telas | `app/components/financial/categories/FormModal.vue`, `app/pages/app/financial/categories.vue` | Campo "Comportamento" no cadastro e coluna "Comportamento" na lista. |
| Padrões das organizações novas | `server/utils/financial-category-defaults.ts` e `supabase/functions/stripe-webhook/index.ts` | Todas as categorias padrão nascem `unclassified`. **A função precisa de redeploy** (duas cópias mantidas à mão, como no tema A). |

### 16.2 Regras implementadas

- Só vale para despesa. Entrada fica sempre `unclassified` (a API força).
- **Categoria padrão:** continua bloqueada para edição (409), **exceto o comportamento**, que o dono pode definir (senão ele nunca conseguiria classificar Aluguel ou Salários). A requisição só pode conter `expense_behavior`; qualquer outro campo junto devolve 409 e nada muda.
- **Nenhuma classificação automática.** Nem as categorias padrão vêm classificadas: a sugestão de quais são fixas (Aluguel, Salários, Impostos) é proposta de produto e **não foi aprovada pelo dono**. Se o dono aprovar, vira um backfill nas padrão (nova migration ou script, por organização).
- Fixa/variável é uma decisão **por categoria**, não por lançamento e não deduzida de recorrência (na análise, a recorrência não é confiável: ver o doc de análise).

### 16.3 Ordem de deploy

1. Backup (ou ponto de restauração).
2. **Aplicar a migration 133** (aditiva; o código antigo ignora a coluna, então não há efeito visível).
3. Deploy do código.
4. Redeploy da Edge Function `stripe-webhook`.
5. Validar (16.5).

Se o código subir antes da 133, `GET /api/financial/categories` devolve erro 500. A ordem segura é **133 primeiro, código depois**.

### 16.4 Depois do deploy: classificar (por organização)

Quem classifica é o dono, pela tela de categorias (ícone de lápis, inclusive nas padrão de despesa). Para clientes que não vão fazer sozinhos, um responsável interno pode classificar por script **com autorização, uma organização por vez, em transação e conferindo antes e depois** (mesmo método da seção 5.3). Listagem de apoio (somente leitura):

```sql
SELECT fc.organization_id, fc.name, fc.is_default, fc.expense_group, fc.expense_behavior,
       COUNT(t.id) AS lancamentos, COALESCE(SUM(t.amount), 0) AS total
FROM public.financial_categories fc
LEFT JOIN public.financial_transactions t ON t.category_id = fc.id AND t.deleted_at IS NULL
WHERE fc.type = 'expense' AND fc.deleted_at IS NULL
GROUP BY fc.organization_id, fc.name, fc.is_default, fc.expense_group, fc.expense_behavior
ORDER BY fc.organization_id, total DESC;
```

Categorias que misturam as duas naturezas (ex.: "CUSTO FIXO" com contabilidade, energia e seguros; "CUSTO VARIÁVEL" com jurídico e frete) devem ser organizadas antes (seção 6); do contrário a classificação fica imprecisa.

### 16.5 Validação pós-deploy

```sql
SELECT column_name, column_default FROM information_schema.columns
 WHERE table_name = 'financial_categories' AND column_name = 'expense_behavior';
SELECT expense_behavior, COUNT(*) FROM public.financial_categories GROUP BY 1;  -- logo após a 133: tudo 'unclassified'
```

- A tela de categorias mostra a coluna "Comportamento" (despesa) e "—" para entrada.
- Editar uma categoria padrão de despesa abre o modal só com o campo Comportamento habilitado.
- Organização nova (fluxo do Stripe) nasce com as padrão `unclassified`.

### 16.6 Rollback

1. Voltar o deploy do código (a API antiga não referencia a coluna).
2. Rodar `supabase/rollbacks/20240101000133_add_expense_behavior_to_financial_categories.down.sql` (**perde a classificação**: guarde um export de `id, expense_behavior` antes, se já houver).

### 16.6a Fixas x variáveis nos relatórios de Custos e de Lucro (migration 134)

- **Relatório de Custos** (sem migration nova): a seção "Despesas pagas: fixas x variáveis" (cards Despesas fixas pagas e Despesas variáveis pagas) vem de `server/api/reports/costs-profit.get.ts`, que passou a ler `financial_categories.expense_behavior` (**depende da 133**). Fixas + Variáveis + Sem classificação = "Despesas pagas" do relatório (dentro do resultado, sem comissões).
- **Migration 134** (`supabase/migrations/20240101000134_report_profit_extras_expenses_by_behavior.sql`): recria `report_profit_monthly_extras` (corpo da 132) com a chave `expensesByBehaviorGroup` (lista de `{status, behavior, group, count, amount}`). Só `CREATE OR REPLACE`, sem dados. **Depende da 133**: aplicar depois dela. Rollback: reaplicar a 132 (`supabase/rollbacks/20240101000134_*.down.sql` explica).
- **Relatório de Lucro (Mensal e Anual):** o popover do card Custos mostra Peças, Comissões, Despesas fixas pagas e Despesas variáveis pagas, e a tabela "Despesas por grupo" é dividida em Despesas fixas e Despesas variáveis (a seção "Sem classificação" só aparece se houver valor). Sem a 134 a tela volta ao desenho anterior (popover com "Despesas pagas" e tabela sem divisão), sem erro; sem a 133 a RPC falha e o Lucro devolve 500, então **133 e 134 vão juntas**.
- **Regra dos números:** paga = pagamento no período (legado: vencimento) e sem despesa de comissão; a pagar = vencimento no período; só grupos que contam no resultado. Os totais fecham com os grupos já exibidos (testado).
- **Anual:** a tabela dos 12 meses troca a coluna "Despesas pagas" por "Despesas fixas" e "Despesas variáveis" (chave `monthlyPaidByBehavior` da mesma RPC). Sem a 134 as duas colunas mostram "—" (o Líquido não muda). O total do ano segue a mesma regra.

### 16.8 "Entra no lucro?" por categoria (substitui a lista fixa de grupos fora do lucro)

> **Decisão do dono (2026-11-26):** a categoria de despesa passa a ter a informação de entrar ou não no lucro. Os relatórios (Visão Geral, Custos, Lucro e Anual) usam esse campo para saber o que é custo. Como nada disso foi para produção, as migrations 116, 117, 122, 128, 129, 130, 132 e 134 foram **editadas no lugar** (sem migration nova). **Banco local ainda NÃO migrado** (ver 16.8.3).

**16.8.1 O que mudou**

| Item | Efeito |
|---|---|
| Migration 116 | Cria `financial_categories.counts_in_result boolean NOT NULL DEFAULT true`. **Backfill único, só quando a coluna é criada:** categorias de despesa cujo grupo é investimento, retirada do sócio, dívidas ou peças e materiais ficam `false`; as demais `true`. Reexecutar a migration **não** sobrescreve escolhas do dono. |
| Migrations 117, 122, 128, 129, 130, 132, 134 | O filtro "fora do Resultado" deixou de usar `p_excluded_groups` e passou a usar `COALESCE(fc.counts_in_result, true)`. O parâmetro `p_excluded_groups` continua na assinatura **só por compatibilidade e é ignorado** (o app não o envia mais). |
| Código | `lib/utils/expense-groups.ts` (`defaultCountsInResult`, `categoryCountsInResult`: o campo da categoria vale; sem ele, o padrão do grupo), `overview.get.ts`, `costs-profit.get.ts`, `annual.get.ts`, `report-profit-monthly.ts`, `report-commission-competence.ts`. |
| API de categorias | POST/PUT aceitam `counts_in_result` (booleano; outro tipo = 400). Sem o campo, o padrão vem do grupo; trocar o grupo sem enviar o campo recalcula pelo novo grupo. **Categoria padrão:** só aceita `counts_in_result` e `expense_behavior`. |
| Tela de categorias | Interruptor "Entra no lucro?" no modal (muda sozinho ao trocar o grupo, o dono pode sobrescrever) e coluna "No lucro" na lista. |
| Categorias padrão de organização nova | `financial-category-defaults.ts` e `supabase/functions/stripe-webhook/index.ts` (**redeploy da função**): só Fornecedores nasce fora do lucro. |

**16.8.2 Regras e cuidados**

- Fora do lucro **não** significa fora do caixa: a despesa continua aparecendo em "Outras saídas pagas" (Custos) e em "Fora do lucro" (Lucro).
- Marcar **peças e materiais** como "entra" soma a compra de peças em cima do custo das OS (que já conta as peças): dupla contagem. A decisão é do dono; a ajuda da tela explica.
- Mudar o campo muda o lucro de meses passados em todos os relatórios (mesma regra para todos, testada).
- Despesas sem categoria entram no lucro (grupo "sem classificação").

**16.8.3 Banco local (dev): migrado em 2026-11-26.** Reaplicadas as migrations 116, 117, 122, 128, 129, 130, 132 e 134 (nessa ordem, cada uma numa transação). A 116 criou a coluna e fez o backfill pelo grupo (false: investimento, retirada do sócio, dívidas e peças; true: o resto). Conferência de outubro/2026 antes x depois: Visão Geral, Anual, gráfico mensal e extras idênticos. Backup das categorias em `.claude/backups/categorias-antes-counts-in-result-*.sql` (ignorado pelo git). Passos executados (para repetir em outro banco de dev):

O dev já tem as migrations 116 a 134 aplicadas na versão antiga. Para ficar na versão nova:

1. Adicionar a coluna e fazer o backfill pelo grupo atual das categorias (o dev já está classificado):
   ```sql
   ALTER TABLE public.financial_categories ADD COLUMN IF NOT EXISTS counts_in_result boolean NOT NULL DEFAULT true;
   UPDATE public.financial_categories SET counts_in_result = false
   WHERE type = 'expense' AND expense_group IN ('investment','owner_withdrawal','debt_financing','parts_materials');
   ```
2. Reaplicar as funções (CREATE OR REPLACE) **na ordem**: 117, 122, 128 e 134 (a 134 contém a versão final de `report_profit_monthly_extras`; 129, 130 e 132 só precisam rodar se quiser o histórico completo). Exemplo: `docker exec -i autopro-dev-db psql -U postgres -d postgres -v ON_ERROR_STOP=1 -1 < supabase/migrations/<arquivo>.sql` (os `CREATE FUNCTION` são idempotentes; os `ALTER`/`UPDATE` da 116 também, pelo desenho acima).
3. Conferir: Lucro, Visão Geral e Custos de outubro/2026 devem manter os mesmos números de antes (o backfill reproduz a regra por grupo).

### 16.7 Pendências

- **Banco de dev local:** a 133 e a 134 foram aplicadas em 2026-11-26 no `autopro-dev-db` (psql direto, em transação) e registradas em `public._e2e_migrations`; as 25 categorias existentes ficaram `unclassified`. **Produção: pendente.**
- **Dev reclassificado em 2026-11-26** com `docs/engineering/queries/dev-reclassificar-categorias-despesa.sql` (16 categorias novas, 494 lançamentos movidos por descrição, grupo e comportamento de todas as categorias de despesa; total e quantidade de despesas inalterados). Backup antes em `.claude/backups/` (ignorado pelo git). Uma 2ª passada seguiu a planilha do dono (`docs/engineering/queries/dev-reclassificar-categorias-despesa-2-planilha.sql`): fixas = contabilidade, programa, internet/telefone, água/luz, aluguel, motorista e salários; oscilantes = gasolina, banho e despesas do carro (locação e IPVA passaram a variáveis). As regras são da base de DEV; **não rodar em produção sem revisar com o dono**.
- Classificação das categorias em produção: decisão do dono (16.2 e 16.4).
- Próxima etapa (não feita): agrupar despesas fixas nos relatórios e o cálculo do mínimo (faturamento mínimo), conforme o doc de análise.
- Testes: `tests/fast/financial/bl58-expense-behavior.test.ts`.

## Referências

- Backlog e decisões: `docs/product/reports-audit-backlog-2026-11-16.md` (item 1.6a, BL-58) e `docs/engineering/reports-audit-backlog-implementation-plan.md`.
- Campo e API de categorias: `docs/finance/financial-categories-crud.md` (seção 9).
- Pendências gerais: `docs/engineering/pending.md`.
- Análise de despesas fixas e mínimo necessário: `docs/product/despesas-fixas-minimo-necessario.md`.
- Base de receita (competência): `docs/architecture/reports-phase7-revenue-base-design.md`; decisões 1.3 a 1.6 e BL-22 em `docs/product/reports-audit-backlog-2026-11-16.md`.
