function renderSafeMarkdown(content) {
  return DOMPurify.sanitize(marked.parse(content || ''), {
    USE_PROFILES: { html: true },
    FORBID_TAGS: ['style', 'form', 'button', 'textarea', 'select', 'template'],
    FORBID_ATTR: ['style', 'autoplay', 'id', 'name', 'class']
  });
}
