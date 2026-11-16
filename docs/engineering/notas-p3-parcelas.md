# Notas P3 — endpoints de parcela da OS (leitura, sem alteração de código)

Fonte: leitura direta dos arquivos em 2026-11-16.

| Endpoint | Arquivo | Permissão exigida | `releaseServiceOrderCommissions` |
|---|---|---|---|
| `POST /api/service-orders/:id/installments/:installmentId/pay` | `server/api/service-orders/[id]/installments/[installmentId]/pay.post.ts` | `orders.pay` (L37) | Sim (L285), com `triggeringInstallmentId: installmentId`, após `recalculateServiceOrderPaymentStatus`. |
| `DELETE /api/service-orders/:id/installments/:installmentId` | `server/api/service-orders/[id]/installments/[installmentId].delete.ts` | `financial.delete` (L35; comentário V7: paridade com o botão do front). Não exige `orders.cancel` nem `orders.update`. | Sim (L206), **sem** `triggeringInstallmentId`, após soft-delete das transações vinculadas, atualização de `installment_count`/`is_installment` e `recalculateServiceOrderPaymentStatus`. |

Observações:
- Ambos usam `requireAuthUser` + `requireOrgPermission` antes de `resolveOrganizationId`; ambos filtram por `organization_id`.
- Em ambos, o resultado (`warnings`, `commissionChanges`) vai para a resposta e para `recordAudit`/`recordCommissionRecordChanges`.
- O DELETE bloqueia (409) se houver transação `paid` vinculada e comissão já `paid` na OS; só então reverte extrato/saldo.
- O DELETE exige `reason` (400 se vazio).

## D4 — efeito sobre os endpoints de parcela (2026-11-16)

- `installments/:id/pay` e `DELETE installments/:id` chamam `releaseServiceOrderCommissions` em modo automático. O guard de D4 só impede **nova** liberação (delta > 0) quando a OS não está `completed`; estorno de pendentes (delta < 0) continua permitido. Em OS `completed` nada muda.
- `generate-commissions` e `generate-commissions/preview` (recálculo manual) agora respondem 409 com motivo quando a OS não está `completed`.
- Comissões já liberadas não são alteradas. Contagem para comunicação: `docs/engineering/queries/d4-comissoes-liberadas-os-nao-concluidas.sql` (read-only, não executada).
