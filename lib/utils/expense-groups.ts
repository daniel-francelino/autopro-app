// Grupos de despesa (BL-58). Lista única compartilhada entre servidor e app.
// `inResult`: false = o grupo não é custo/despesa do resultado: investimento, dívidas e financiamentos, retirada do sócio
// e peças e materiais (o custo das peças já entra pelo custo das OS finalizadas; contar a compra de novo duplicaria). Usado no relatório Visão Geral (fora do Resultado, só informativo).
export const EXPENSE_GROUPS = [
  { key: 'parts_materials', label: 'Peças e materiais', description: 'Peças, insumos e mercadorias para revenda (o custo já entra pelas OS)', inResult: false },
  { key: 'outsourced_services', label: 'Serviços terceirizados', description: 'Mão de obra de terceiros, retífica, funilaria', inResult: true },
  { key: 'personnel', label: 'Pessoal', description: 'Salários, comissões, encargos e benefícios', inResult: true },
  { key: 'facilities_utilities', label: 'Instalações e utilidades', description: 'Aluguel, água, luz, internet, condomínio', inResult: true },
  { key: 'administrative', label: 'Administrativo e serviços', description: 'Contador, sistemas, material de escritório', inResult: true },
  { key: 'operational', label: 'Operacional', description: 'Combustível, manutenção, ferramentas, limpeza', inResult: true },
  { key: 'taxes_fees', label: 'Impostos e taxas', description: 'Impostos, tarifas bancárias, taxas de cartão', inResult: true },
  { key: 'marketing', label: 'Marketing', description: 'Anúncios, brindes, divulgação', inResult: true },
  { key: 'debt_financing', label: 'Dívidas e financiamentos', description: 'Parcelas de empréstimos e financiamentos, juros', inResult: false },
  { key: 'investment', label: 'Investimento', description: 'Compra de equipamentos e melhorias (não é custo do mês)', inResult: false },
  { key: 'owner_withdrawal', label: 'Retirada do sócio', description: 'Pró-labore e retiradas pessoais (não é custo)', inResult: false },
  { key: 'other', label: 'Outros', description: 'Despesas que não se encaixam nos demais grupos', inResult: true },
  { key: 'unclassified', label: 'Sem classificação', description: 'Ainda não classificada', inResult: true }
] as const

/** Padrão sugerido para "entra no lucro?" de uma categoria nova, a partir do grupo. O valor que vale é o da categoria (counts_in_result). */
export function defaultCountsInResult(group: string | null | undefined): boolean {
  return EXPENSE_GROUPS.find(g => g.key === group)?.inResult !== false
}

/** A despesa desta categoria entra no lucro? Usa o campo da categoria; sem ele (dados antigos/testes), o padrão do grupo. */
export function categoryCountsInResult(cat: { counts_in_result?: boolean | null, expense_group?: string | null } | null | undefined): boolean {
  if (typeof cat?.counts_in_result === 'boolean') return cat.counts_in_result
  return defaultCountsInResult(cat?.expense_group ?? 'unclassified')
}

export type ExpenseGroupKey = typeof EXPENSE_GROUPS[number]['key']

export const DEFAULT_EXPENSE_GROUP: ExpenseGroupKey = 'unclassified'

export function isExpenseGroupKey(value: unknown): value is ExpenseGroupKey {
  return typeof value === 'string' && EXPENSE_GROUPS.some(group => group.key === value)
}

export function expenseGroupLabel(key: string | null | undefined): string {
  return EXPENSE_GROUPS.find(group => group.key === key)?.label ?? 'Sem classificação'
}
