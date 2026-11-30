import { Mail } from 'lucide-react';
import type { ReactNode } from 'react';
import { amazonDisclosure, legalLinks, site } from '../data/site';
import { BackToGroups } from './BackToGroups';

function Logo() {
  /* The authorized raster is already sized and compressed for static serving. */
  /* eslint-disable-next-line @next/next/no-img-element */
  return <img className="logo" src="/assets/marca.webp" alt="Tendendo.com" width="700" height="225" />;
}

export function Header({ home = false }: { home?: boolean }) {
  const prefix = home ? '' : '/';
  return (
    <header className="header">
      <div className="wrap header-inner">
        <a href="/" className="brand"><Logo /></a>
        <nav aria-label="Navegação principal">
          <a href={`${prefix}#grupos`}>Grupos</a>
          <a href="/ofertas/">Ofertas</a>
          <a href={`${prefix}#sobre`}>Sobre</a>
        </nav>
        <a href={`${prefix}#grupos`} className="button header-cta">Explorar grupos</a>
      </div>
    </header>
  );
}

const exploreLinks = [
  ['/#grupos', 'Grupos de ofertas'],
  ['/ofertas/', 'Ofertas'],
  ['/#sobre', 'Sobre o Tendendo'],
] as const;

function FooterNav({ title, links, className }: {
  title: string;
  links: ReadonlyArray<readonly [string, string]>;
  className: string;
}) {
  return (
    <nav aria-label={title} className={className}>
      <h2>{title}</h2>
      <ul>
        {links.map(([href, label]) => <li key={href}><a href={href}>{label}</a></li>)}
      </ul>
    </nav>
  );
}

function FacebookLink({ children, iconOnly }: { children: ReactNode; iconOnly?: boolean }) {
  return (
    <a href={site.facebook} target="_blank" rel="noopener noreferrer"
      className={iconOnly ? 'footer-social' : undefined}
      aria-label={iconOnly ? 'Tendendo no Facebook (abre em nova aba)' : undefined}>
      {children}
      {!iconOnly && <span className="sr-only"> (abre em nova aba)</span>}
    </a>
  );
}

function PinterestLink({ children, iconOnly }: { children: ReactNode; iconOnly?: boolean }) {
  return (
    <a href={site.pinterest} target="_blank" rel="noopener noreferrer"
      className={iconOnly ? 'footer-social' : undefined}
      aria-label={iconOnly ? 'Tendendo no Pinterest (abre em nova aba)' : undefined}>
      {children}
      {!iconOnly && <span className="sr-only"> (abre em nova aba)</span>}
    </a>
  );
}

export function Footer() {
  return (
    <footer className="footer" id="rodape">
      <div className="wrap">
        <div className="footer-inner">
          <div className="footer-brand">
            <a href="/" className="brand"><Logo /></a>
            <p>Tendências, tecnologia, novidades e ofertas.</p>
            <a href={site.url.href}>{site.url.hostname}</a>
            <div className="footer-socials">
              <FacebookLink iconOnly>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                  <path d="M14 22v-9h3l.5-3H14V8c0-1 .3-2 2-2h2V3.3C17.5 3.1 16.5 3 15.4 3 12.6 3 11 4.7 11 7.7V10H8v3h3v9z" />
                </svg>
              </FacebookLink>
              <PinterestLink iconOnly>
                <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
                  <circle cx="12" cy="12" r="9" />
                  <path d="M10.5 20.5 12 13.5m0 0c-1.5-.2-2.5-1.3-2.5-2.8 0-1.8 1.3-3.2 3-3.2 1.6 0 2.7 1.1 2.7 2.6 0 1.8-1 3.1-2.3 3.1-.7 0-1.2-.5-1.2-1" />
                </svg>
              </PinterestLink>
            </div>
          </div>
          <FooterNav className="footer-explore" title="Explore" links={exploreLinks} />
          <FooterNav className="footer-legal" title="Informações" links={Object.entries(legalLinks).map(([slug, label]) => [`/${slug}/`, label])} />
          <div className="footer-contact">
            <h2>Contato</h2>
            <ul>
              <li>
                <a href={`mailto:${site.email}`} className="footer-email" aria-label={`Enviar e-mail para ${site.email}`}>
                  <Mail size={17} aria-hidden="true" /><span>{site.email}</span>
                </a>
              </li>
              <li><FacebookLink>Tendendo no Facebook</FacebookLink></li>
              <li><PinterestLink>Tendendo no Pinterest</PinterestLink></li>
            </ul>
          </div>
        </div>
        <div className="footer-back"><BackToGroups /></div>
        <div className="footer-bottom">
          <p>© 2026 Tendendo.com<span className="footer-desktop-copy">. Todos os direitos reservados.</span></p>
          <p>
            <span className="footer-desktop-copy">Podemos receber comissão por compras feitas por links de afiliados.</span>
            <span className="footer-mobile-copy">Podemos receber comissões por links de afiliados.</span>
          </p>
          <p className="footer-disclosure">{amazonDisclosure}</p>
        </div>
      </div>
    </footer>
  );
}
