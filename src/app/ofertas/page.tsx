import type { Metadata } from 'next';
import Link from 'next/link';
import { Header } from '../../components/Shell';
import { GrupoWhatsapp, GruposWhatsapp } from '../../components/GrupoWhatsapp';
import { LandingInteractions } from '../../components/LandingInteractions';
import { OfertaCard } from '../../components/OfertaCard';
import { carregarVitrine } from '../../data/ofertas';
import { affiliate, amazonProgramDisclosure } from '../../data/site';
import { categorias } from '../../lib/ofertas';

export const metadata: Metadata = {
  title: 'Ofertas',
  description: 'Ofertas selecionadas de casa, tecnologia e esporte, conferidas recentemente. Veja na loja e aproveite.',
  alternates: { canonical: '/ofertas/' },
};

export default function Ofertas() {
  const vitrine = carregarVitrine();
  return (
    <>
      <Header />
      <main id="conteudo" className="wrap section ofertas">
        <p className="eyebrow">Vitrine</p>
        <h1>Ofertas</h1>
        {vitrine.total > 0 && <p className="intro">Seleção conferida recentemente. Os preços podem mudar na loja.</p>}
        <aside className="oferta-divulgacao" aria-label="Divulgação de afiliados">
          <p>{affiliate}</p>
          {vitrine.temAmazon && <p>{amazonProgramDisclosure}</p>}
        </aside>
        {vitrine.total === 0 ? (
          <section className="oferta-vazio" data-vitrine="vazia" aria-labelledby="vazio-title">
            <h2 id="vazio-title">Estamos preparando as ofertas...</h2>
            <p>Enquanto isso, receba as melhores ofertas direto no WhatsApp. Os grupos são gratuitos e você sai quando quiser.</p>
            <GruposWhatsapp />
          </section>
        ) : (
          <>
            {vitrine.destaques.length > 0 && (
              <section aria-labelledby="destaques-title">
                <h2 id="destaques-title">Ofertas do dia</h2>
                <ul className="oferta-grid">
                  {vitrine.destaques.map((oferta, indice) => (
                    <OfertaCard key={oferta.id} oferta={oferta} agora={vitrine.agora} prioridade={indice === 0} />
                  ))}
                </ul>
              </section>
            )}
            {categorias.map(({ slug, nome }) => {
              const ofertas = vitrine.porCategoria(slug);
              if (ofertas.length === 0) return null;
              return (
                <section key={slug} aria-labelledby={`cat-${slug}`}>
                  <div className="oferta-cabecalho">
                    <h2 id={`cat-${slug}`}>{nome}</h2>
                    <Link href={`/ofertas/${slug}/`}>Ver todas de {nome.toLowerCase()}</Link>
                  </div>
                  <ul className="oferta-grid">
                    {ofertas.map(oferta => <OfertaCard key={oferta.id} oferta={oferta} agora={vitrine.agora} />)}
                  </ul>
                  <GrupoWhatsapp categoria={slug} nome={nome} />
                </section>
              );
            })}
          </>
        )}
      </main>
      <LandingInteractions hasGroups dockHref="/#grupos" showPreferences={false} />
    </>
  );
}
