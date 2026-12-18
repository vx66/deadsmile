const DesignPanel = {
  template: '#design-template',
  components: { FeaturedCard },
  props: { pinned: Array },
  setup() {
    const { ref, computed, onMounted, onUnmounted } = Vue;
    const config = ref(null);
    const form = ref({});
    const busy = ref(false);
    const message = ref('');
    const files = ref({});
    const previews = ref({});
    const tab = ref('Cabecera');
    const previewIndex = ref(0);
    const sample = {
      title: 'Anatomía de una señal', category_name: 'Research', image: null,
      excerpt: 'Así aparecerá tu resumen en la portada. Si el artículo tiene una imagen de portada, también podrás mostrarla aquí.'
    };
    const colorGroups = {
      'Portada y listados': ['title', 'subtitle', 'excerpt', 'tag', 'date', 'status'],
      'Navegación y botones': ['menu', 'active', 'terminal', 'footer', 'buttons', 'action'],
      'Lectura y enlaces': ['text', 'link', 'hover', 'h1', 'h2', 'h3'],
      'Formato y código': ['strong', 'emphasis', 'quote', 'deleted', 'code', 'block']
    };
    const featureColors = { accent: 'Etiqueta y borde', background: 'Fondo', title: 'Título', summary: 'Resumen y fecha' };
    const dirty = computed(() => !!config.value && (Object.keys(files.value).length > 0 ||
      JSON.stringify(form.value) !== JSON.stringify(config.value.settings)));

    const source = key => previews.value[key] || (form.value[key] ? '/uploads/' + form.value[key] : '');
    const preview = computed(() => {
      const background = source('background');
      const custom = source('logo');
      return {
        '--header-image': background ? `url("${background}")` : 'none',
        '--header-height': `${form.value.height}px`, '--logo-width': `${form.value.width}px`,
        '--overlay': form.value.overlay, '--overlay-opacity': form.value.opacity / 100,
        '--logo-blend': !custom && background ? 'screen' : 'normal',
        '--logo-filter': custom ? 'none' : null, '--logo-rendering': custom ? 'auto' : null
      };
    });

    function release(key) {
      if (previews.value[key]) URL.revokeObjectURL(previews.value[key]);
      delete previews.value[key];
      delete files.value[key];
    }
    function clearImage(key) {
      release(key);
      form.value[key] = null;
      document.getElementById('design-' + key).value = '';
      message.value = '';
    }
    function reset() {
      for (const key of Object.keys(previews.value)) clearImage(key);
      form.value = { ...config.value.settings, feature: { ...config.value.settings.feature } };
      message.value = '';
    }
    function resetColors() {
      for (const key of Object.keys(config.value.palette)) form.value[key] = config.value.defaults[key];
      message.value = '';
    }
    async function choose(key, event) {
      const input = event.target;
      const file = input.files[0];
      if (!file) return;
      const rule = config.value.images[key];
      message.value = '';
      if (file.size > config.value.maxBytes) {
        input.value = '';
        message.value = 'El archivo supera los 25 MB.';
        return;
      }
      busy.value = true;
      const img = new Image();
      const url = URL.createObjectURL(file);
      try {
        img.src = url;
        await img.decode();
        if (!input.isConnected || ![img.naturalWidth, img.naturalHeight].every((n, i) => n >= rule.min[i] && n <= rule.max[i])) {
          throw new Error();
        }
        release(key);
        files.value[key] = file;
        previews.value[key] = url;
      } catch {
        URL.revokeObjectURL(url);
        input.value = '';
        message.value = `${rule.label}: comprueba el formato y las dimensiones de la imagen.`;
      } finally { busy.value = false; }
    }
    async function save() {
      if (busy.value) return;
      busy.value = true;
      message.value = '';
      const body = new FormData();
      body.append('settings', JSON.stringify(form.value));
      for (const [key, file] of Object.entries(files.value)) body.append(key, file);
      try {
        const response = await fetch('/api/design', { method: 'PUT', body });
        const data = await response.json();
        if (!response.ok) {
          message.value = data.error || 'No se pudo guardar.';
          return;
        }
        config.value.settings = data;
        if (document.getElementById('design-logo')) reset();
        message.value = 'Diseño publicado.';
      } catch { message.value = 'No se pudo confirmar el guardado.'; }
      finally { busy.value = false; }
    }
    onMounted(async () => {
      try {
        const response = await fetch('/api/design');
        if (!response.ok) throw new Error();
        config.value = await response.json();
        reset();
      } catch { message.value = 'No se pudo cargar el diseño. Comprueba la sesión.'; }
    });
    onUnmounted(() => Object.keys(previews.value).forEach(release));
    return { config, form, message, busy, preview, source, choose, clearImage, reset, resetColors, save,
      tab, sample, colorGroups, featureColors, dirty, previewIndex };
  }
};
