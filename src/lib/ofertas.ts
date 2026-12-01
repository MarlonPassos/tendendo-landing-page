// Lógica pura da vitrine: sem imports, para rodar também em `node --test`.

export type Loja = 'amazon' | 'mercado-livre' | 'shopee';
export type Categoria = 'casa' | 'tecnologia' | 'esporte';

export interface Oferta {
  id: string;
  loja: Loja;
  titulo: string;
  titulo_curto?: string;
  categoria: Categoria;
  imagem: string;
  link: string;
  preco?: number | null;
  preco_conferido_em?: string | null;
  nota?: number | null;
  avaliacoes?: number | null;
  conferido_em: string;
  destaque?: boolean;
}

export interface Curadoria {
  destaques_do_dia: string[];
  excluir: string[];
  colecoes: unknown[];
  /** Limites da vitrine vindos do LinkBoard (canal Site); a faixa de segurança abaixo vale sempre. */
  limites?: { max_idade_dias?: number; destaques_max?: number };
}

export const categorias: ReadonlyArray<{ slug: Categoria; nome: string }> = [
  { slug: 'casa', nome: 'Casa' },
  { slug: 'tecnologia', nome: 'Tecnologia' },
  { slug: 'esporte', nome: 'Esporte' },
];

export const nomesLoja: Record<Loja, string> = {
  amazon: 'Amazon',
  'mercado-livre': 'Mercado Livre',
  shopee: 'Shopee',
};

const DIA_MS = 24 * 60 * 60 * 1000;
export const MAX_IDADE_MS = 3 * DIA_MS;
export const MAX_DESTAQUES = 8;
const FAIXA_IDADE_DIAS: [number, number] = [1, 7];
const FAIXA_DESTAQUES: [number, number] = [1, 12];

function dentroDaFaixa(valor: unknown, padrao: number, [minimo, maximo]: [number, number]): number {
  if (typeof valor !== 'number' || !Number.isFinite(valor)) return padrao;
  return Math.min(Math.max(Math.trunc(valor), minimo), maximo);
}

/** Idade máxima e quantidade de destaques: valores do LinkBoard (em curadoria.limites) presos à faixa de segurança. */
export function limitesDaCuradoria(curadoria: Curadoria): { idadeMaxMs: number; destaquesMax: number } {
  const limites = curadoria.limites ?? {};
  return {
    idadeMaxMs: dentroDaFaixa(limites.max_idade_dias, MAX_IDADE_MS / DIA_MS, FAIXA_IDADE_DIAS) * DIA_MS,
    destaquesMax: dentroDaFaixa(limites.destaques_max, MAX_DESTAQUES, FAIXA_DESTAQUES),
  };
}

/** Data do build. `OFERTAS_DATA_BUILD` (ISO 8601) permite fixá-la em testes. */
export function dataDoBuild(env: Record<string, string | undefined> = process.env): Date {
  const fixa = env.OFERTAS_DATA_BUILD;
  if (fixa) {
    const data = new Date(fixa);
    if (!Number.isNaN(data.getTime())) return data;
  }
  return new Date();
}

function recente(iso: string | null | undefined, agora: Date, idadeMaxMs: number = MAX_IDADE_MS): boolean {
  if (!iso) return false;
  const tempo = new Date(iso).getTime();
  return !Number.isNaN(tempo) && agora.getTime() - tempo <= idadeMaxMs;
}

/** Remove ofertas excluídas, de categoria desconhecida ou sem conferência dentro da idade máxima (3 dias por padrão). */
export function ofertasVisiveis(ofertas: Oferta[], curadoria: Curadoria, agora: Date): Oferta[] {
  const excluidas = new Set(curadoria.excluir);
  const validas = new Set<string>(categorias.map(categoria => categoria.slug));
  const { idadeMaxMs } = limitesDaCuradoria(curadoria);
  return ofertas.filter(oferta =>
    !excluidas.has(oferta.id) && validas.has(oferta.categoria) && recente(oferta.conferido_em, agora, idadeMaxMs));
}

/** Destaques do dia, na ordem definida na curadoria, apenas entre as ofertas visíveis. */
export function destaquesDoDia(visiveis: Oferta[], curadoria: Curadoria): Oferta[] {
  const porId = new Map(visiveis.map(oferta => [oferta.id, oferta]));
  const vistos = new Set<string>();
  const resultado: Oferta[] = [];
  for (const id of curadoria.destaques_do_dia) {
    const oferta = porId.get(id);
    if (oferta && !vistos.has(id)) {
      vistos.add(id);
      resultado.push(oferta);
    }
  }
  return resultado.slice(0, limitesDaCuradoria(curadoria).destaquesMax);
}

/** Dentro de uma categoria, destaques primeiro (na ordem da curadoria) e depois a ordem do arquivo. */
export function ofertasDaCategoria(visiveis: Oferta[], curadoria: Curadoria, categoria: Categoria): Oferta[] {
  const posicao = new Map<string, number>();
  curadoria.destaques_do_dia.forEach((id, indice) => { if (!posicao.has(id)) posicao.set(id, indice); });
  const daCategoria = visiveis.filter(oferta => oferta.categoria === categoria);
  const destaques = daCategoria
    .filter(oferta => posicao.has(oferta.id))
    .sort((a, b) => (posicao.get(a.id) ?? 0) - (posicao.get(b.id) ?? 0));
  return [...destaques, ...daCategoria.filter(oferta => !posicao.has(oferta.id))];
}

/** "DD/MM às HH:MM" no fuso de Brasília. */
export function formatarConferido(iso: string): string {
  const partes = new Intl.DateTimeFormat('pt-BR', {
    timeZone: 'America/Sao_Paulo', day: '2-digit', month: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(iso));
  const campo = (tipo: string) => partes.find(parte => parte.type === tipo)?.value ?? '';
  return `${campo('day')}/${campo('month')} às ${campo('hour')}:${campo('minute')}`;
}

/** Preço só para lojas que não são a Amazon, com preço e conferência recente. */
export function precoExibivel(oferta: Oferta, agora: Date): { valor: string; conferidoEm: string } | null {
  if (oferta.loja === 'amazon') return null;
  if (typeof oferta.preco !== 'number' || !Number.isFinite(oferta.preco)) return null;
  if (!recente(oferta.preco_conferido_em, agora)) return null;
  return {
    valor: oferta.preco.toLocaleString('pt-BR', { style: 'currency', currency: 'BRL' }),
    conferidoEm: formatarConferido(oferta.preco_conferido_em as string),
  };
}

export function tituloDaOferta(oferta: Oferta): string {
  return oferta.titulo_curto || oferta.titulo;
}
