const FeaturedCard = {
  props: { article: Object, appearance: Object, preview: Boolean },
  data() { return { failedImage: null }; },
  computed: {
    theme() { return this.appearance || this.article.feature; },
    showCover() { return this.theme.showImage && this.article.image && this.failedImage !== this.article.image; }
  },
  template: `
    <article class="feature" :style="{
      '--feature-accent': theme.accent, '--feature-title': theme.title,
      '--feature-size': theme.titleSize + 'px', color: theme.summary, backgroundColor: theme.background
    }">
      <div class="feature-layout">
        <img v-if="showCover" :src="'/uploads/' + article.image" alt="" @error="failedImage = article.image">
        <div class="feature-copy">
          <div class="feature-meta">
            <strong>★ {{ theme.label }}</strong>
            <span v-if="article.category_name">[ {{ article.category_name }} ]</span>
            <time>{{ article.date || article.created_at }}</time>
          </div>
          <h2><a :href="preview ? null : '/article/' + article.slug">{{ article.title }}</a></h2>
          <p v-if="theme.showExcerpt && (article.excerpt || article.subtitle)">{{ article.excerpt || article.subtitle }}</p>
          <span class="feature-read">Read more →</span>
        </div>
      </div>
    </article>`
};
