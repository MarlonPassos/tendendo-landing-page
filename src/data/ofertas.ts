import ofertasJson from './ofertas.json';
import curadoriaJson from './curadoria.json';
// Fixtures com Amazon e itens "[TESTE]": entram só no build de teste (OFERTAS_FIXTURES=1), nunca em produção.
import ofertasTeste from '../../tests/fixtures/ofertas.json';
import curadoriaTeste from '../../tests/fixtures/curadoria.json';
import { groups } from './groups';
import {
  dataDoBuild, destaquesDoDia, ofertasDaCategoria, ofertasVisiveis,
  type Categoria, type Curadoria, type Oferta,
} from '../lib/ofertas';

const usarFixtures = process.env.OFERTAS_FIXTURES === '1';
const ofertas = (usarFixtures ? ofertasTeste : ofertasJson) as Oferta[];
const curadoria = (usarFixtures ? curadoriaTeste : curadoriaJson) as Curadoria;

/** Ofertas já filtradas (excluídas e antigas ficam de fora), calculadas com a data do build. */
export function carregarVitrine() {
  const agora = dataDoBuild();
  const visiveis = ofertasVisiveis(ofertas, curadoria, agora);
  return {
    agora,
    destaques: destaquesDoDia(visiveis, curadoria),
    porCategoria: (categoria: Categoria) => ofertasDaCategoria(visiveis, curadoria, categoria),
    total: visiveis.length,
    temAmazon: visiveis.some(oferta => oferta.loja === 'amazon'),
  };
}

const grupoPorCategoria: Record<Categoria, string> = { casa: 'casa', tecnologia: 'tecnologia', esporte: 'esportes' };

/** Grupo do WhatsApp que corresponde à categoria da vitrine, se estiver ativo. */
export function grupoDaCategoria(categoria: Categoria) {
  return groups.find(group => group.enabled && group.category === grupoPorCategoria[categoria]);
}
