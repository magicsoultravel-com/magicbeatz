import { resolve } from 'path';
import { defineConfig } from 'vite';

// Single source for the site nav: HTML pages carry `<!-- mbz-nav -->` and
// this plugin injects the markup below, marking the current page active.
// Runs in dev and build, so the pages stay script-free.
const NAV_LINKS = [
  {
    id: 'console', href: './index.html', label: 'Console', title: 'Console - step sequencer',
    icon: '<rect x="1" y="1" width="6" height="6" rx="1.5" fill="currentColor" opacity=".9"/><rect x="9" y="1" width="6" height="6" rx="1.5" fill="currentColor" opacity=".55"/><rect x="1" y="9" width="6" height="6" rx="1.5" fill="currentColor" opacity=".55"/><rect x="9" y="9" width="6" height="6" rx="1.5" fill="currentColor" opacity=".9"/>',
  },
  {
    id: 'mixing', href: './mixing.html', label: 'Mix', title: 'Mixing cheat sheet', aria: 'Mixing cheat sheet',
    icon: '<line x1="3" y1="1" x2="3" y2="15" stroke="currentColor" stroke-width="1.6"/><circle cx="3" cy="6" r="2.2" fill="currentColor"/><line x1="8" y1="1" x2="8" y2="15" stroke="currentColor" stroke-width="1.6"/><circle cx="8" cy="11" r="2.2" fill="currentColor"/><line x1="13" y1="1" x2="13" y2="15" stroke="currentColor" stroke-width="1.6"/><circle cx="13" cy="4" r="2.2" fill="currentColor"/>',
  },
  {
    id: 'theory', href: './theory.html', label: 'Theory', title: 'Music theory cheat sheet', aria: 'Music theory cheat sheet',
    icon: '<path d="M6 12V3l8-2v9" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/><circle cx="3.8" cy="12" r="2.2" fill="currentColor"/><circle cx="11.8" cy="10" r="2.2" fill="currentColor"/>',
  },
];

function navHtml(activeId) {
  const links = NAV_LINKS.map((l) => {
    const cls = l.id === activeId ? 'mbz-nav-link is-active' : 'mbz-nav-link';
    return `<a href="${l.href}" class="${cls}" data-nav="${l.id}" title="${l.title}" aria-label="${l.aria || l.label}"><svg viewBox="0 0 16 16" width="14" height="14" aria-hidden="true">${l.icon}</svg><span>${l.label}</span></a>`;
  }).join('');
  return `<nav class="mbz-nav" aria-label="Site">${links}</nav>`;
}

function mbzNavPlugin() {
  return {
    name: 'mbz-nav',
    transformIndexHtml: {
      order: 'pre',
      handler(html, ctx) {
        const page = ctx.path.split('/').pop();
        const active = page === 'mixing.html' ? 'mixing' : page === 'theory.html' ? 'theory' : 'console';
        return html.replace('<!-- mbz-nav -->', navHtml(active));
      },
    },
  };
}

export default defineConfig({
  plugins: [mbzNavPlugin()],
  // Relative base: `dist/` runs anywhere static (Pages, Netlify, file preview).
  base: './',
  build: {
    target: 'esnext',
    rollupOptions: {
      input: {
        main: resolve(__dirname, 'index.html'),
        mixing: resolve(__dirname, 'mixing.html'),
        theory: resolve(__dirname, 'theory.html'),
      },
    },
  },
});
