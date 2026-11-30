// Mede a rolagem lateral no Chrome do sistema, pelo protocolo DevTools e com o WebSocket nativo do Node.
// Sem dependências: se não houver Chrome (defina CHROME_PATH se precisar) ou build em out/, o teste é ignorado.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { extname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';

const raiz = fileURLToPath(new URL('../out/', import.meta.url));
const chrome = [
  process.env.CHROME_PATH,
  '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
  '/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser',
].find(caminho => caminho && existsSync(caminho));

const paginas = ['/', '/ofertas/', '/ofertas/casa/', '/ofertas/tecnologia/', '/ofertas/esporte/'];
const larguras = [375, 768, 1440];
const tipos = { '.html': 'text/html', '.css': 'text/css', '.js': 'text/javascript', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.png': 'image/png', '.jpg': 'image/jpeg', '.xml': 'application/xml', '.txt': 'text/plain' };

function servir() {
  const servidor = createServer((pedido, resposta) => {
    let caminho = decodeURIComponent(new URL(pedido.url, 'http://x').pathname);
    if (caminho.endsWith('/')) caminho += 'index.html';
    const arquivo = join(raiz, caminho);
    if (!arquivo.startsWith(raiz) || !existsSync(arquivo)) { resposta.writeHead(404).end(); return; }
    resposta.writeHead(200, { 'content-type': tipos[extname(arquivo)] ?? 'application/octet-stream' }).end(readFileSync(arquivo));
  });
  return new Promise(resolver => servidor.listen(0, '127.0.0.1', () => resolver(servidor)));
}

async function abrirChrome() {
  const perfil = mkdtempSync(join(tmpdir(), 'tendendo-layout-'));
  const processo = spawn(chrome, ['--headless=new', '--remote-debugging-port=0', `--user-data-dir=${perfil}`,
    '--no-first-run', '--no-default-browser-check', '--disable-gpu', '--hide-scrollbars', 'about:blank'], { stdio: ['ignore', 'ignore', 'pipe'] });
  const endereco = await new Promise((resolver, rejeitar) => {
    let saida = '';
    const tempo = setTimeout(() => rejeitar(new Error('Chrome não abriu a porta de depuração')), 15000);
    processo.stderr.on('data', parte => {
      saida += parte;
      const achado = saida.match(/DevTools listening on (ws:\/\/\S+)/);
      if (achado) { clearTimeout(tempo); resolver(achado[1]); }
    });
  });
  const socket = new WebSocket(endereco);
  await new Promise((resolver, rejeitar) => { socket.onopen = resolver; socket.onerror = rejeitar; });
  let id = 0;
  const pendentes = new Map();
  const ouvintes = [];
  socket.onmessage = ({ data }) => {
    const mensagem = JSON.parse(data);
    if (mensagem.id && pendentes.has(mensagem.id)) {
      const { resolver, rejeitar } = pendentes.get(mensagem.id);
      pendentes.delete(mensagem.id);
      if (mensagem.error) rejeitar(new Error(mensagem.error.message)); else resolver(mensagem.result);
    } else ouvintes.forEach(ouvinte => ouvinte(mensagem));
  };
  const enviar = (method, params = {}, sessionId) => new Promise((resolver, rejeitar) => {
    pendentes.set(++id, { resolver, rejeitar });
    socket.send(JSON.stringify({ id, method, params, sessionId }));
  });
  const { targetId } = await enviar('Target.createTarget', { url: 'about:blank' });
  const { sessionId } = await enviar('Target.attachToTarget', { targetId, flatten: true });
  const sessao = (method, params) => enviar(method, params, sessionId);
  await sessao('Page.enable');
  const carregar = url => new Promise(resolver => {
    const ouvinte = mensagem => {
      if (mensagem.sessionId === sessionId && mensagem.method === 'Page.loadEventFired') {
        ouvintes.splice(ouvintes.indexOf(ouvinte), 1);
        resolver();
      }
    };
    ouvintes.push(ouvinte);
    sessao('Page.navigate', { url });
  });
  const avaliar = async expressao => (await sessao('Runtime.evaluate', { expression: expressao, awaitPromise: true, returnByValue: true })).result.value;
  const fechar = async () => {
    socket.close();
    processo.stderr.destroy();
    if (processo.exitCode === null) {
      processo.kill();
      await once(processo, 'exit');
    }
    rmSync(perfil, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  };
  return { sessao, carregar, avaliar, fechar };
}

// Desliga a rede de segurança (overflow-x: clip) para medir o problema real.
const medir = `(async () => {
  const estilo = document.createElement('style');
  estilo.textContent = 'html, body { overflow-x: visible !important; }';
  document.head.append(estilo);
  await new Promise(r => setTimeout(r, 150));
  const d = document.documentElement;
  const trilho = document.querySelector('.oferta-carrossel');
  const primeiro = trilho?.querySelector('.oferta-card');
  const alinhamento = trilho && primeiro
    ? Math.round(primeiro.getBoundingClientRect().left - (trilho.getBoundingClientRect().left + parseFloat(getComputedStyle(trilho).paddingLeft)))
    : null;
  // Cartões: foto sempre 4:3 (a imagem não manda na altura), mesma altura no carrossel e na mesma linha da grade,
  // e sem vazio grande entre "Conferido em" e o botão.
  const defeitos = [];
  const alturasFoto = new Set();
  for (const lista of document.querySelectorAll('.oferta-grid')) {
    const cartoes = [...lista.querySelectorAll(':scope > .oferta-card')];
    const linhas = new Map();
    for (const cartao of cartoes) {
      const foto = cartao.querySelector('.oferta-foto').getBoundingClientRect();
      const caixa = cartao.getBoundingClientRect();
      if (Math.abs(foto.height - foto.width * 3 / 4) > 1.5) defeitos.push(cartao.dataset.ofertaId + ': foto ' + Math.round(foto.width) + 'x' + Math.round(foto.height) + ' fora de 4:3');
      alturasFoto.add(Math.round(foto.height));
      const vazio = cartao.querySelector('.button').getBoundingClientRect().top - cartao.querySelector('.oferta-selo').getBoundingClientRect().bottom;
      if (vazio > 150) defeitos.push(cartao.dataset.ofertaId + ': vazio de ' + Math.round(vazio) + 'px antes do botão');
      const chave = lista.classList.contains('oferta-carrossel') ? 'carrossel' : Math.round(caixa.top);
      linhas.set(chave, [...(linhas.get(chave) ?? []), Math.round(caixa.height)]);
    }
    for (const [linha, alturas] of linhas) {
      if (Math.max(...alturas) - Math.min(...alturas) > 1) defeitos.push('alturas diferentes (' + linha + '): ' + alturas.join(', '));
    }
  }
  return {
    scrollWidth: d.scrollWidth, clientWidth: d.clientWidth, alinhamento,
    cartoes: document.querySelectorAll('.oferta-carrossel .oferta-card').length,
    totalCartoes: document.querySelectorAll('.oferta-card').length,
    alturasFoto: [...alturasFoto], defeitos,
  };
})()`;

test('nenhuma página rola para o lado e os cartões ficam alinhados em 375, 768 e 1440 px', { timeout: 120000 }, async t => {
  if (!existsSync(join(raiz, 'index.html'))) return t.skip('execute npm run build antes');
  if (!chrome) return t.skip('Chrome não encontrado: defina CHROME_PATH');
  const servidor = await servir();
  const base = `http://127.0.0.1:${servidor.address().port}`;
  const navegador = await abrirChrome();
  const medidas = [];
  try {
    for (const largura of larguras) {
      await navegador.sessao('Emulation.setDeviceMetricsOverride', { width: largura, height: 900, deviceScaleFactor: 1, mobile: largura < 768 });
      for (const pagina of paginas) {
        await navegador.carregar(base + pagina);
        await navegador.avaliar(`(async () => {
          document.querySelectorAll('img[loading=lazy]').forEach(img => { img.loading = 'eager'; });
          await Promise.all([...document.images].map(img => img.complete ? null : new Promise(r => { img.onload = img.onerror = r; setTimeout(r, 3000); })));
        })()`);
        const resultado = await navegador.avaliar(medir);
        medidas.push({ largura, pagina, ...resultado });
      }
    }
  } finally {
    await navegador.fechar();
    servidor.closeAllConnections();
    servidor.close();
  }
  t.diagnostic(medidas.map(m => `${m.largura}px ${m.pagina}: scrollWidth ${m.scrollWidth} x clientWidth ${m.clientWidth}`
    + (m.cartoes ? `, carrossel ${m.cartoes} cartões, 1º cartão a ${m.alinhamento}px da borda` : '')
    + (m.totalCartoes ? `, ${m.totalCartoes} cartões, foto ${m.alturasFoto.join('/')}px de altura` : '')).join('\n'));
  for (const m of medidas) {
    assert.ok(m.scrollWidth <= m.clientWidth, `${m.pagina} em ${m.largura}px rola para o lado: ${m.scrollWidth} > ${m.clientWidth}`);
    if (m.cartoes) assert.ok(Math.abs(m.alinhamento) <= 1, `${m.pagina} em ${m.largura}px: 1º cartão fora do alinhamento (${m.alinhamento}px)`);
    assert.deepEqual(m.defeitos, [], `${m.pagina} em ${m.largura}px: cartões com defeito`);
  }
});
