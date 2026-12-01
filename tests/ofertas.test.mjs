import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import {
  dataDoBuild, destaquesDoDia, formatarConferido, limitesDaCuradoria, ofertasDaCategoria, ofertasVisiveis, precoExibivel,
} from '../src/lib/ofertas.ts';

const agora = new Date('2026-12-01T12:00:00-03:00');
const base = {
  titulo: 'Produto', categoria: 'casa', imagem: '/x.jpg', link: 'https://example.com/x',
  conferido_em: '2026-12-01T10:00:00-03:00',
};
const oferta = (id, extra = {}) => ({ id, loja: 'shopee', ...base, ...extra });
const curadoria = (extra = {}) => ({ destaques_do_dia: [], excluir: [], colecoes: [], ...extra });

test('esconde ofertas conferidas há mais de 3 dias', () => {
  const lista = [
    oferta('novo'),
    oferta('limite', { conferido_em: '2026-11-28T12:00:00-03:00' }),
    oferta('velho', { conferido_em: '2026-11-28T11:59:00-03:00' }),
    oferta('invalido', { conferido_em: 'ontem' }),
  ];
  assert.deepEqual(ofertasVisiveis(lista, curadoria(), agora).map(item => item.id), ['novo', 'limite']);
});

test('os limites do LinkBoard valem, presos à faixa de segurança (idade 1 a 7 dias, destaques 1 a 12)', () => {
  const dia = 24 * 60 * 60 * 1000;
  assert.deepEqual(limitesDaCuradoria(curadoria()), { idadeMaxMs: 3 * dia, destaquesMax: 8 });
  assert.deepEqual(limitesDaCuradoria(curadoria({ limites: { max_idade_dias: 5, destaques_max: 10 } })), { idadeMaxMs: 5 * dia, destaquesMax: 10 });
  assert.deepEqual(limitesDaCuradoria(curadoria({ limites: { max_idade_dias: 90, destaques_max: 99 } })), { idadeMaxMs: 7 * dia, destaquesMax: 12 });
  assert.deepEqual(limitesDaCuradoria(curadoria({ limites: { max_idade_dias: 'x', destaques_max: null } })), { idadeMaxMs: 3 * dia, destaquesMax: 8 });
  const velho = oferta('velho', { conferido_em: '2026-11-26T12:00:00-03:00' }); // 5 dias
  assert.deepEqual(ofertasVisiveis([velho], curadoria(), agora), []);
  assert.deepEqual(ofertasVisiveis([velho], curadoria({ limites: { max_idade_dias: 7 } }), agora).map(item => item.id), ['velho']);
  const muitas = Array.from({ length: 10 }, (_, n) => oferta(`o${n}`));
  const ids = muitas.map(item => item.id);
  assert.equal(destaquesDoDia(muitas, curadoria({ destaques_do_dia: ids })).length, 8);
  assert.equal(destaquesDoDia(muitas, curadoria({ destaques_do_dia: ids, limites: { destaques_max: 10 } })).length, 10);
});

test('a data do build pode ser fixada por variável de ambiente', () => {
  assert.equal(dataDoBuild({ OFERTAS_DATA_BUILD: '2026-12-01T12:00:00-03:00' }).toISOString(), agora.toISOString());
  assert.ok(Math.abs(dataDoBuild({}).getTime() - Date.now()) < 5000);
});

test('curadoria.excluir remove a oferta e categoria desconhecida some', () => {
  const lista = [oferta('a'), oferta('b'), oferta('c', { categoria: 'moda' })];
  assert.deepEqual(ofertasVisiveis(lista, curadoria({ excluir: ['a'] }), agora).map(item => item.id), ['b']);
});

