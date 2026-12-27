// The page kept to the part of the screen a person sees: above the phone's keyboard, which on an
// iPhone covers the page rather than making it smaller.

export function fitPage(page: Window = window): void {
  const viewport = page.document.querySelector('meta[name="viewport"]');
  viewport?.setAttribute(
    'content',
    'width=device-width, initial-scale=1, viewport-fit=cover, interactive-widget=resizes-content',
  );
  const seen = page.visualViewport;
  if (seen === null) return;
  const fit = (): void => {
    const style = page.document.documentElement.style;
    // Zoomed in, the person is looking at a part of the page: it stays as large as it was.
    if (Math.abs(seen.scale - 1) > 0.01) return;
    style.setProperty('--page-height', `${String(seen.height)}px`);
    style.setProperty('--page-top', `${String(seen.offsetTop)}px`);
  };
  seen.addEventListener('resize', fit);
  seen.addEventListener('scroll', fit);
  fit();
}
