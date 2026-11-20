import { PAGE_HELP, type HelpContent } from '~/constants/page-help'

/**
 * Estado da ajuda contextual. O conteúdo é escolhido pela rota atual (ver PAGE_HELP).
 * `content` é null nas páginas sem ajuda; nesse caso o botão não aparece.
 */
export function usePageHelp() {
  const route = useRoute()
  const isOpen = useState('page-help-open', () => false)

  const content = computed<HelpContent | null>(() => {
    const path = route.path.length > 1 ? route.path.replace(/\/+$/, '') : route.path
    return PAGE_HELP[path] ?? null
  })

  function open() {
    if (content.value) isOpen.value = true
  }

  function close() {
    isOpen.value = false
  }

  return { isOpen, content, open, close }
}
