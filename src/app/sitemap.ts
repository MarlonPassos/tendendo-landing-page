import type { MetadataRoute } from 'next';
import { legalLinks, site } from '../data/site';
import { categorias } from '../lib/ofertas';

export const dynamic = 'force-static';

export default function sitemap(): MetadataRoute.Sitemap {
  return ['/', '/ofertas/', ...categorias.map(({ slug }) => `/ofertas/${slug}/`), ...Object.keys(legalLinks).map(slug => `/${slug}/`)]
    .map(path => ({ url: new URL(path, site.url).href }));
}
