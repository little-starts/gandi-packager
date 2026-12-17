import type {LoadingBrand, LoadingScreenSettings} from '@gandi-packager/core/runtime-helpers';
import type {UIComponent} from '@gandi-packager/core';
import {applyLoadingAppearance} from './host-appearance';

const LINK_ARROW_URI = 'data:image/svg+xml;base64,' + btoa(
  '<svg xmlns="http://www.w3.org/2000/svg" fill="none" width="40" height="40" viewBox="0 0 40 40">' +
  '<path d="M26.78 33H9.22C6.89 33 5 31.11 5 28.78V11.22C5 8.89 6.89 7 9.22 7H21.05C21.68 7 22.19 7.51 22.19 8.14C22.19 8.77 21.68 9.28 21.05 9.28H9.22C8.15 9.28 7.28 10.15 7.28 11.22V28.78C7.28 29.85 8.15 30.72 9.22 30.72H26.78C27.85 30.72 28.72 29.85 28.72 28.78V19.64C28.72 19.01 29.23 18.5 29.86 18.5C30.49 18.5 31 19.01 31 19.64V28.78C31 31.11 29.11 33 26.78 33Z" fill="#D8E3E4"/>' +
  '<path d="M16.13 28C15.51 28 15 27.5 15 26.89V25.46C15 18.59 20.7 13 27.7 13H33.87C34.49 13 35 13.5 35 14.11C35 14.72 34.49 15.21 33.87 15.21H27.7C21.94 15.21 17.26 19.81 17.26 25.46V26.89C17.26 27.5 16.75 28 16.13 28Z" fill="#D8E3E4"/>' +
  '<path d="M33.92 15C33.66 15 33.41 14.9 33.2 14.7L27.36 9.06C26.92 8.63 26.88 7.88 27.27 7.4C27.67 6.91 28.35 6.86 28.8 7.3L34.64 12.94C35.08 13.38 35.12 14.12 34.73 14.6C34.52 14.87 34.22 15 33.92 15Z" fill="#D8E3E4"/>' +
  '</svg>'
);

/** A cover never shares an origin, a port, focus, or DOM with the trusted host. */
export function loadingCoverDocument(cover: LoadingScreenSettings['placeholders'][number]): string {
  const policy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data: blob:; font-src data:; media-src data: blob:; connect-src 'none'; frame-src 'none'; object-src 'none'; base-uri 'none'; form-action 'none'";
  const head = `<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${policy}"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent}img{display:block;width:100%;height:100%;object-fit:cover}</style>`;
  // Images have already passed the strict data-URL validator. HTML stays in srcdoc.
  return head + (typeof cover === 'string' ? `<img alt="" src="${cover}">` : cover.content);
}

export function nextLoadingTip(index: number, length: number, mode: LoadingScreenSettings['tipMode'], random = Math.random): number {
  if (length < 2 || mode === 'random-fixed') return index;
  if (mode === 'cycle') return (index + 1) % length;
  return (index + 1 + Math.floor(random() * (length - 1))) % length;
}

/** Keep the loading surface stable while a native dialog owns input. */
export function loadingScreenFinished(state: string, inputLocked: boolean): boolean {
  return state === 'error' || (!inputLocked && (state === 'playing' || state === 'paused'));
}

