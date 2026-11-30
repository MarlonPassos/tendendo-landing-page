import { affiliate, amazonProgramDisclosure } from '../data/site';
import { formatarConferido, nomesLoja, precoExibivel, tituloDaOferta, type Oferta } from '../lib/ofertas';

export function OfertaCard({ oferta, agora, prioridade = false }: { oferta: Oferta; agora: Date; prioridade?: boolean }) {
  const titulo = tituloDaOferta(oferta);
  const amazon = oferta.loja === 'amazon';
  const preco = precoExibivel(oferta, agora);
  const nota = typeof oferta.nota === 'number' ? oferta.nota : null;
  const avaliacoes = typeof oferta.avaliacoes === 'number' ? oferta.avaliacoes : null;
  return (
    <li className="oferta-card" data-oferta-id={oferta.id}>
      <div className="oferta-foto">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={oferta.imagem} width="400" height="300" loading={prioridade ? 'eager' : 'lazy'}
          alt={`${titulo}, oferta ${amazon ? 'da' : 'do'} ${nomesLoja[oferta.loja]}`} />
      </div>
      <div className="oferta-corpo">
        <p className="oferta-loja">{nomesLoja[oferta.loja]}</p>
        <h3>{titulo}</h3>
        {nota !== null && (
          <p className="oferta-nota">
            <span aria-hidden="true">★</span>{` Nota ${nota.toLocaleString('pt-BR')}${avaliacoes !== null ? ` (${avaliacoes.toLocaleString('pt-BR')} avaliações)` : ''}`}
          </p>
        )}
        {preco ? (
          <p className="oferta-preco"><strong>{preco.valor}</strong> <span>{`preço conferido em ${preco.conferidoEm}`}</span></p>
        ) : amazon ? (
          <p className="oferta-preco">Veja o preço atualizado na loja.</p>
        ) : null}
        <p className="oferta-selo">{`Conferido em ${formatarConferido(oferta.conferido_em)}`}</p>
        <a className="button primary" href={oferta.link} target="_blank" rel="sponsored noopener noreferrer"
          data-offer-id={oferta.id} data-offer-store={oferta.loja}>
          Ver na loja<span className="sr-only"> {titulo} ({nomesLoja[oferta.loja]}, abre em nova aba)</span>
        </a>
        <p className="oferta-aviso">{amazon ? amazonProgramDisclosure : affiliate}</p>
      </div>
    </li>
  );
}
