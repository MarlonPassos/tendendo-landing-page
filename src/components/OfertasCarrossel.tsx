'use client';

import { Children, useEffect, useRef, useState, type ReactNode } from 'react';

const INTERVALO_MS = 4500;
const PAUSA_APOS_TOQUE_MS = 8000;

/**
 * Posições em que o trilho pode parar: o início de cada cartão, limitado ao fim da rolagem.
 * Com vários cartões visíveis ao mesmo tempo, os últimos caem na mesma parada e viram uma só.
 * O trilho é `position: relative`, então offsetLeft já é relativo a ele.
 */
function calcularParadas(container: HTMLElement) {
  const maximo = container.scrollWidth - container.clientWidth;
  const recuo = parseFloat(getComputedStyle(container).paddingLeft);
  const paradas: number[] = [];
  for (const cartao of Array.from(container.children) as HTMLElement[]) {
    const posicao = Math.max(0, Math.min(maximo, cartao.offsetLeft - recuo));
    if (!paradas.length || posicao - paradas[paradas.length - 1] > 2) paradas.push(posicao);
  }
  return paradas.length ? paradas : [0];
}

function paradaMaisProxima(paradas: number[], posicao: number) {
  return paradas.reduce((melhor, parada, indice) =>
    Math.abs(parada - posicao) < Math.abs(paradas[melhor] - posicao) ? indice : melhor, 0);
}

/**
 * Carrossel das ofertas: avança sozinho, pausa quando a pessoa interage ou quando sai da tela,
 * e não anima para quem pediu menos movimento. Os cartões (children) são renderizados no servidor.
 */
export function OfertasCarrossel({ children, rotulo }: { children: ReactNode; rotulo: string }) {
  const trilho = useRef<HTMLUListElement>(null);
  const [paradas, setParadas] = useState<number[]>(() => Array.from({ length: Children.count(children) }, (_, i) => i));
  const [ativo, setAtivo] = useState(0);
  const paradasRef = useRef<number[]>([0]);
  const ativoRef = useRef(0);
  const pausadoAte = useRef(0);
  const visivel = useRef(false);

  function rolarPara(indice: number) {
    const container = trilho.current;
    const lista = paradasRef.current;
    if (!container) return;
    container.scrollTo({ left: lista[(indice + lista.length) % lista.length], behavior: 'smooth' });
  }

  function irPara(indice: number) {
    pausadoAte.current = Date.now() + PAUSA_APOS_TOQUE_MS;
    rolarPara(indice);
  }

  useEffect(() => {
    const container = trilho.current;
    if (!container) return;

    let quadro = 0;
    function atualizar() {
      quadro = 0;
      const lista = calcularParadas(container!);
      paradasRef.current = lista;
      const indice = paradaMaisProxima(lista, container!.scrollLeft);
      ativoRef.current = indice;
      setParadas(atuais => (atuais.length === lista.length && atuais.every((valor, i) => valor === lista[i]) ? atuais : lista));
      setAtivo(indice);
    }
    function agendar() { if (!quadro) quadro = requestAnimationFrame(atualizar); }
    function pausar() { pausadoAte.current = Date.now() + PAUSA_APOS_TOQUE_MS; }

    atualizar();
    container.addEventListener('scroll', agendar, { passive: true });
    window.addEventListener('resize', agendar);
    container.addEventListener('pointerdown', pausar);
    container.addEventListener('focusin', pausar);
    container.addEventListener('mouseenter', pausar);

    const observador = new IntersectionObserver(([entrada]) => { visivel.current = entrada.isIntersecting; }, { threshold: .4 });
    observador.observe(container);

    const semMovimento = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const timer = semMovimento ? undefined : window.setInterval(() => {
      if (!visivel.current || document.hidden || Date.now() < pausadoAte.current) return;
      const lista = paradasRef.current;
      if (lista.length < 2) return;
      container.scrollTo({ left: lista[(ativoRef.current + 1) % lista.length], behavior: 'smooth' });
    }, INTERVALO_MS);

    return () => {
      container.removeEventListener('scroll', agendar);
      window.removeEventListener('resize', agendar);
      container.removeEventListener('pointerdown', pausar);
      container.removeEventListener('focusin', pausar);
      container.removeEventListener('mouseenter', pausar);
      observador.disconnect();
      window.clearInterval(timer);
      cancelAnimationFrame(quadro);
    };
  }, []);

  const total = paradas.length;
  return (
    <div className="carrossel" role="region" aria-roledescription="carrossel" aria-label={rotulo}>
      <ul className="oferta-grid oferta-carrossel" ref={trilho}>{children}</ul>
      {total > 1 && (
        <div className="carrossel-controles">
          <button type="button" className="carrossel-seta" aria-label="Ofertas anteriores" onClick={() => irPara(ativo - 1)}>‹</button>
          <div className="carrossel-pontos">
            {paradas.map((_, indice) => (
              <button key={indice} type="button" aria-label={`Ir para a posição ${indice + 1} de ${total}`}
                aria-current={indice === ativo ? 'true' : undefined}
                className={indice === ativo ? 'ativo' : undefined} onClick={() => irPara(indice)} />
            ))}
          </div>
          <button type="button" className="carrossel-seta" aria-label="Próximas ofertas" onClick={() => irPara(ativo + 1)}>›</button>
        </div>
      )}
    </div>
  );
}
