'use client';

import { Children, useEffect, useRef, useState, type ReactNode } from 'react';

const INTERVALO_MS = 4500;
const PAUSA_APOS_TOQUE_MS = 8000;

/** Rola o trilho até o cartão `indice` (com volta ao início). O trilho é `position: relative`. */
function rolarPara(container: HTMLElement | null, indice: number) {
  if (!container) return;
  const lista = Array.from(container.children) as HTMLElement[];
  const alvo = lista[(indice + lista.length) % lista.length];
  if (!alvo) return;
  container.scrollTo({ left: alvo.offsetLeft - parseFloat(getComputedStyle(container).paddingLeft), behavior: 'smooth' });
}

/**
 * Carrossel das ofertas: avança sozinho, pausa quando a pessoa interage ou quando sai da tela,
 * e não anima para quem pediu menos movimento. Os cartões (children) são renderizados no servidor.
 */
export function OfertasCarrossel({ children, rotulo }: { children: ReactNode; rotulo: string }) {
  const trilho = useRef<HTMLUListElement>(null);
  const total = Children.count(children);
  const [ativo, setAtivo] = useState(0);
  const ativoRef = useRef(0);
  const pausadoAte = useRef(0);
  const visivel = useRef(false);

  function irPara(indice: number) {
    pausadoAte.current = Date.now() + PAUSA_APOS_TOQUE_MS;
    rolarPara(trilho.current, indice);
  }

  useEffect(() => {
    const container = trilho.current;
    if (!container) return;

    let quadro = 0;
    function atualizarAtivo() {
      quadro = 0;
      const lista = Array.from(container!.children) as HTMLElement[];
      const inicio = container!.scrollLeft + parseFloat(getComputedStyle(container!).paddingLeft);
      let melhor = 0;
      lista.forEach((cartao, indice) => {
        if (Math.abs(cartao.offsetLeft - inicio) < Math.abs(lista[melhor].offsetLeft - inicio)) melhor = indice;
      });
      // No fim do trilho, o último cartão pode não alinhar à esquerda.
      if (container!.scrollLeft + container!.clientWidth >= container!.scrollWidth - 4) melhor = lista.length - 1;
      ativoRef.current = melhor;
      setAtivo(melhor);
    }
    function aoRolar() { if (!quadro) quadro = requestAnimationFrame(atualizarAtivo); }
    function pausar() { pausadoAte.current = Date.now() + PAUSA_APOS_TOQUE_MS; }

    container.addEventListener('scroll', aoRolar, { passive: true });
    container.addEventListener('pointerdown', pausar);
    container.addEventListener('focusin', pausar);
    container.addEventListener('mouseenter', pausar);

    const observador = new IntersectionObserver(([entrada]) => { visivel.current = entrada.isIntersecting; }, { threshold: .4 });
    observador.observe(container);

    const semMovimento = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const timer = semMovimento ? undefined : window.setInterval(() => {
      if (!visivel.current || document.hidden || Date.now() < pausadoAte.current) return;
      const noFim = container.scrollLeft + container.clientWidth >= container.scrollWidth - 4;
      rolarPara(container, noFim ? 0 : ativoRef.current + 1);
    }, INTERVALO_MS);

    return () => {
      container.removeEventListener('scroll', aoRolar);
      container.removeEventListener('pointerdown', pausar);
      container.removeEventListener('focusin', pausar);
      container.removeEventListener('mouseenter', pausar);
      observador.disconnect();
      window.clearInterval(timer);
      cancelAnimationFrame(quadro);
    };
  }, []);

  return (
    <div className="carrossel" role="region" aria-roledescription="carrossel" aria-label={rotulo}>
      <ul className="oferta-grid oferta-carrossel" ref={trilho}>{children}</ul>
      {total > 1 && (
        <div className="carrossel-controles">
          <button type="button" className="carrossel-seta" aria-label="Oferta anterior" onClick={() => irPara(ativo - 1)}>‹</button>
          <div className="carrossel-pontos">
            {Array.from({ length: total }, (_, indice) => (
              <button key={indice} type="button" aria-label={`Ir para a oferta ${indice + 1} de ${total}`}
                aria-current={indice === ativo ? 'true' : undefined}
                className={indice === ativo ? 'ativo' : undefined} onClick={() => irPara(indice)} />
            ))}
          </div>
          <button type="button" className="carrossel-seta" aria-label="Próxima oferta" onClick={() => irPara(ativo + 1)}>›</button>
        </div>
      )}
    </div>
  );
}
