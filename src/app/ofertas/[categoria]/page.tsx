import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { Header } from '../../../components/Shell';
import { GrupoWhatsapp } from '../../../components/GrupoWhatsapp';
import { LandingInteractions } from '../../../components/LandingInteractions';
import { OfertaCard } from '../../../components/OfertaCard';
import { carregarVitrine } from '../../../data/ofertas';
import { affiliate, amazonProgramDisclosure } from '../../../data/site';
import { categorias, type Categoria } from '../../../lib/ofertas';

type Props = { params: Promise<{ categoria: string }> };

function acharCategoria(slug: string) {
  const categoria = categorias.find(item => item.slug === slug);
  if (!categoria) notFound();
  return categoria;
}

export function generateStaticParams() {
  return categorias.map(({ slug }) => ({ categoria: slug }));
}

export const dynamicParams = false;

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const { nome, slug } = acharCategoria((await params).categoria);
  return {
    title: `Ofertas de ${nome.toLowerCase()}`,
    description: `Ofertas de ${nome.toLowerCase()} conferidas recentemente. Veja na loja e aproveite.`,
    alternates: { canonical: `/ofertas/${slug}/` },
  };
}

export default async function OfertasDaCategoria({ params }: Props) {
  const { nome, slug } = acharCategoria((await params).categoria);
  const vitrine = carregarVitrine();
  const ofertas = vitrine.porCategoria(slug as Categoria);
  return (
    <>
      <Header />
      <main id="conteudo" className="wrap section ofertas">
        <a href="/ofertas/">Todas as ofertas</a>
        <h1>Ofertas de {nome.toLowerCase()}</h1>
        <aside className="oferta-divulgacao" aria-label="Divulgação de afiliados">
          <p>{affiliate}</p>
          {ofertas.some(oferta => oferta.loja === 'amazon') && <p>{amazonProgramDisclosure}</p>}
        </aside>
        {ofertas.length === 0 ? (
          <p className="oferta-vazio" data-vitrine="vazia">{`Estamos preparando as ofertas de ${nome.toLowerCase()}... Enquanto isso, receba as novidades no grupo do WhatsApp.`}</p>
        ) : (
          <ul className="oferta-grid">
            {ofertas.map((oferta, indice) => <OfertaCard key={oferta.id} oferta={oferta} agora={vitrine.agora} prioridade={indice === 0} />)}
          </ul>
        )}
        <GrupoWhatsapp categoria={slug as Categoria} nome={nome} />
      </main>
      <LandingInteractions hasGroups dockHref="/#grupos" showPreferences={false} />
    </>
  );
}
