import { groups } from '../data/groups';
import { grupoDaCategoria } from '../data/ofertas';
import type { Categoria } from '../lib/ofertas';
import { Icon } from './Icon';

/** Convite para o grupo do WhatsApp do mesmo tema, exibido junto das ofertas de uma categoria. */
export function GrupoWhatsapp({ categoria, nome }: { categoria: Categoria; nome: string }) {
  const grupo = grupoDaCategoria(categoria);
  if (!grupo) return null;
  return (
    <aside className="oferta-whats" aria-label={`Grupo ${grupo.name} no WhatsApp`}>
      <div>
        <p className="oferta-whats-titulo">{`Receba ofertas de ${nome.toLowerCase()} no WhatsApp`}</p>
        <p>{`Entre grátis no grupo ${grupo.name} e saia quando quiser.`}</p>
      </div>
      <a className="button whatsapp" href={grupo.inviteUrl} target="_blank" rel="noopener noreferrer"
        data-group-id={grupo.id} data-group-name={grupo.name}>
        <Icon name="whatsapp" />
        <span>Entrar no grupo<span className="sr-only"> {grupo.name} (WhatsApp, abre em nova aba)</span></span>
      </a>
    </aside>
  );
}

/** Todos os grupos ativos, em cartões compactos: usado quando a vitrine está vazia. */
export function GruposWhatsapp() {
  const ativos = groups.filter(group => group.enabled).sort((a, b) => a.order - b.order);
  return (
    <ul className="oferta-grupos">
      {ativos.map(grupo => (
        <li key={grupo.id} className="oferta-whats">
          <div>
            <p className="oferta-whats-titulo">{grupo.name}</p>
            <p>{grupo.description}</p>
          </div>
          <a className="button whatsapp" href={grupo.inviteUrl} target="_blank" rel="noopener noreferrer"
            data-group-id={grupo.id} data-group-name={grupo.name}>
            <Icon name="whatsapp" />
            <span>Entrar grátis<span className="sr-only"> em {grupo.name} (WhatsApp, abre em nova aba)</span></span>
          </a>
        </li>
      ))}
    </ul>
  );
}
