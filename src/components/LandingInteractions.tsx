'use client';

import { useEffect, useRef, useState } from 'react';
import { emitAnalytics, eventAttribution, readCampaign, type AnalyticsEvent } from '../data/analytics';
import { Icon } from './Icon';
import { grantMetaConsent, metaPixelId, revokeMetaConsent, trackMeta } from './MetaPixel';

const preferenceKey = 'tendendo:marketing-consent:v1';

function readPreference() {
  try { return localStorage.getItem(preferenceKey); }
  catch { return null; }
}

export function LandingInteractions({ hasGroups, dockHref = '#grupos', showPreferences = true }: {
  hasGroups: boolean;
  /** Destino do botão fixo; fora da home use '/#grupos'. */
  dockHref?: string;
  /** A seção de preferências fica só na home; o aviso de cookies aparece em todas as páginas. */
  showPreferences?: boolean;
}) {
  const dock = useRef<HTMLDivElement>(null);
  const pageViewed = useRef(false);
  const metaPageViewed = useRef(false);
  const consent = useRef(false);
  const [preference, setPreference] = useState<string | null>(null);
  const [privacySignal, setPrivacySignal] = useState(false);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    const query = new URLSearchParams(location.search);
    const attribution = eventAttribution(readCampaign(location.search));
    const category = query.get('grupo');
    const cards = Array.from(document.querySelectorAll<HTMLElement>('[data-category]'));
    const selected = category && cards.find(card => card.dataset.category === category || card.dataset.group === category);
    if (selected) selected.dataset.campaignSelected = 'true';
    if (selected && !location.hash) {
      selected.focus({ preventScroll: true });
      selected.scrollIntoView({ behavior: 'instant', block: 'start' });
    }

    // Na home, o dock aparece depois que a pessoa passa da grade de grupos. Sem a grade (vitrine), fica sempre visível.
    const currentDock = dock.current;
    const groupList = document.querySelector('[data-dock-after]');
    let frame = 0;
    function updateDock() {
      frame = 0;
      if (currentDock) currentDock.hidden = groupList ? groupList.getBoundingClientRect().bottom > 0 : false;
    }
    function scheduleDock() {
      if (!frame) frame = requestAnimationFrame(updateDock);
    }
    updateDock();
    window.addEventListener('scroll', scheduleDock, { passive: true });
    window.addEventListener('resize', scheduleDock);

    function publish(event: AnalyticsEvent) {
      const enriched = { ...event, ...attribution };
      emitAnalytics(enriched);
      if (consent.current && event.name !== 'page_view') trackMeta(enriched);
    }

    const navigatorPrivacy = navigator as Navigator & { globalPrivacyControl?: boolean };
    const optedOut = navigatorPrivacy.globalPrivacyControl === true || navigator.doNotTrack === '1';

    function applyPreference(value: string | null) {
      setPreference(value);
      const allowed = !!metaPixelId && !optedOut && value === 'granted';
      if (allowed === consent.current) return;
      consent.current = allowed;
      if (!allowed) {
        revokeMetaConsent();
      } else {
        grantMetaConsent();
        if (!metaPageViewed.current) {
          metaPageViewed.current = true;
          trackMeta({ name: 'page_view', ...attribution });
        }
      }
    }

    function handlePreference(event: Event) {
      const value = (event as CustomEvent<string>).detail;
      applyPreference(value);
    }

    function handleStorage(event: StorageEvent) {
      if (event.key === preferenceKey || event.key === null) applyPreference(readPreference());
    }

    function handleClick(event: MouseEvent) {
      if (event.defaultPrevented || !(event.target instanceof Element)) return;
      if (event.type === 'auxclick' && event.button !== 1) return;
      const link = event.target.closest<HTMLAnchorElement>('a');
      const id = link?.dataset.groupId;
      const name = link?.dataset.groupName;
      const action = link?.dataset.analytics;
      if (id && name) publish({ name: 'group_click', group_id: id, group_name: name });
      const offerId = link?.dataset.offerId;
      if (offerId) publish({ name: 'offer_click', offer_id: offerId, store: link?.dataset.offerStore ?? '' });
      if (action === 'hero_cta_click' || action === 'final_cta_click' || action === 'dock_cta_click' || action === 'hero_radar_click') publish({ name: action });
    }

    const loadPreference = metaPixelId ? window.setTimeout(() => {
      setPrivacySignal(optedOut);
      setLoaded(true);
      applyPreference(readPreference());
    }, 0) : undefined;
    if (!pageViewed.current) {
      pageViewed.current = true;
      publish({ name: 'page_view' });
    }

    document.addEventListener('click', handleClick);
    document.addEventListener('auxclick', handleClick);
    window.addEventListener('storage', handleStorage);
    window.addEventListener(preferenceKey, handlePreference);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', scheduleDock);
      window.removeEventListener('resize', scheduleDock);
      window.clearTimeout(loadPreference);
      document.removeEventListener('click', handleClick);
      document.removeEventListener('auxclick', handleClick);
      window.removeEventListener('storage', handleStorage);
      window.removeEventListener(preferenceKey, handlePreference);
    };
  }, []);

  function choose(value: 'granted' | 'denied') {
    try { localStorage.setItem(preferenceKey, value); }
    catch { /* The preference still applies to this page. */ }
    window.dispatchEvent(new CustomEvent(preferenceKey, { detail: value }));
  }

  return (
    <>
      {metaPixelId && loaded && !privacySignal && preference === null && (
        <div className="consent-banner" role="region" aria-label="Preferências de privacidade">
          <p>Posso usar cookies da Meta para medir o desempenho dos nossos anúncios? É opcional. <a href="/politica-de-privacidade/">Saiba mais</a></p>
          <div className="consent-actions">
            <button className="button secondary" type="button" onClick={() => choose('denied')}>Recusar</button>
            <button className="button primary" type="button" onClick={() => choose('granted')}>Aceitar</button>
          </div>
        </div>
      )}
      {metaPixelId && showPreferences && (
        <section className="wrap tracking-preferences" id="preferencias-de-privacidade" aria-labelledby="tracking-title">
          <h2 id="tracking-title">Preferências de privacidade</h2>
          <p>A medição de campanhas com a Meta é opcional. Você pode alterar sua escolha aqui a qualquer momento.</p>
          {privacySignal ? <p>Seu navegador indica que você prefere desativar o rastreamento.</p> : (
            <>
              <div className="actions">
                <button className="button secondary" type="button" onClick={() => choose('denied')}>Recusar medição</button>
                <button className="button secondary" type="button" onClick={() => choose('granted')}>Permitir medição</button>
              </div>
              <p role="status">{preference === 'granted' ? 'Medição permitida.' : preference === 'denied' ? 'Medição recusada.' : 'Medição desativada.'}</p>
            </>
          )}
        </section>
      )}
      {hasGroups && (
        <div className="mobile-dock" ref={dock} hidden>
          <a className="button whatsapp dock-button" href={dockHref} data-analytics="dock_cta_click" onClick={() => document.getElementById('grupos')?.focus({ preventScroll: true })}>
            <Icon name="whatsapp" /><span>Ver grupos grátis</span>{dockHref.startsWith('#') && <Icon name="arrowUp" />}
          </a>
        </div>
      )}
    </>
  );
}
