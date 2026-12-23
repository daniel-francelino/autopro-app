# Plano: conta de demonstração em produção

Data: 2026-12-23
Status: **script escrito e ensaiado no banco local (2026-12-23)**. Nada foi executado em produção.

## Objetivo

Ter em produção um login de demonstração, com todas as permissões, para novos clientes testarem o AutoPRO com poucos dados fictícios, **sem alterar nem apagar registros existentes**.

## Por que não usar o seed atual

`supabase/seeders/demo/` (`npm run seed:demo`) não serve para produção:

- apaga a oficina demo e a recria, além de desligar gatilhos durante a carga;
- o carregador (`scripts/seed/load-demo.mjs`) só fala com a stack local;
- os valores (salários, comissões, saldos, faturamento) vêm de uma oficina real; só as identidades foram anonimizadas;
- a senha padrão está no repositório.

Ele continua válido para desenvolvimento e testes locais.

## Solução

Um script novo (sugestão: `scripts/seed/create-demo-account.mjs`) que cria uma oficina separada, apenas com inserções.

### Registros criados

| Item | Conteúdo |
|---|---|
| Oficina | "Oficina Demo AutoPRO", `is_internal = true`, `onboarding_completed = true` |
| Usuário | `demo@autopro.test`, papel `admin` de sistema, `is_owner = false` |
| Perfil e preferências | `user_profiles`, `user_preferences`, `notification_preferences` |
| Assinatura | `status = active`, `plan_key = fiscal`, `monthly_amount = 0`, sem identificadores do Stripe |
| Categorias financeiras | as categorias padrão do sistema |
| Dados fictícios | ~10 clientes, ~12 veículos, 3 funcionários, ~20 produtos, ~20 OS com lançamentos, uma conta bancária; datas dos últimos 60 dias |

`is_owner` nunca deve ser usado: essa flag é a do dono da plataforma e abre o painel `/admin`, com as oficinas de todos os clientes.

O papel admin de sistema já libera todas as ações (`server/utils/require-org-permission.ts`) e os menus (`app/composables/useWorkshopPermissions.ts`). O plano `fiscal` é necessário porque a restrição por plano vale também para o admin.

### Regras de segurança

1. **Só inserção.** A criação não faz `update` nem `delete` em registros que já existiam antes da execução.
2. **Não duplica.** Se a conta demo já estiver completa, o script para sem gravar; se o e-mail pertencer a outro usuário, também. Uma execução interrompida é completada ao rodar de novo, sem duplicar (ids fixos).
3. **Simulação por padrão.** Sem `--apply`, apenas mostra o que seria criado.
4. **Ambiente explícito.** O script informa o endereço do banco antes de gravar e usa o banco local se produção não for pedida.
5. **Senha fora do repositório.** Informada na execução.
6. **Falha no meio.** Informa a oficina afetada. Não há limpeza automática.

A única atualização feita durante a criação é o vínculo entre parcela e lançamento da própria demo, porque as duas tabelas apontam uma para a outra.

### Redefinição de senha

Comando `--reset-password`: altera somente a senha do usuário demo, localizado por e-mail e oficina demo. É a única operação que modifica um registro, e só o da própria demo.

Com um e-mail fictício, "Esqueci minha senha" não funciona. Com um e-mail real controlado pela empresa, passa a funcionar.

## Cuidados na implementação

- **Papel admin:** o cadastro real (`supabase/functions/stripe-webhook/index.ts`, `ensureOrganization`) reaproveita um papel `admin` global (`organization_id` nulo) quando existe e só cria um papel próprio caso contrário. Confirmar o que há em produção; se o script criar um papel, deve ser exclusivo da oficina demo.
- **Dados consistentes:** inserir direto no banco não executa a lógica da API (comissões, lançamentos de pagamento, extrato, saldo). O script precisa gravar esses registros de forma coerente entre si, ou os relatórios da demo mostrarão valores que não fecham.
- **Fiscal:** não configurar empresa fiscal para a demo, para que nenhuma nota real seja emitida. Confirmar no ensaio que as telas fiscais não emitem sem essa configuração.
- **Contatos:** usar e-mails e telefones claramente fictícios nos clientes e funcionários.

## Efeitos conhecidos

- A oficina aparece no painel `/admin` e soma 1 nas assinaturas ativas, porque as métricas de cobrança não filtram `is_internal`. O MRR não muda (valor zero). Filtrar isso é um ajuste de código opcional.
- A conta é compartilhada: um cliente pode alterar ou apagar dados da demo, ou trocar a senha. A senha se recupera com `--reset-password`; restaurar os dados fica fora desta versão, porque exigiria apagar registros.
- As datas envelhecem. Depois de alguns meses, os painéis do mês atual ficam vazios.

## Como rodar

Arquivos: `scripts/seed/create-demo-account.mjs`, `scripts/seed/demo-account-data.mjs` e o teste `tests/fast/seed/demo-account-data.test.ts`.

```bash
node scripts/seed/create-demo-account.mjs --prod                                    # simulação
node scripts/seed/create-demo-account.mjs --prod --apply --confirm=<ref do projeto> # grava
node scripts/seed/create-demo-account.mjs --prod --apply --confirm=<ref do projeto> --reset-password
```

Sem `--prod`, o destino é a stack local. A senha é pedida no terminal (ou lida de `DEMO_PASSWORD`).

A simulação não confere se o esquema de produção tem as mesmas colunas do local: confirmar antes que as migrations estão aplicadas.

Comissões não são criadas: não há plano de comissão na demo.

## Etapas

1. Escrever o script.
2. Ensaiar no banco local (Docker Desktop aberto, `npm run dev:stack:up`).
3. Validar no app local:
   - [ ] login entra direto em `/app`, sem onboarding nem tela de assinatura;
   - [ ] todos os menus aparecem, inclusive os fiscais, e `/admin` é bloqueado;
   - [ ] a demo não enxerga dados de outra oficina;
   - [ ] painel e relatórios mostram dados coerentes;
   - [ ] rodar o script de novo não grava nada;
   - [ ] `--reset-password` funciona.
4. Conferir no painel do Supabase se há backup recente.
5. Rodar a simulação em produção e revisar a saída.
6. Rodar com `--apply`, **somente com autorização explícita**, e repetir as validações do passo 3.

## Decisões

| Decisão | Situação |
|---|---|
| E-mail do login | **decidido (2026-12-23):** `demo@autopro.test`; a senha se redefine com `--reset-password` |
| Filtrar oficinas internas nas métricas de cobrança | deixar para depois |
| Restaurar os dados da demo | fora da primeira versão |
