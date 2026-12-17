async function showSiteLinks() {
  const response = await fetch('/api/links');
  if (!response.ok) return;
  const links = await response.json();
  if (!links.length) return;
  const nav = document.createElement('nav');
  nav.className = 'site-links';
  nav.setAttribute('aria-label', 'Links');
  for (const { label, url } of links) {
    if (!/^https?:\/\//i.test(url)) continue;
    const button = document.createElement('a');
    button.textContent = label;
    button.href = url;
    button.target = '_blank';
    button.rel = 'noopener noreferrer';
    nav.append(button);
  }
  document.querySelector('.screen').prepend(nav);
}

showSiteLinks().catch(() => console.warn('Could not load site links.'));
