const { createApp, ref, computed, onMounted, watch } = Vue;

createApp({
  components: { DesignPanel },
  setup() {
    const authenticated = ref(false);
    const loginUser = ref('');
    const loginPass = ref('');
    const loginError = ref('');
    
    const currentView = ref('articles');
    const articles = ref([]);
    const pinnedArticles = computed(() => articles.value.filter(article => article.pinned));
    const focusMode = ref(false);
    const wordCount = computed(() => articleForm.value.content?.match(/\S+/g)?.length || 0);
    const pinBusy = ref(false);
    function positionNotice(article, position) {
      const other = pinnedArticles.value.find(item => item.pinPosition === position && item.id !== article?.id);
      if (!other) return '';
      return article?.pinPosition
        ? `«${other.title}» pasará al puesto ${article.pinPosition}.`
        : `«${other.title}» dejará de estar fijado y volverá a su lugar por fecha.`;
    }
    const changePosition = async (article, event) => {
      const position = Number(event.target.value);
      event.target.value = String(article.pinPosition);
      if (pinBusy.value) return;
      const notice = positionNotice(article, position);
      if (notice && !confirm(`${notice} ¿Continuar?`)) return;
      pinBusy.value = true;
      try {
        const response = await fetch(`/api/articles/${article.id}/pin`, {
          method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ pinPosition: position })
        });
        if (!response.ok) throw new Error();
        await fetchArticles();
      } catch { alert('No se pudo confirmar el cambio. Actualiza la lista.'); }
      finally { pinBusy.value = false; }
    };
    const categories = ref([]);
    
    const showArticleModal = ref(false);
    const showCategoryModal = ref(false);
    const editingArticle = ref(null);
    const editingCategory = ref(null);
    const editorTab = ref('write');
    
    const articleForm = ref({
      title: '',
      subtitle: '',
      excerpt: '',
      content: '',
      category_id: '',
      image: null,
      date: new Date().toISOString().split('T')[0]
    });

    const media = ref([]);
    const uploadMessage = ref('');
    const mediaView = ref(false);
    
    const categoryForm = ref({
      name: '',
      visible: true
    });

    const aboutForm = ref({
      content: ''
    });
    const aboutTab = ref('write');

    // Markdown renderer
    const renderedContent = computed(() => {
      if (articleForm.value.content) {
        return renderSafeMarkdown(articleForm.value.content);
      }
      return '<p class="preview-empty">Nothing to preview</p>';
    });

    const renderedAbout = computed(() => {
      if (aboutForm.value.content) {
        return renderSafeMarkdown(aboutForm.value.content);
      }
      return '<p class="preview-empty">Nothing to preview</p>';
    });

    // Check auth status
    const checkAuth = async () => {
      try {
        const response = await fetch('/api/auth');
        const data = await response.json();
        authenticated.value = data.authenticated;
        if (authenticated.value) {
          fetchArticles();
          fetchCategories();
          fetchAbout();
          fetchMedia();
        }
      } catch (e) {
        authenticated.value = false;
      }
    };

    // Login
    const login = async () => {
      loginError.value = '';
      try {
        const response = await fetch('/api/login', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username: loginUser.value, password: loginPass.value })
        });
        const data = await response.json();
        if (data.success) {
          authenticated.value = true;
          loginUser.value = '';
          loginPass.value = '';
          fetchArticles();
          fetchCategories();
          fetchAbout();
          fetchMedia();
        } else {
          loginError.value = data.error || 'Invalid credentials';
        }
      } catch (e) {
        loginError.value = 'Connection error';
      }
    };

    // Logout
    const logout = async () => {
      await fetch('/api/logout', { method: 'POST' });
      authenticated.value = false;
    };

    // Fetch articles
    const fetchArticles = async () => {
      const response = await fetch('/api/articles');
      if (response.status === 401) {
        authenticated.value = false;
        return;
      }
      articles.value = await response.json();
    };

    // Fetch categories
    const fetchCategories = async () => {
      const response = await fetch('/api/categories');
      if (response.status === 401) {
        authenticated.value = false;
        return;
      }
      categories.value = await response.json();
    };

    const links = ref([]);
    const linkForm = ref({ label: '', url: '' });
    const linkBusy = ref(false);
    const linkError = ref('');

    const resetLink = () => {
      linkForm.value = { label: '', url: '' };
      linkError.value = '';
    };
    const editLink = link => {
      linkForm.value = { ...link };
      linkError.value = '';
      document.getElementById('link-label').focus();
    };
    const requestLinks = async (method, id, data) => {
      if (linkBusy.value) return;
      linkBusy.value = true;
      linkError.value = '';
      try {
        const response = await fetch(id ? `/api/links/${id}` : '/api/links', {
          method,
          headers: data ? { 'Content-Type': 'application/json' } : {},
          body: data ? JSON.stringify(data) : undefined
        });
        if (!response.ok) {
          const message = (await response.json()).error;
          linkError.value = message || 'Link request failed.';
          return;
        }
        if (method === 'GET') links.value = await response.json();
        if (method === 'POST') links.value.push(await response.json());
        if (method === 'PUT') links.value = links.value.map(link => link.id === id ? { ...data } : link);
        if (method === 'DELETE') links.value = links.value.filter(link => link.id !== id);
        if (method !== 'GET' && (method !== 'DELETE' || linkForm.value.id === id)) resetLink();
      } catch {
        linkError.value = 'Could not confirm the request. Check your connection.';
      } finally { linkBusy.value = false; }
    };
    const openLinks = () => {
      currentView.value = 'links';
      requestLinks('GET');
    };
    const saveLink = () => requestLinks(linkForm.value.id ? 'PUT' : 'POST', linkForm.value.id, linkForm.value);
    const deleteLink = link => {
      if (confirm(`Delete the button “${link.label}”?`)) requestLinks('DELETE', link.id);
    };

    // Article CRUD
    const saving = ref(false);
    const draftKey = () => 'deadsmile:draft:' + (editingArticle.value?.id || 'new');
    let original = '';
    const dirty = () => showArticleModal.value && (JSON.stringify(articleForm.value) !== original ||
      document.getElementById('article-cover')?.files.length);
    watch(articleForm, form => {
      if (!showArticleModal.value) return;
      try {
        if (JSON.stringify(form) === original) localStorage.removeItem(draftKey());
        else localStorage.setItem(draftKey(), JSON.stringify(form));
      } catch { console.warn('Browser draft storage unavailable'); }
    }, { deep: true });
    window.addEventListener('beforeunload', event => {
      if (dirty()) { event.preventDefault(); event.returnValue = ''; }
    });
    const openArticleModal = (article = null) => {
      focusMode.value = false;
      editorTab.value = 'write';
      editingArticle.value = article;
      mediaView.value = false;
      fetchMedia();
      if (article) {
        articleForm.value = {
          title: article.title,
          pinPosition: article.pinPosition,
          subtitle: article.subtitle,
          excerpt: article.excerpt || '',
          content: article.content,
          category_id: article.category_id || '',
          image: article.image,
          date: article.date || new Date().toISOString().split('T')[0]
        };
      } else {
        articleForm.value = {
          title: '',
          pinPosition: 0,
          subtitle: '',
          excerpt: '',
          content: '',
          category_id: '',
          image: null,
          date: new Date().toISOString().split('T')[0]
        };
      }
      original = JSON.stringify(articleForm.value);
      try {
        const draft = JSON.parse(localStorage.getItem(draftKey()));
        if (draft && confirm('Restore the local draft? Cancel discards it.')) articleForm.value = { ...articleForm.value, ...draft };
      } catch { console.warn('Could not load local draft'); }
      showArticleModal.value = true;
      Vue.nextTick(() => document.getElementById(article ? 'article-content' : 'article-title')?.focus());
    };

    const closeArticleModal = () => {
      try { localStorage.removeItem(draftKey()); } catch { /* storage disabled */ }
      showArticleModal.value = false;
      editingArticle.value = null;
      mediaView.value = false;
    };

    const insertMedia = (markdown) => {
      const ta = document.getElementById('article-content');
      const current = articleForm.value.content || '';
      if (ta && ta.selectionStart !== undefined && ta.selectionStart !== null) {
        const start = ta.selectionStart;
        const end = ta.selectionEnd;
        articleForm.value.content = current.slice(0, start) + markdown + current.slice(end);
        requestAnimationFrame(() => {
          ta.focus();
          const pos = start + markdown.length;
          ta.setSelectionRange(pos, pos);
        });
      } else {
        articleForm.value.content = current + (current ? '\n' : '') + markdown;
      }
      editorTab.value = 'write';
    };

    const cancelArticleModal = () => {
      if (confirm('Are you sure? Unsaved changes will be lost.')) {
        closeArticleModal();
      }
    };

    const saveArticle = async () => {
      if (saving.value) return;
      const notice = positionNotice(editingArticle.value, articleForm.value.pinPosition);
      if (notice && !confirm(`${notice} ¿Guardar los cambios?`)) return;
      const formData = new FormData();
      formData.append('title', articleForm.value.title);
      formData.append('subtitle', articleForm.value.subtitle);
      formData.append('excerpt', articleForm.value.excerpt);
      formData.append('content', articleForm.value.content);
      formData.append('category_id', articleForm.value.category_id);
      formData.append('date', articleForm.value.date);
      if (articleForm.value.pinPosition !== (editingArticle.value?.pinPosition || 0)) {
        formData.append('pinPosition', String(articleForm.value.pinPosition));
      }
      
      if (articleForm.value.image && typeof articleForm.value.image === 'string') {
        formData.append('existing_image', articleForm.value.image);
      }

      const fileInput = document.getElementById('article-cover');
      if (fileInput && fileInput.files[0]) {
        formData.append('image', fileInput.files[0]);
      }

      const url = editingArticle.value 
        ? `/api/articles/${editingArticle.value.id}`
        : '/api/articles';
      
      const method = editingArticle.value ? 'PUT' : 'POST';

      saving.value = true;
      try {
        const response = await fetch(url, { method, body: formData });
        if (response.status === 401) {
          alert('Session expired. Sign in again in another tab, then retry SAVE.');
          return;
        }
        if (!response.ok || !(await response.json()).id) throw new Error();
        closeArticleModal();
      } catch {
        alert('Save not confirmed. Your text is still here. Check the connection and cover format or size.');
        return;
      } finally { saving.value = false; }
      fetchArticles();
      fetchCategories();
    };

    const editArticle = (article) => {
      openArticleModal(article);
    };

    const deleteArticle = async (id) => {
      if (confirm('Delete this article?')) {
        await fetch(`/api/articles/${id}`, { method: 'DELETE' });
        fetchArticles();
        fetchCategories();
      }
    };

    // Category CRUD
    const categoryBusy = ref(false);
    const updateCategories = async (suffix, method, data) => {
      if (categoryBusy.value) return false;
      categoryBusy.value = true;
      try {
        const response = await fetch('/api/categories' + suffix, {
          method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data)
        });
        if (!response.ok) {
          alert((await response.json()).error || 'No se pudo guardar la categoría.');
          return false;
        }
        await fetchCategories();
        return true;
      } catch {
        alert('No se pudo confirmar el cambio. Recarga la página para comprobarlo.');
        return false;
      } finally { categoryBusy.value = false; }
    };

    const moveCategory = (category, position, input) => {
      const current = categories.value.indexOf(category) + 1;
      if (input) input.value = current;
      if (!Number.isInteger(position) || position < 1 || position > categories.value.length) {
        return alert(`Elige una posición entre 1 y ${categories.value.length}.`);
      }
      if (position !== current) return updateCategories(`/${category.id}/position`, 'PUT', { position });
    };

    const openCategoryModal = (category = null) => {
      editingCategory.value = category;
      if (category) {
        categoryForm.value = { name: category.name, visible: !!category.visible };
      } else {
        categoryForm.value = { name: '', visible: true };
      }
      showCategoryModal.value = true;
    };

    const closeCategoryModal = () => {
      showCategoryModal.value = false;
      editingCategory.value = null;
    };

    const saveCategory = async () => {
      const id = editingCategory.value?.id;
      if (await updateCategories(id ? `/${id}` : '', id ? 'PUT' : 'POST', categoryForm.value)) {
        closeCategoryModal();
        if (id) fetchArticles();
      }
    };

    const toggleCategoryVis = async (category) => {
      await updateCategories(`/${category.id}`, 'PUT', { name: category.name, visible: !category.visible });
    };

    const editCategory = (category) => {
      openCategoryModal(category);
    };

    const deleteCategory = async (id) => {
      if (confirm('¿Eliminar esta categoría?')) {
        await updateCategories(`/${id}`, 'DELETE');
      }
    };

    // About CRUD
    const fetchAbout = async () => {
      const response = await fetch('/api/about');
      if (response.status === 401) {
        authenticated.value = false;
        return;
      }
      const data = await response.json();
      aboutForm.value.content = data.content || '';
    };

    const saveAbout = async () => {
      const response = await fetch('/api/about', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ content: aboutForm.value.content })
      });
      if (!response.ok) return alert('About could not be saved.');
      aboutTab.value = 'preview';
    };

    // Media library
    const isImage = (filename) => /\.(jpe?g|png|gif|webp|svg)$/i.test(filename);
    const isVideo = (filename) => /\.(mp4|webm)$/i.test(filename);
    const isAudio = (filename) => /\.(mp3|wav|ogg|m4a)$/i.test(filename);

    const formatSize = (bytes) => {
      if (bytes < 1024) return bytes + ' B';
      if (bytes < 1024 * 1024) return (bytes / 1024).toFixed(1) + ' KB';
      return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
    };

    const fetchMedia = async () => {
      const response = await fetch('/api/uploads');
      if (response.status === 401) {
        authenticated.value = false;
        return;
      }
      media.value = await response.json();
    };

    const uploadMedia = async (event) => {
      const files = Array.from(event.target.files || []);
      if (files.length === 0) return;
      uploadMessage.value = 'Uploading...';
      let uploaded = 0;
      for (const file of files) {
        const formData = new FormData();
        formData.append('image', file);
        const response = await fetch('/api/upload', { method: 'POST', body: formData });
        if (response.ok) uploaded++;
      }
      uploadMessage.value = uploaded > 0
        ? `Uploaded ${uploaded} file${uploaded > 1 ? 's' : ''}.`
        : 'Upload failed.';
      event.target.value = '';
      setTimeout(() => { uploadMessage.value = ''; }, 2500);
      fetchMedia();
    };

    const copyText = async (text) => {
      try {
        await navigator.clipboard.writeText(text);
        return true;
      } catch (e) {
        const ta = document.createElement('textarea');
        ta.value = text;
        document.body.appendChild(ta);
        ta.select();
        const ok = document.execCommand('copy');
        document.body.removeChild(ta);
        return ok;
      }
    };

    const copyMarkdown = async (item) => {
      const ok = await copyText(item.markdown);
      uploadMessage.value = ok ? 'Markdown copied!' : 'Copy failed';
      setTimeout(() => { uploadMessage.value = ''; }, 2000);
    };

    const copyUrl = async (item) => {
      const ok = await copyText(item.url);
      uploadMessage.value = ok ? 'URL copied!' : 'Copy failed';
      setTimeout(() => { uploadMessage.value = ''; }, 2000);
    };

    const deleteMedia = async (item) => {
      if (confirm('Delete this file?')) {
        const response = await fetch('/api/uploads/' + encodeURIComponent(item.filename), { method: 'DELETE' });
        if (!response.ok) return alert(response.status === 409 ? 'File is used by a published page.' : 'Delete failed.');
        fetchMedia();
      }
    };

    // Initialize
    onMounted(() => {
      checkAuth();
    });

    return {
      authenticated,
      loginUser,
      loginPass,
      loginError,
      login,
      logout,
      currentView,
      pinnedArticles, changePosition, positionNotice, pinBusy, focusMode, wordCount,
      links, linkForm, linkBusy, linkError, openLinks, resetLink, editLink, saveLink, deleteLink,
      articles,
      categories,
      showArticleModal,
      showCategoryModal,
      editingArticle,
      editingCategory,
      articleForm,
      categoryForm,
      aboutForm,
      aboutTab,
      media,
      uploadMessage,
      mediaView,
      insertMedia,
      fetchAbout,
      fetchMedia,
      uploadMedia,
      isImage,
      isVideo,
      isAudio,
      formatSize,
      copyMarkdown,
      copyUrl,
      deleteMedia,
      editorTab,
      renderedContent,
      renderedAbout,
      saveAbout,
      fetchAbout,
      openArticleModal,
      closeArticleModal,
      cancelArticleModal,
      saving,
      saveArticle,
      editArticle,
      deleteArticle,
      openCategoryModal,
      closeCategoryModal,
      saveCategory,
      editCategory,
      deleteCategory,
      toggleCategoryVis, categoryBusy, moveCategory
    };
  }
}).mount('#app');