test('destaques seguem a ordem da curadoria e ignoram ids ausentes ou excluídos', () => {
  const lista = [oferta('a'), oferta('b'), oferta('c')];
  const config = curadoria({ destaques_do_dia: ['c', 'x', 'a', 'c', 'b'], excluir: ['b'] });
  const visiveis = ofertasVisiveis(lista, config, agora);
  assert.deepEqual(destaquesDoDia(visiveis, config).map(item => item.id), ['c', 'a']);
  assert.deepEqual(ofertasDaCategoria(visiveis, config, 'casa').map(item => item.id), ['c', 'a']);
});

test('Amazon nunca mostra preço, mesmo que o dado traga', () => {
  const dados = { preco: 99.9, preco_conferido_em: '2026-12-01T10:00:00-03:00' };
  assert.equal(precoExibivel(oferta('a', { loja: 'amazon', ...dados }), agora), null);
  assert.match(precoExibivel(oferta('b', dados), agora).valor, /99,90/);
});

test('preço de outras lojas exige conferência recente', () => {
  assert.equal(precoExibivel(oferta('a', { preco: 10 }), agora), null);
  assert.equal(precoExibivel(oferta('b', { preco: 10, preco_conferido_em: '2026-11-20T10:00:00-03:00' }), agora), null);
  assert.equal(precoExibivel(oferta('c', { preco: null, preco_conferido_em: '2026-12-01T10:00:00-03:00' }), agora), null);
});

test('formata a conferência como DD/MM às HH:MM em horário de Brasília', () => {
  assert.equal(formatarConferido('2026-12-01T15:05:00Z'), '01/12 às 12:05');
});

test('os dados de produção não têm itens de teste e os links da Amazon são de afiliado direto', () => {
  const producao = JSON.parse(readFileSync(new URL('../src/data/ofertas.json', import.meta.url), 'utf8'));
  const curadoriaProducao = JSON.parse(readFileSync(new URL('../src/data/curadoria.json', import.meta.url), 'utf8'));
  for (const item of producao) {
    assert.doesNotMatch(item.titulo, /\[TESTE\]/i, `${item.id}: item de teste em produção`);
    assert.doesNotMatch(item.link, /example\.com/, `${item.id}: link de teste em produção`);
    assert.doesNotMatch(item.titulo, /geração/i, `${item.id}: não afirme geração sem fonte`);
    if (item.loja === 'amazon') {
      const url = new URL(item.link);
      assert.ok(url.hostname === 'link.amazon' || (url.hostname === 'www.amazon.com.br' && url.searchParams.get('tag') === 'tendendo-20'),
        `${item.id}: link da Amazon fora do padrão de afiliado`);
      assert.equal(item.preco ?? null, null, `${item.id}: Amazon sem preço`);
    }
  }
  const ids = new Set(producao.map(item => item.id));
  for (const id of curadoriaProducao.destaques_do_dia) assert.ok(ids.has(id), `destaque sem oferta: ${id}`);
});

// Os testes abaixo leem o site exportado em out/. `npm run test:vitrine` gera e testa três combinações:
// - fixtures:  dados de tests/fixtures (todas as categorias com ofertas, Amazon e outras lojas)
// - produção:  dados reais de abertura (só tecnologia tem ofertas; casa e esporte vazias)
// - vazia:     dados reais com a data depois da validade (tudo vazio)
const out = path => new URL(`../out/${path}`, import.meta.url);
const html = path => readFileSync(out(path), 'utf8');
const categoriasSlug = ['casa', 'tecnologia', 'esporte'];
function modo() {
  if (!existsSync(out('ofertas/index.html'))) return 'sem-build';
  const pagina = html('ofertas/index.html');
  if (pagina.includes('data-oferta-id="mercado-livre-teste')) return 'fixtures';
  if (pagina.includes('data-oferta-id')) return 'producao';
  return pagina.includes('data-vitrine="vazia"') ? 'vazia' : 'desconhecido';
}
function exige(t, ...modos) {
  const atual = modo();
  if (modos.includes(atual)) return true;
  t.skip(`vale para ${modos.join('/')}, build atual: ${atual}`);
  return false;
}

