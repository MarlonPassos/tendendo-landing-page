import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import test from 'node:test';
import {
  dataDoBuild, destaquesDoDia, formatarConferido, ofertasDaCategoria, ofertasVisiveis, precoExibivel,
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

test('os dados de produção não têm Amazon (desligada) nem itens de teste', () => {
  const producao = JSON.parse(readFileSync(new URL('../src/data/ofertas.json', import.meta.url), 'utf8'));
  const curadoriaProducao = JSON.parse(readFileSync(new URL('../src/data/curadoria.json', import.meta.url), 'utf8'));
  for (const item of producao) {
    assert.notEqual(item.loja, 'amazon', `${item.id}: Amazon está desligada`);
    assert.doesNotMatch(item.titulo, /\[TESTE\]/i, `${item.id}: item de teste em produção`);
    assert.doesNotMatch(item.link, /example\.com/, `${item.id}: link de teste em produção`);
  }
  const ids = new Set(producao.map(item => item.id));
  for (const id of curadoriaProducao.destaques_do_dia) assert.ok(ids.has(id), `destaque sem oferta: ${id}`);
});

// Os testes abaixo leem o site exportado em out/, em um de dois modos:
// - produção (sem ofertas):  npm run build && npm test
// - fixtures (tests/fixtures): OFERTAS_FIXTURES=1 OFERTAS_DATA_BUILD=2026-12-01T12:00:00-03:00 npm run build && npm test
// `npm run test:vitrine` roda os dois.
const out = path => new URL(`../out/${path}`, import.meta.url);
const html = path => readFileSync(out(path), 'utf8');
function modo() {
  if (!existsSync(out('ofertas/index.html'))) return 'sem-build';
  const pagina = html('ofertas/index.html');
  if (pagina.includes('data-oferta-id')) return 'com-ofertas';
  return pagina.includes('data-vitrine="vazia"') ? 'vazia' : 'desconhecido';
}
const comOfertas = t => {
  const atual = modo();
  if (atual === 'com-ofertas') return true;
  t.skip(`build no modo "${atual}": gere com OFERTAS_FIXTURES=1 e OFERTAS_DATA_BUILD`);
  return false;
};
const vazia = t => {
  const atual = modo();
  if (atual === 'vazia') return true;
  t.skip(`build no modo "${atual}": gere sem OFERTAS_FIXTURES`);
  return false;
};

test('o build reconhece o modo da vitrine', () => {
  assert.notEqual(modo(), 'desconhecido');
});

test('vitrine vazia: mensagem clara, grupos do WhatsApp e home sem carrossel', t => {
  if (!vazia(t)) return;
  const pagina = html('ofertas/index.html');
  assert.match(pagina, /Estamos preparando as ofertas\.\.\./);
  assert.equal([...pagina.matchAll(/data-group-id="/g)].length, 5);
  assert.doesNotMatch(pagina, /Ofertas do dia|Ver na loja|Programa de Associados da Amazon/);
  for (const rota of ['casa', 'tecnologia', 'esporte']) {
    assert.match(html(`ofertas/${rota}/index.html`), /data-vitrine="vazia"/);
  }
  const home = html('index.html');
  assert.doesNotMatch(home, /home-ofertas-title|data-oferta-id/);
  assert.match(home, /href="\/ofertas\/"/);
});

test('a vitrine exportada cumpre as regras de divulgação e links', t => {
  if (!comOfertas(t)) return;
  const pagina = html('ofertas/index.html');
  assert.equal([...pagina.matchAll(/<h1[\s>]/g)].length, 1);
  assert.match(pagina, /Ofertas do dia/);
  assert.match(pagina, /rel="canonical" href="https:\/\/tendendo\.com\/ofertas\/"/);
  assert.match(pagina, /Como participante do Programa de Associados da Amazon, sou remunerado pelas compras qualificadas efetuadas\./);
  const botoes = [...pagina.matchAll(/<a\b[^>]*>Ver na loja/g)].map(item => item[0]);
  assert.ok(botoes.length >= 5);
  for (const botao of botoes) {
    assert.ok(botao.includes('rel="sponsored noopener noreferrer"'));
    assert.ok(botao.includes('target="_blank"'));
    assert.doesNotMatch(botao, /href="\/|bit\.ly|tinyurl/);
  }
  assert.match(pagina, /Veja o preço atualizado na loja/);
  assert.match(pagina, /Conferido em \d{2}\/\d{2} às \d{2}:\d{2}/);
  assert.match(pagina, /preço conferido em \d{2}\/\d{2} às \d{2}:\d{2}/);
  assert.match(pagina, /loading="lazy"/);
});

test('cartões da Amazon não têm preço e os destaques seguem a curadoria', t => {
  if (!comOfertas(t)) return;
  const pagina = html('ofertas/index.html');
  const cartoes = pagina.split('<li class="oferta-card"').slice(1);
  const amazon = cartoes.filter(item => item.includes('data-oferta-id="amazon-'));
  assert.ok(amazon.length > 0);
  for (const cartao of amazon) assert.doesNotMatch(cartao, /R\$|%/);
  const doDia = pagina.split('Ofertas do dia')[1].split('<h2')[0];
  const ids = [...doDia.matchAll(/data-oferta-id="([^"]+)"/g)].map(item => item[1]);
  assert.deepEqual(ids, ['amazon-B0C2S3VVLW', 'amazon-B09B8VGCR8', 'mercado-livre-teste-casa-1']);
});

test('páginas de categoria e sitemap incluem as rotas novas', t => {
  if (!existsSync(out('sitemap.xml'))) return t.skip('execute npm run build antes');
  const mapa = html('sitemap.xml');
  for (const rota of ['ofertas', 'ofertas/casa', 'ofertas/tecnologia', 'ofertas/esporte']) {
    assert.ok(mapa.includes(`/${rota}/`), `sitemap sem /${rota}/`);
    assert.ok(existsSync(out(`${rota}/index.html`)), `página ausente: /${rota}/`);
  }
  assert.match(html('index.html'), /href="\/ofertas\/"/);
});

test('a vitrine convida para o grupo do mesmo tema e mede o clique na loja', t => {
  if (!comOfertas(t)) return;
  const pagina = html('ofertas/index.html');
  assert.match(pagina, /Receba ofertas de tecnologia no WhatsApp/);
  assert.match(pagina, /data-group-id="tecnologia"/);
  assert.match(html('ofertas/esporte/index.html'), /data-group-id="esportes-e-fitness"/);
  assert.match(pagina, /data-offer-id="amazon-B09B8VGCR8"/);
  assert.match(html('ofertas/tecnologia/index.html'), /Echo Dot com Alexa/);
});

test('a home mostra as ofertas do dia antes dos grupos', t => {
  if (!comOfertas(t)) return;
  const home = html('index.html');
  assert.ok(home.indexOf('home-ofertas-title') < home.indexOf('id="grupos"'));
});
