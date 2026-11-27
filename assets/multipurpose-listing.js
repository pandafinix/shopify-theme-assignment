/**
 * Multipurpose Listing Section Slider Component
 * Vanilla JavaScript implementation supporting:
 * - Scoped multi-instance execution (no global pollution)
 * - Smooth previous/next navigation
 * - Dynamic disabled state handling
 * - Touch swipe & keyboard navigation (Left/Right arrows)
 * - Shopify Theme Editor lifecycle event integration
 */

class MultipurposeListingSlider {
  constructor(container) {
    this.container = container;
    this.sectionId = container.dataset.mplSectionId;
    this.track = container.querySelector('.mpl-track');
    this.sectionWrapper = container.closest('.mpl-section-wrapper');

    if (!this.track || !this.sectionWrapper) return;

    this.prevBtn = this.sectionWrapper.querySelector('.mpl-slider-arrow--prev');
    this.nextBtn = this.sectionWrapper.querySelector('.mpl-slider-arrow--next');

    this.isSlider = container.dataset.enableSlider === 'true';
    if (!this.isSlider) return;

    this.onScroll = this.throttle(this.updateNavigationState.bind(this), 50);
    this.onResize = this.debounce(this.updateNavigationState.bind(this), 150);

    this.init();
  }

  init() {
    this.bindEvents();
    this.updateNavigationState();
  }

  bindEvents() {
    if (this.prevBtn) {
      this.prevBtn.addEventListener('click', () => this.scrollByDirection('prev'));
    }

    if (this.nextBtn) {
      this.nextBtn.addEventListener('click', () => this.scrollByDirection('next'));
    }

    this.track.addEventListener('scroll', this.onScroll, { passive: true });
    window.addEventListener('resize', this.onResize, { passive: true });

    // Keyboard accessibility inside track
    this.track.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        this.scrollByDirection('next');
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        this.scrollByDirection('prev');
      }
    });
  }

  /**
   * Calculates the scroll distance based on card width + gap
   */
  getScrollStep() {
    const firstCard = this.track.querySelector('.mpl-card');
    if (!firstCard) return this.track.clientWidth * 0.75;

    const cardWidth = firstCard.getBoundingClientRect().width;
    const computedStyle = window.getComputedStyle(this.track);
    const gap = parseFloat(computedStyle.gap || computedStyle.columnGap || 16);

    return cardWidth + gap;
  }

  scrollByDirection(direction) {
    const step = this.getScrollStep();
    const currentScroll = this.track.scrollLeft;
    const targetScroll = direction === 'next' ? currentScroll + step : currentScroll - step;

    this.track.scrollTo({
      left: targetScroll,
      behavior: 'smooth'
    });
  }

  /**
   * Updates disabled attributes and aria states on arrows
   */
  updateNavigationState() {
    if (!this.track) return;

    const scrollLeft = this.track.scrollLeft;
    const maxScroll = Math.max(0, this.track.scrollWidth - this.track.clientWidth);

    // Tolerance of 4px for rounding errors across varying devicePixelRatio
    const isAtStart = scrollLeft <= 4;
    const isAtEnd = scrollLeft >= maxScroll - 4;

    if (this.prevBtn) {
      this.prevBtn.disabled = isAtStart;
      this.prevBtn.setAttribute('aria-disabled', isAtStart ? 'true' : 'false');
    }

    if (this.nextBtn) {
      this.nextBtn.disabled = isAtEnd;
      this.nextBtn.setAttribute('aria-disabled', isAtEnd ? 'true' : 'false');
    }
  }

  destroy() {
    this.track.removeEventListener('scroll', this.onScroll);
    window.removeEventListener('resize', this.onResize);
  }

  throttle(fn, delay) {
    let lastTime = 0;
    return (...args) => {
      const now = Date.now();
      if (now - lastTime >= delay) {
        lastTime = now;
        fn.apply(this, args);
      }
    };
  }

  debounce(fn, delay) {
    let timeoutId;
    return (...args) => {
      clearTimeout(timeoutId);
      timeoutId = setTimeout(() => fn.apply(this, args), delay);
    };
  }
}

// Scoped instance manager to prevent duplicates
const mplInstances = new Map();

function initAllSliders() {
  document.querySelectorAll('.mpl-track-container--slider').forEach((container) => {
    if (!mplInstances.has(container)) {
      const instance = new MultipurposeListingSlider(container);
      mplInstances.set(container, instance);
    }
  });
}

// Auto-initialize on DOM ready
if (document.readyState === 'loading') {
  document.addEventListener('DOMContentLoaded', initAllSliders);
} else {
  initAllSliders();
}

// Shopify Theme Editor Integration
document.addEventListener('shopify:section:load', (e) => {
  const container = e.target.querySelector('.mpl-track-container--slider');
  if (container) {
    if (mplInstances.has(container)) {
      mplInstances.get(container).destroy();
      mplInstances.delete(container);
    }
    mplInstances.set(container, new MultipurposeListingSlider(container));
  }
});

document.addEventListener('shopify:section:unload', (e) => {
  const container = e.target.querySelector('.mpl-track-container--slider');
  if (container && mplInstances.has(container)) {
    mplInstances.get(container).destroy();
    mplInstances.delete(container);
  }
});

document.addEventListener('shopify:section:select', (e) => {
  const container = e.target.querySelector('.mpl-track-container--slider');
  if (container && mplInstances.has(container)) {
    mplInstances.get(container).updateNavigationState();
  }
});