export function createLoadingScreen(
  settings: LoadingScreenSettings,
  title: string,
  introComplete: () => void,
  appearance?: UIComponent,
  brand?: LoadingBrand,
  options?: {deferred?: boolean; onLoadStart?: () => void}
) {
  const deferred = options?.deferred === true;
  const hasPlaceholders = settings.placeholders.length > 0;
  const isUnity = settings.intro === 'unity';
  // No intro: show the loading page as it looks after the intro, and start loading at once.
  const noIntro = settings.intro === 'none';
  const node = document.createElement('div');
  node.className = `host-loading intro-${settings.intro}`;
  node.dataset.introMode = noIntro && hasPlaceholders ? '2' : '1';
  node.dataset.introStarted = deferred && !noIntro ? 'false' : 'true';
  node.dataset.loadImmediately = String(settings.loadImmediately === true);
  node.dataset.hasPlaceholders = String(hasPlaceholders);
  if (!settings.showProgress) node.dataset.hideProgress = 'true';

  // Keep [background, intro, footer] as children[0..2] for appearance & unit-test contracts.
  const background = document.createElement('div');
  background.className = 'loading-background';
  const intro = document.createElement('div');
  intro.className = 'loading-intro';

  let mark: HTMLElement;
  let heading: HTMLElement;
  if (isUnity && brand && (brand.unityLogo || brand.poweredBy || brand.name)) {
    const splash = document.createElement('div');
    splash.className = 'loading-unity-splash';
    if (brand.unityLogo) {
      const img = document.createElement('img');
      img.className = 'loading-unity-logo';
      img.setAttribute('src', brand.unityLogo);
      img.setAttribute('alt', '');
      mark = img;
    } else {
      mark = document.createElement('div');
      mark.className = 'loading-mark';
      mark.setAttribute('aria-hidden', 'true');
    }
    const copy = document.createElement('div');
    copy.className = 'loading-unity-copy';
    const eyebrow = document.createElement('span');
    eyebrow.textContent = brand.poweredBy || 'POWERED BY';
    heading = document.createElement('strong');
    heading.textContent = brand.name || title;
    copy.append(eyebrow, heading);
    splash.append(mark, copy);
    intro.append(splash);
  } else if (!isUnity && brand && (brand.logo || brand.logoText)) {
    const hero = document.createElement('div');
    hero.className = 'loading-hero';
    const heroInner = document.createElement('div');
    heroInner.className = 'loading-hero-inner';
    if (brand.logo) {
      const img = document.createElement('img');
      img.className = 'loading-brand-logo';
      img.setAttribute('src', brand.logo);
      img.setAttribute('alt', brand.linkLabel || brand.name || '');
      mark = img;
    } else {
      mark = document.createElement('div');
      mark.className = 'loading-mark';
      mark.setAttribute('aria-hidden', 'true');
    }
    const copy = document.createElement('div');
    copy.className = 'loading-brand-copy';
    if (brand.logoText) {
      const wordmark = document.createElement('img');
      wordmark.className = 'loading-brand-wordmark';
      wordmark.setAttribute('src', brand.logoText);
      wordmark.setAttribute('alt', brand.name || title);
      heading = wordmark;
    } else {
      heading = document.createElement('strong');
      heading.textContent = brand.name || title;
    }
    copy.append(heading);
    if (brand.linkUrl && brand.linkLabel) {
      const linkRow = document.createElement('div');
      linkRow.className = 'loading-brand-link';
      const anchor = document.createElement('a');
      anchor.setAttribute('href', brand.linkUrl);
      anchor.setAttribute('target', '_blank');
      anchor.setAttribute('rel', 'noopener noreferrer');
      anchor.textContent = brand.linkLabel;
      const arrow = document.createElement('img');
      arrow.className = 'loading-link-arrow';
      arrow.setAttribute('src', LINK_ARROW_URI);
      arrow.setAttribute('alt', '');
      arrow.setAttribute('aria-hidden', 'true');
      linkRow.append(anchor, arrow);
      copy.append(linkRow);
    }
    heroInner.append(mark, copy);
    hero.append(heroInner);
    intro.append(hero);
  } else {
    mark = document.createElement('div');
    mark.className = 'loading-mark';
    mark.setAttribute('aria-hidden', 'true');
    heading = document.createElement('strong');
    heading.textContent = title;
    intro.append(mark, heading);
  }

  const footer = document.createElement('div');
  footer.className = 'loading-footer';
  const tip = document.createElement('div');
  tip.className = 'loading-tip';
  tip.setAttribute('role', 'status');
  tip.setAttribute('aria-live', 'polite');
  const progress = document.createElement('progress');
  progress.className = 'loading-progress-native';
  progress.max = 1;
  progress.setAttribute('aria-label', 'Project loading');
  progress.hidden = !settings.showProgress;

  const percent = document.createElement('div');
  percent.className = 'loading-percent';
  percent.setAttribute('aria-hidden', 'true');
  percent.textContent = '0%';
  percent.hidden = !settings.showProgress;

  const barTrack = document.createElement('div');
  barTrack.className = 'loading-container';
  barTrack.setAttribute('role', 'progressbar');
  barTrack.setAttribute('aria-valuemin', '0');
  barTrack.setAttribute('aria-valuemax', '100');
  barTrack.setAttribute('aria-valuenow', '0');
  barTrack.hidden = !settings.showProgress;
  const barFill = document.createElement('div');
  barFill.className = 'loading-progress';
  if (barFill.style) barFill.style.width = '0%';
  barTrack.append(barFill);

  footer.append(tip, progress, percent, barTrack);
  node.append(background, intro, footer);

  let orbiter: HTMLElement | undefined;
  if (!isUnity && !noIntro) {
    const bgOverlay = document.createElement('div');
    bgOverlay.className = 'loading-bg-overlay';
    orbiter = document.createElement('div');
    orbiter.className = 'loading-orbiter';
    const blue = document.createElement('div');
    blue.className = 'loading-light-circle blue';
    const yellow = document.createElement('div');
    yellow.className = 'loading-light-circle yellow second';
    orbiter.append(blue, yellow);
    const vignette = document.createElement('div');
    vignette.className = 'loading-vignette';
    node.append(bgOverlay, orbiter, vignette);
  }

  if (appearance?.parts) {
    applyLoadingAppearance(appearance, {
      background: node,
      intro,
      mark,
      title: heading,
      footer,
      tip,
      progress: barFill
    });
  }

  let tipIndex = settings.tipMode === 'cycle' ? 0 : Math.floor(Math.random() * settings.tips.length);
  let coverIndex = 0, closed = false;
  let introStarted = !deferred || noIntro;
  let introHeld = false;
  let projectLoaded = false;
  let unityExitStarted = false;
  let introFinished = false;
  let loadStarted = false;
  let coverTimer: ReturnType<typeof setInterval> | undefined;
  let introTimer: ReturnType<typeof setTimeout> | undefined;
  let exitTimer: ReturnType<typeof setTimeout> | undefined;
  let orbiterTimer: ReturnType<typeof setTimeout> | undefined;
  const triggerLoadStart = () => {
    if (closed || loadStarted) return;
    loadStarted = true;
    options?.onLoadStart?.();
  };
  const updateTip = () => {tip.textContent = settings.tips[tipIndex] || '';};
  updateTip();

  const reducedMotion = () => {
    try {return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;}
    catch {return false;}
  };

  const showCover = () => {
    const cover = settings.placeholders[coverIndex];
    if (cover === undefined) return;
    const frame = document.createElement('iframe');
    frame.className = 'loading-cover';
    frame.title = 'Loading cover';
    frame.setAttribute('sandbox', 'allow-scripts');
    frame.setAttribute('aria-hidden', 'true');
    frame.setAttribute('allow', "autoplay 'none'; camera 'none'; microphone 'none'; display-capture 'none'; fullscreen 'none'");
    frame.tabIndex = -1;
    frame.inert = true;
    frame.referrerPolicy = 'no-referrer';
    frame.srcdoc = loadingCoverDocument(cover);
    background.replaceChildren(frame);
    node.dataset.coverIndex = String(coverIndex);
    node.dataset.coverVisible = 'true';
  };

  const startCoverRotation = () => {
    showCover();
    if (!closed && settings.placeholders.length > 1 && !coverTimer) {
      coverTimer = setInterval(() => {
        if (!closed) {
          coverIndex = (coverIndex + 1) % settings.placeholders.length;
          showCover();
        }
      }, 2000);
    }
  };

  const finishIntro = () => {
    if (closed || introFinished) return;
    introFinished = true;
    node.dataset.introComplete = 'true';
    introComplete();
  };

  const beginUnityExit = () => {
    if (closed || unityExitStarted) return;
    unityExitStarted = true;
    node.dataset.unityPhase = 'out';
    if (projectLoaded) footer.dataset.complete = 'true';
    const exitDelay = reducedMotion() ? 0 : 800;
    exitTimer = setTimeout(() => {
      if (closed) return;
      if (hasPlaceholders) startCoverRotation();
      triggerLoadStart();
      finishIntro();
    }, exitDelay);
  };

  const scheduleIntro = () => {
    if (closed || introTimer) return;
    introTimer = setTimeout(() => {
      if (closed) return;
      introHeld = true;
      if (isUnity) {
        if (!deferred) {
          if (hasPlaceholders) {
            node.dataset.unityPhase = 'out';
            startCoverRotation();
          }
          triggerLoadStart();
          finishIntro();
        } else if (hasPlaceholders || projectLoaded) {
          beginUnityExit();
        } else {
          // Without covers, start loading now while logo stays visible; exit once loaded.
          triggerLoadStart();
        }
        return;
      }
      if (hasPlaceholders) {
        node.dataset.introMode = '2';
        if (orbiter) {
          orbiterTimer = setTimeout(() => {
            if (!closed && orbiter) orbiter.hidden = true;
          }, 900);
        }
        startCoverRotation();
      }
      triggerLoadStart();
      finishIntro();
    }, isUnity ? 1600 : 1200);
  };

  let timer: ReturnType<typeof setInterval> | undefined = setInterval(() => {
    if (closed) return;
    tipIndex = nextLoadingTip(tipIndex, settings.tips.length, settings.tipMode);
    updateTip();
  }, 2000);

  if (settings.loadImmediately) triggerLoadStart();
  if (noIntro) {
    introHeld = true;
    if (hasPlaceholders) startCoverRotation();
    triggerLoadStart();
    // Finish after construction so the caller's state is set up before the callback runs.
    queueMicrotask(finishIntro);
  } else if (introStarted) scheduleIntro();

  let maxRatio = 0;

  return {
    node,
    active() {return !closed;},
    startIntro() {
      if (closed || introStarted) return;
      introStarted = true;
      node.dataset.introStarted = 'true';
      scheduleIntro();
    },
    notifyLoaded() {
      if (closed) return;
      projectLoaded = true;
      if (isUnity && deferred && introHeld && !hasPlaceholders) beginUnityExit();
    },
    progress(loaded: boolean, value?: number) {
      if (closed) return;
      let ratio: number | undefined;
      if (loaded) {
        progress.value = 1;
        ratio = 1;
      } else if (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 1) {
        ratio = Math.min(0.99, value);
        progress.value = ratio;
      } else {
        progress.removeAttribute('value');
      }
      const hidden = !settings.showProgress;
      progress.hidden = hidden;
      percent.hidden = hidden;
      barTrack.hidden = hidden;
      if (ratio !== undefined) {
        maxRatio = Math.max(maxRatio, ratio);
        const pct = Math.round(maxRatio * 100);
        percent.textContent = `${pct}%`;
        barTrack.setAttribute('aria-valuenow', String(pct));
        barTrack.dataset.indeterminate = 'false';
        if (barFill.style) barFill.style.width = `${pct}%`;
      } else {
        const pct = Math.round(maxRatio * 100);
        percent.textContent = `${pct}%`;
        barTrack.setAttribute('aria-valuenow', String(pct));
        barTrack.dataset.indeterminate = 'true';
        if (barFill.style) barFill.style.width = `${pct}%`;
      }
    },
    setReady(ready: boolean) {
      if (closed) return;
      if (ready) {
        projectLoaded = true;
        node.dataset.projectReady = 'true';
        footer.dataset.complete = 'true';
        if (isUnity && !hasPlaceholders) node.dataset.unityPhase = 'out';
        if (timer) {clearInterval(timer); timer = undefined;}
        if (coverTimer) {clearInterval(coverTimer); coverTimer = undefined;}
      } else {
        delete node.dataset.projectReady;
        delete footer.dataset.complete;
      }
    },
    dispose() {
      if (closed) return;
      closed = true;
      clearInterval(timer);
      clearInterval(coverTimer);
      clearTimeout(introTimer);
      clearTimeout(exitTimer);
      clearTimeout(orbiterTimer);
      background.replaceChildren();
      node.remove();
    }
  };
}