test('o build reconhece o modo da vitrine', () => {
  assert.notEqual(modo(), 'desconhecido');
});

test('cada categoria tem ofertas ou estado vazio com o grupo do tema, e /ofertas/ só lista as que têm ofertas', t => {
  if (!exige(t, 'fixtures', 'producao', 'vazia')) return;
  const vitrine = html('ofertas/index.html');
  const grupo = { casa: 'casa-e-estilo', tecnologia: 'tecnologia', esporte: 'esportes-e-fitness' };
  for (const slug of categoriasSlug) {
    const pagina = html(`ofertas/${slug}/index.html`);
    const temOfertas = pagina.includes('data-oferta-id');
    assert.match(pagina, new RegExp(`data-group-id="${grupo[slug]}"`), `${slug}: sem o grupo do tema`);
    if (temOfertas) {
      assert.doesNotMatch(pagina, /data-vitrine="vazia"/);
      assert.match(vitrine, new RegExp(`id="cat-${slug}"`), `/ofertas/ deveria listar ${slug}`);
    } else {
      assert.match(pagina, /Estamos preparando as ofertas desta categoria/);
      assert.doesNotMatch(vitrine, new RegExp(`id="cat-${slug}"`), `/ofertas/ não deveria listar ${slug}`);
    }
  }
});

test('fora dos fixtures, o site não tem itens de teste', t => {
  if (!exige(t, 'producao', 'vazia')) return;
  for (const pagina of ['index.html', 'ofertas/index.html', ...categoriasSlug.map(slug => `ofertas/${slug}/index.html`)]) {
    assert.doesNotMatch(html(pagina), /\[TESTE\]|example\.com/, pagina);
  }
});

