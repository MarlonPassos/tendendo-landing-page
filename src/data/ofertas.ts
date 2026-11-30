import ofertasJson from './ofertas.json';
import curadoriaJson from './curadoria.json';
import { groups } from './groups';
import {
  dataDoBuild, destaquesDoDia, ofertasDaCategoria, ofertasVisiveis,
  type Categoria, type Curadoria, type Oferta,
} from '../lib/ofertas';

const curadoria = curadoriaJson as Curadoria;

/** Ofertas já filtradas (excluídas e antigas ficam de fora), calculadas com a data do build. */
export function carregarVitrine() {
  const agora = dataDoBuild();
  const visiveis = ofertasVisiveis(ofertasJson as Oferta[], curadoria, agora);
  return {
    agora,
    destaques: destaquesDoDia(visiveis, curadoria),
    porCategoria: (categoria: Categoria) => ofertasDaCategoria(visiveis, curadoria, categoria),
    total: visiveis.length,
  };
}

const grupoPorCategoria: Record<Categoria, string> = { casa: 'casa', tecnologia: 'tecnologia', esporte: 'esportes' };

/** Grupo do WhatsApp que corresponde à categoria da vitrine, se estiver ativo. */
export function grupoDaCategoria(categoria: Categoria) {
  return groups.find(group => group.enabled && group.category === grupoPorCategoria[categoria]);
}
