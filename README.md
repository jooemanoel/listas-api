# listas-api

API em Express para o app **Listas** ([listas-web](https://github.com/jooemanoel/listas-web)). Faz a ponte entre o
front-end e o Firestore: o navegador nunca fala com o banco diretamente.

## O que mudou em relação ao listas-estatico (Angular)

| Problema no app antigo | Como está agora |
|---|---|
| O front-end lia e gravava no Firestore com o SDK web: qualquer pessoa com a `apiKey` (pública no JS) acessava todas as coleções | O front-end só conversa com a API. A API usa o **firebase-admin** com conta de serviço, e as regras do Firestore podem bloquear o navegador |
| O login baixava **todos os usuários com as senhas** para o navegador e comparava lá | O login acontece no servidor; a senha nunca sai dele |
| Senhas em texto puro no banco | **bcrypt** (custo 11) |
| O `localStorage` guardava o usuário inteiro (com a senha); bastava editar o JSON para "virar" outra pessoa | O aparelho guarda só um **JWT** assinado (HS256, validade configurável). O id do usuário sai do token, nunca de um parâmetro do cliente |
| "Usuário não encontrado" × "Senha incorreta" revelava quem tinha conta | Mensagem única e tempo de resposta igual nos dois casos |
| Sem limite de tentativas | 20 tentativas de login/cadastro a cada 15 min por IP |
| Itens identificados pelo nome (dois iguais se confundiam) e regravação da lista inteira a cada clique | Cada item tem `id`; alterações em transação (dois aparelhos não sobrescrevem um ao outro) |

## Login (conta única)

Desde 2026-11-29 o login é feito pela [contas-api](https://github.com/jooemanoel/contas-api), a mesma
conta do Questões e do Fatura. Esta API não guarda senhas nem emite tokens: só confere, com a
**chave pública** da contas-api (`CONTAS_CHAVE_PUBLICA`), se o token é ES256, foi emitido por
`contas-api` e vale para o app `listas` (`aud`). O id do usuário (`sub`) é o mesmo nome
normalizado de antes, então os dados continuam onde estavam.

- Quem já tinha conta aqui entra na contas-api com a senha de sempre: no primeiro login ela copia
  a conta antiga.
- Os tokens HS256 emitidos por esta API antes da mudança (emissor `listas-api`, 30 dias, sem
  renovação) valem até vencer, **no máximo até 2026-12-29**. Depois disso, apague o `JWT_SECRET`
  e o trecho de transição em `src/autenticacao.js`.
- `POST /auth/login` e `POST /auth/cadastro` respondem `410` pedindo para atualizar o app.
- A renovação do token (perto de vencer) é feita pelos apps na contas-api, em `POST /auth/renovar`.

Para rodar tudo local sem credenciais: `cd ../contas-api && npm run dev:memoria` (porta 3001) mostra
a chave pública; rode esta API com ela em `CONTAS_CHAVE_PUBLICA` e `npm run dev:memoria`.

## Comandos

```bash
npm install
npm run dev:memoria   # sem credenciais: dados em memória (bom para testar o front-end)
npm run dev           # com o Firestore (precisa do .env)
npm test              # testes de ponta a ponta (usam o repositório em memória)
npm run regras        # publica o firestore.rules no Firebase
```

## Rotas

Todas recebem e devolvem JSON. Erros vêm como `{ "erro": "mensagem" }`.

| Método | Caminho | Corpo | Resposta |
|---|---|---|---|
| POST | `/auth/cadastro`, `/auth/login` | — | `410`: o login é pela contas-api |
| GET | `/auth/eu` | — | `{ usuario }` |
| GET | `/listas` | — | `[lista]` (ordem alfabética) |
| POST | `/listas` | `{ nome }` | `201 lista` |
| GET | `/listas/:id` | — | `lista` |
| DELETE | `/listas/:id` | — | `204` |
| POST | `/listas/:id/itens` | `{ nome }` | `lista` |
| PATCH | `/listas/:id/itens/:itemId` | `{ marcado }` | `lista` |
| DELETE | `/listas/:id/itens/:itemId` | — | `lista` |
| POST | `/listas/sincronizar` | `{ operacoes }` | `{ listas, excluidas, conflitos, ignoradas }` |

As rotas de `/listas` e `/auth/eu` exigem `Authorization: Bearer <token>`.
Formato da lista: `{ id, nome, formato, itens: [{ id, nome, marcado }], criadoEm, atualizadoEm }`.

`formato` é `"itens"` (padrão; listas antigas sem o campo também) ou `"lembretes"`, escolhido em `POST /listas` (`{ nome, formato }`):

| | `itens` | `lembretes` |
|---|---|---|
| Nome do item | uma linha, espaços juntados, maiúsculas, até 100 caracteres | texto como foi colado: várias linhas, maiúsculas/minúsculas e emojis; só padroniza quebras de linha, tira espaços no fim das linhas e junta linhas em branco repetidas; até 3000 caracteres |
| Itens por lista | 500 | 100 (o documento fica bem abaixo de 1 MB no Firestore) |

### Sincronização (modo offline do listas-web)

O listas-web registra toda alteração numa fila no aparelho e a envia para
`POST /listas/sincronizar`, na ordem em que aconteceu. Online, logo em seguida; offline,
quando a conexão voltar. Cada operação:

```json
{ "id": "op-id", "tipo": "adicionarItem", "listaId": "...", "itemId": "...", "nome": "arroz", "base": "2026-11-20T14:32:00.000Z" }
```

| `tipo` | campos |
|---|---|
| `criarLista` | `listaId` (gerado no aparelho), `nome`, `formato` (opcional) |
| `excluirLista` | `listaId` |
| `adicionarItem` | `listaId`, `itemId` (gerado no aparelho), `nome` (normalizado conforme o formato da lista) |
| `marcarItem` | `listaId`, `itemId`, `marcado` |
| `removerItem` | `listaId`, `itemId` |

- **`base`** é o `atualizadoEm` da lista que o aparelho conhecia ao fazer a alteração. Se o
  do Firestore for mais novo, a lista também mudou em outro aparelho: as operações são
  aplicadas mesmo assim, item a item (o que o outro aparelho fez e não foi tocado aqui
  continua lá), e a lista volta em `conflitos` para o app avisar.
- **Reenviar não duplica:** ids de lista e de item vêm do aparelho, então repetir a fila
  (resposta perdida no caminho) dá o mesmo resultado.
- **Operações impossíveis** (item repetido, lista excluída em outro aparelho, limite
  atingido, dados inválidos) são puladas e voltam em `ignoradas: [{ id, motivo }]`, sem
  travar as demais.
- Até 500 operações e 2 MB por requisição (as demais rotas aceitam até 32 KB).

Como no app antigo, nomes de usuário viram maiúsculas sem acento (`João` → `JOAO`),
e nomes de listas e itens ficam em maiúsculas.

## Configuração

1. **Conta de serviço**: Firebase Console → ⚙ Configurações do projeto → Contas de serviço →
   *Gerar nova chave privada*. Do JSON baixado, copie `project_id`, `client_email` e
   `private_key` para o `.env` (veja [.env.example](.env.example)). **Não** coloque o arquivo
   no repositório (o `.gitignore` já bloqueia os nomes padrão).
2. `cp .env.example .env` e preencha (a `CONTAS_CHAVE_PUBLICA` vem de `GET /chave-publica` da contas-api).

## Deploy na Vercel

1. Importe o repositório na Vercel. O `vercel.json` fixa `"framework": null` (preset "Other"): sem isso a Vercel detecta Express e cria uma função para `src/index.js` (servidor local), que quebra a rota `/`.
2. Em *Settings → Environment Variables*, cadastre: `CONTAS_CHAVE_PUBLICA`, `JWT_SECRET` (só até 2026-12-29),
   `CORS_ORIGINS` (ex.: `https://jooemanoel.github.io`), `FIREBASE_PROJECT_ID`,
   `FIREBASE_CLIENT_EMAIL` e `FIREBASE_PRIVATE_KEY` (cole a chave inteira, com os `\n`).
3. A API está em `https://listas-api-plum.vercel.app`; se o endereço mudar, ajuste o
   `.env.production` do listas-web.

## Fechar o banco (regras do Firestore)

As regras ficam em [firestore.rules](firestore.rules) e são publicadas com `npm run regras`
(usa o firebase-tools; na primeira vez rode `npx firebase-tools login`).

- O firebase-admin **ignora** as regras: a API continua funcionando
  com o Listas fechado para o navegador.
- As regras valem para o **projeto inteiro** (`testebd-80d9e`) e fecham **todo** o banco para o
  navegador. Só os servidores acessam, pelo firebase-admin:

| Coleção | Quem usa |
|---|---|
| `listas_usuarios/**` | listas-api |
| `questoes`, `meta` | questoes-rapidas-api |

Se algum app precisar ler direto do navegador, libere só a coleção dele no `firestore.rules`.

## Estrutura

```
api/index.js                  entrada da função na Vercel
src/app.js                    Express: CORS, JSON, rotas, tratamento de erros
src/config.js                 variáveis de ambiente (falha cedo se faltar a CONTAS_CHAVE_PUBLICA)
src/autenticacao.js           conferência do token da contas-api (e dos antigos, até vencerem)
src/validacao.js              normalização e limites dos dados recebidos
src/routes/                   /auth e /listas
src/repositorios/firestore.js acesso ao Firestore (firebase-admin)
src/repositorios/memoria.js   mesma interface, em memória (testes e dev:memoria)
test/api.test.js
firestore.rules               regras do Firestore (projeto inteiro); firebase.json/.firebaserc para publicar
```

## Limitações conhecidas

- **Sair não invalida o token** no servidor: o aparelho apenas o descarta. Um token copiado
  continua válido até expirar. Para derrubar todas as sessões, troque o par de chaves da contas-api.
- Não há exclusão de conta.
