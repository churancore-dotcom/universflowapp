/** Shared primary-section matching, including legacy Home aliases. */
export const PRIMARY_PATHS = ['/', '/search', '/library', '/profile'] as const;

export function primaryTabIndex(path: string): number {
  if (path === '/home' || path === '/index') return 0;
  return PRIMARY_PATHS.findIndex(root => root === '/' ? path === '/' : path === root || path.startsWith(`${root}/`));
}

/** Reselecting a section scrolls only its content, never a sheet or player. */
export function scrollPrimaryPageToTop() {
  const behavior = window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth';
  const content = document.getElementById('main-scrollable-area');
  if (content) content.scrollTo({ top: 0, behavior });
  else window.scrollTo({ top: 0, behavior });
}
