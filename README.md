# Tendendo

Landing page em Next.js (App Router), TypeScript e CSS. O build exporta a home, as páginas institucionais, o sitemap e o robots.txt para `out/`. O Cloudflare Pages ou o Nginx pode servir os arquivos estáticos.

## Desenvolvimento e validação

Requer Node.js 24+ e npm.

```sh
npm ci
cp .env.example .env
npm run dev
```

Abra [localhost:3000](http://localhost:3000). Para validar a exportação de produção:

```sh
npm run lint
npm run typecheck
npm run build
npm test
```

Os testes verificam o HTML exportado, as páginas institucionais e os cinco convites fornecidos.

## Conteúdo e configuração

- Edite `src/data/groups.ts` para alterar os cards e os convites. Troque `inviteUrl` para substituir um convite, ajuste `order` para reordenar ou use `enabled: false` para ocultar temporariamente um grupo. Reconstrua a página após cada mudança.
- Defina `SITE_URL` com a origem HTTPS de produção. Ela alimenta os links canônicos, as imagens sociais e o sitemap. `CONTACT_EMAIL` configura o contato. O link “Tendendo no Facebook” usa a página oficial por padrão. Para trocar o endereço, configure `FACEBOOK_URL`. O link “Tendendo no Pinterest” usa `https://br.pinterest.com/tendendooficial/` por padrão e pode ser trocado com `PINTEREST_URL`.
- Edite as minutas em `src/app/[pagina]/page.tsx` e revise os textos jurídicos antes da publicação. Confira também os convites no WhatsApp com uma conta apropriada.
- Os arquivos em `public/assets/` são derivações rasterizadas dos materiais entregues em `docs/tendendo_assets/`.

## Campanhas

A página reconhece `utm_source`, `utm_medium`, `utm_campaign`, `utm_content`, `utm_term` e `fbclid`. Eles permanecem na URL durante a navegação por âncoras. Os convites mantêm suas URLs originais.

Para uma campanha específica, use `/?grupo=tecnologia`, `/?grupo=radar`, `/?grupo=casa`, `/?grupo=esportes` ou `/?grupo=escolar`. O grupo aparece destacado e recebe foco. Também é possível usar uma âncora como `/#grupo-tecnologia`.

A camada DOM emite `page_view`, `group_click`, `hero_cta_click` e `final_cta_click` no objeto `window`. Para testar, inspecione `event.detail` com `window.addEventListener('group_click', console.log)`. No clique de grupo, o evento contém `group_id` e `group_name`. Os campos `source`, `medium` e `campaign` são incluídos quando reconhecidos.

- Origens aceitas: `facebook`, `instagram`, `meta`, `fb` e `ig`.
- Meios aceitos: `paid`, `paid_social`, `social`, `cpc` e `cpm`.
- Para incluir nomes de campanhas, configure `NEXT_PUBLIC_ALLOWED_CAMPAIGNS` com valores separados por vírgula. Use identificadores sem dados pessoais.

O Meta Pixel usa o ID padrão definido em `src/data/site.ts` (o ID do Pixel é público); `NEXT_PUBLIC_META_PIXEL_ID` pode sobrescrevê-lo em outro ambiente, com um novo build. O SDK só carrega após autorização no aviso exibido na primeira visita ou em **Preferências de privacidade**, na página inicial. O visitante pode recusar ou revogar a qualquer momento. Global Privacy Control e Do Not Track desativam o envio. Quando autorizado, o SDK da Meta pode processar a URL da página e cookies próprios conforme as políticas da Meta. Os eventos da aplicação não incluem `fbclid`, `utm_content`, `utm_term`, dados de contato ou o convite do WhatsApp.

A camada DOM também é o ponto de integração para GA4. Qualquer adaptador futuro deve obedecer ao consentimento e evitar duplicação. A medição conta visualizações e cliques. A entrada efetiva no grupo requer confirmação independente.

Uma futura rota `/entrar/:slug` com resposta HTTP 302/307 e atualização de convites sem rebuild exigiria serviço próprio ou configuração consultada dinamicamente. A troca manual no arquivo mantém a operação estática.

## Vitrine de ofertas

As páginas `/ofertas/` e `/ofertas/<categoria>/` (`casa`, `tecnologia`, `esporte`) são geradas no build a partir de dois arquivos:

- `src/data/ofertas.json`: lista de ofertas. Campos: `id` (`<loja>-<id externo>`), `loja` (`amazon`, `mercado-livre` ou `shopee`), `titulo`, `titulo_curto`, `categoria`, `imagem`, `link` (link de afiliado direto), `preco`, `preco_conferido_em`, `nota`, `avaliacoes`, `conferido_em` (ISO 8601 com fuso) e `destaque`. Os campos opcionais podem faltar ou ser `null`.
- `src/data/curadoria.json`: `destaques_do_dia` (ids, na ordem em que aparecem), `excluir` (ids ocultados) e `colecoes` (reservado).

Regras que a página cumpre:

- O botão “Ver na loja” aponta direto para o link de afiliado, abre em nova aba e usa `rel="sponsored noopener noreferrer"`.
- A frase de divulgação aparece no topo e perto de cada botão. Para a Amazon: “Como participante do Programa de Associados da Amazon, sou remunerado pelas compras qualificadas efetuadas.”
- A Amazon nunca mostra preço nem desconto, só “Veja o preço atualizado na loja”. Nas outras lojas, o preço só aparece com `preco` e `preco_conferido_em` recente (até 3 dias), sempre com “preço conferido em DD/MM às HH:MM”.
- Cada cartão mostra “Conferido em DD/MM às HH:MM”. Ofertas com `conferido_em` de mais de 3 dias, ou listadas em `excluir`, ficam de fora do build.
- Nota e avaliações só aparecem quando vêm no dado.

Os dados de abertura em produção são o Echo Dot e o Echo Spot (Amazon, sem preço, em tecnologia). Casa e esporte ainda não têm oferta: as páginas delas mostram “Estamos preparando as ofertas desta categoria” com o grupo do WhatsApp do tema, e `/ofertas/` lista só as categorias com ofertas. Sem nenhuma oferta, a home esconde o carrossel e `/ofertas/` mostra “Estamos preparando as ofertas...” com os grupos do WhatsApp. A frase da Amazon só aparece no topo quando há oferta da Amazon na página.

> **Validade:** os dados de abertura têm `conferido_em` de 30/11/2026 e saem do build depois de 03/12/2026 pela regra dos 3 dias. Se o site for publicado (ou reconstruído) depois dessa data sem a exportação da fase 2 rodar, a vitrine fica vazia até a exportação renovar os dados.

Os fixtures de teste ficam em `tests/fixtures/` (Amazon e itens “[TESTE]” com links `example.com`) e só entram no build com `OFERTAS_FIXTURES=1`; nunca vão para produção. `OFERTAS_DATA_BUILD` fixa a data do build. Para testar as três combinações (fixtures, produção e tudo vazio):

```bash
npm run test:vitrine
```

Os testes de HTML detectam a combinação do último build e ignoram os casos das outras.

### Validador da vitrine (CI)

O workflow `.github/workflows/validar-vitrine.yml` roda em todo PR para a `main`. Nos PRs da vitrine (branch `vitrine/...`, abertos pelo comando `site-curadoria` do lab) ele confere que **só** `src/data/ofertas.json` e
`src/data/curadoria.json` mudaram e roda `scripts/site_curadoria.py validar`: link no domínio da loja (Amazon com `tag=tendendo-20`), Amazon sem preço, sem `[TESTE]` nem `example.com`, imagem `https`,
conferência de no máximo 3 dias, sem duplicatas e sem queda brusca em relação à `main`. Nos demais PRs o job só passa (assim o check `validar-vitrine` pode ser obrigatório na proteção da `main`).
Para rodar à mão: `python3 scripts/site_curadoria.py validar --ofertas src/data/ofertas.json --curadoria src/data/curadoria.json`.

`scripts/site_curadoria.py` é uma cópia do comando mantido em `proxmox/openbot/site-curadoria/` (repositório do lab); atualize as duas juntas.

## Cloudflare Pages pelo GitHub

Importe `MarlonPassos/tendendo-landing-page` em **Workers & Pages → Pages → Import an existing Git repository** e configure o projeto com estes valores:

| Campo | Valor |
| --- | --- |
| Framework preset | Next.js (Static HTML Export) |
| Production branch | `main` |
| Build command | `npx next build` |
| Build output directory | `out` |
| Root directory | Raiz do repositório |

O arquivo `.node-version` seleciona Node.js 24 no build. Use as variáveis de build de `.env.example` conforme necessário. Defina `SITE_URL` com a origem HTTPS pública para que os links canônicos e o sitemap apontem para o domínio correto. `TENDENDO_PORT` é usada pelo Docker Compose.

O Next.js já declara `output: 'export'` em `next.config.ts`. Os logotipos e imagens são servidos diretamente de `public/assets/`. Com a integração do GitHub habilitada, alterações na branch `main` acionam o deploy de produção.

[Guia de exportação estática do Next.js no Cloudflare Pages](https://developers.cloudflare.com/pages/framework-guides/nextjs/deploy-a-static-nextjs-site/)

## Docker. Deploy e atualização

```sh
cp .env.example .env
docker compose up -d --build
docker compose ps
curl -fsS http://localhost:8080/healthz
```

A porta padrão no host é 8080. Para alterá-la, defina `TENDENDO_PORT` no `.env`. Para atualizar, rode novamente `docker compose up -d --build` após editar o conteúdo ou as variáveis de build.

No domínio definitivo, configure o proxy reverso para encaminhar ao serviço na porta configurada e terminar TLS. Confirme a origem em `SITE_URL` antes do build. O apontamento DNS deve ser feito separadamente quando autorizado.