test('vitrine vazia: mensagem clara, grupos do WhatsApp e home sem carrossel', t => {
  if (!exige(t, 'vazia')) return;
  const pagina = html('ofertas/index.html');
  assert.match(pagina, /Estamos preparando as ofertas\.\.\./);
  assert.equal([...pagina.matchAll(/data-group-id="/g)].length, 5);
  assert.doesNotMatch(pagina, /Ofertas do dia|Ver na loja|Programa de Associados da Amazon/);
  const home = html('index.html');
  assert.doesNotMatch(home, /home-ofertas-title|data-oferta-id/);
  assert.match(home, /href="\/ofertas\/"/);
});

const idsDe = trecho => [...trecho.matchAll(/data-oferta-id="([^"]+)"/g)].map(item => item[1]);
const cartoesDe = pagina => pagina.split('<li class="oferta-card"').slice(1);

test('a vitrine com ofertas cumpre as regras de divulgação e links', t => {
  if (!exige(t, 'fixtures', 'producao')) return;
  const pagina = html('ofertas/index.html');
  assert.equal([...pagina.matchAll(/<h1[\s>]/g)].length, 1);
  assert.match(pagina, /rel="canonical" href="https:\/\/tendendo\.com\/ofertas\/"/);
  const botoes = [...pagina.matchAll(/<a\b[^>]*>Ver na loja/g)].map(item => item[0]);
  assert.ok(botoes.length >= 1);
  for (const botao of botoes) {
    assert.ok(botao.includes('rel="sponsored noopener noreferrer"'));
    assert.ok(botao.includes('target="_blank"'));
    assert.doesNotMatch(botao, /href="\/|bit\.ly|tinyurl/);
  }
  assert.match(pagina, /Conferido em \d{2}\/\d{2} às \d{2}:\d{2}/);
  assert.match(pagina, /loading="lazy"/);
  // Regras da Amazon valem para qualquer cartão da Amazon que estiver no build.
  const amazon = cartoesDe(pagina).filter(item => item.includes('data-oferta-id="amazon-'));
  for (const cartao of amazon) {
    assert.doesNotMatch(cartao, /R\$|%/);
    assert.match(cartao, /Veja o preço atualizado na loja/);
    assert.match(cartao, /Como participante do Programa de Associados da Amazon, sou remunerado pelas compras qualificadas efetuadas\./);
  }
  // Preço de outras lojas sempre acompanhado da data de conferência.
  for (const cartao of cartoesDe(pagina).filter(item => /R\$/.test(item))) {
    assert.match(cartao, /preço conferido em \d{2}\/\d{2} às \d{2}:\d{2}/);
  }
  const home = html('index.html');
  if (home.includes('id="home-ofertas-title"')) assert.ok(home.indexOf('id="home-ofertas-title"') < home.indexOf('id="grupos"'));
});

test('produção: destaques e carrossel seguem a curadoria, na ordem, sem itens fora dela', t => {
  if (!exige(t, 'producao')) return;
  const curadoriaProducao = JSON.parse(readFileSync(new URL('../src/data/curadoria.json', import.meta.url), 'utf8'));
  const ordem = curadoriaProducao.destaques_do_dia;
  const segueOrdem = ids => {
    const posicoes = ids.map(id => ordem.indexOf(id));
    assert.ok(posicoes.every(posicao => posicao >= 0), `destaque fora da curadoria: ${ids}`);
    assert.deepEqual(posicoes, [...posicoes].sort((x, y) => x - y), 'destaques fora da ordem da curadoria');
  };
  const pagina = html('ofertas/index.html');
  if (pagina.includes('Ofertas do dia')) {
    const ids = idsDe(pagina.split('Ofertas do dia')[1].split('<h2')[0]);
    assert.ok(ids.length <= 8);
    segueOrdem(ids);
  }
  const home = html('index.html');
  if (home.includes('id="home-ofertas-title"')) {
    const ids = idsDe(home.split('id="home-ofertas-title"')[1].split('id="grupos"')[0]);
    assert.ok(ids.length >= 1 && ids.length <= 6);
    segueOrdem(ids);
  }
});

test('fixtures: 8 destaques na ordem da curadoria, Amazon e convite por tema', t => {
  if (!exige(t, 'fixtures')) return;
  const pagina = html('ofertas/index.html');
  const curadoriaTeste = JSON.parse(readFileSync(new URL('./fixtures/curadoria.json', import.meta.url), 'utf8'));
  assert.equal(curadoriaTeste.destaques_do_dia.length, 8);
  assert.deepEqual(idsDe(pagina.split('Ofertas do dia')[1].split('<h2')[0]), curadoriaTeste.destaques_do_dia);
  assert.deepEqual(idsDe(html('index.html').split('id="home-ofertas-title"')[1].split('id="grupos"')[0]),
    curadoriaTeste.destaques_do_dia.slice(0, 6));
  assert.ok(cartoesDe(pagina).some(item => item.includes('data-oferta-id="amazon-')));
  assert.match(pagina, /Como participante do Programa de Associados da Amazon/);
  assert.match(pagina, /preço conferido em \d{2}\/\d{2} às \d{2}:\d{2}/);
  assert.match(pagina, /data-offer-id="amazon-B09B8VGCR8"/);
  assert.match(html('ofertas/tecnologia/index.html'), /Echo Dot com Alexa/);
  assert.match(pagina, /Receba ofertas de tecnologia no WhatsApp/);
});

test('sitemap inclui as rotas novas', t => {
  if (!existsSync(out('sitemap.xml'))) return t.skip('execute npm run build antes');
  const mapa = html('sitemap.xml');
  for (const rota of ['ofertas', ...categoriasSlug.map(slug => `ofertas/${slug}`)]) {
    assert.ok(mapa.includes(`/${rota}/`), `sitemap sem /${rota}/`);
    assert.ok(existsSync(out(`${rota}/index.html`)), `página ausente: /${rota}/`);
  }
  assert.match(html('index.html'), /href="\/ofertas\/"/);
});
