// Comportamento da categoria de despesa (BL-58, parte "Comportamento"): fixa (valor parecido todo mês, ex.: aluguel)
// ou variável (muda com o movimento). Decisão do dono por categoria; o sistema não deduz. Padrão: sem classificação.
// Lista espelhada no CHECK da migration 133 e em supabase/functions/stripe-webhook/index.ts (categorias padrão).
export const EXPENSE_BEHAVIORS = [
  { key: 'fixed', label: 'Fixa', description: 'Valor parecido todo mês, mesmo sem movimento (aluguel, salários, contador)' },
  { key: 'variable', label: 'Variável', description: 'Muda com o movimento da oficina (frete, taxa de cartão, terceirizados)' },
  { key: 'unclassified', label: 'Sem classificação', description: 'Ainda não definida' }
] as const

export type ExpenseBehaviorKey = typeof EXPENSE_BEHAVIORS[number]['key']

export const DEFAULT_EXPENSE_BEHAVIOR: ExpenseBehaviorKey = 'unclassified'

export function isExpenseBehaviorKey(value: unknown): value is ExpenseBehaviorKey {
  return typeof value === 'string' && EXPENSE_BEHAVIORS.some(item => item.key === value)
}

export function expenseBehaviorLabel(key: string | null | undefined): string {
  return EXPENSE_BEHAVIORS.find(item => item.key === key)?.label ?? 'Sem classificação'
}
