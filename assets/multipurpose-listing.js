/**
 * Multipurpose Listing Custom Element (<mpl-listing>)
 * - Idempotent registration (safe if loaded multiple times on one page)
 * - Strictly scoped to `this` instance (zero global selectors)
 * - Clean listener teardown via AbortController & ResizeObserver.disconnect()
 * - Keyboard navigation (ArrowLeft, ArrowRight, Home, End)
 * - Dynamic boundary disabled states & Shopify Theme Editor integration
 */
(function () {
  'use strict';

  if (typeof window === 'undefined' || !('customElements' in window)) {
    return;
  }

  class MplListingElement extends HTMLElement {
    constructor() {
      super();
      this.abortController = null;
      this.resizeObserver = null;
      this.rafId = null;
    }

    connectedCallback() {
      this.cleanup();

      this.isSlider = this.dataset.enableSlider === 'true';
      this.track = this.querySelector('.mpl-track');
      this.controls = this.querySelector('.mpl-controls');
      this.prevBtn = this.querySelector('.mpl-arrow--prev');
      this.nextBtn = this.querySelector('.mpl-arrow--next');
      this.liveRegion = this.querySelector('.mpl-live-region');

      if (!this.isSlider || !this.track) {
        return;
      }

      this.abortController = new AbortController();
      const { signal } = this.abortController;

      if (this.prevBtn) {
        this.prevBtn.addEventListener(
          'click',
          () => this.scrollByDirection('prev', true),
          { signal }
        );
      }

      if (this.nextBtn) {
        this.nextBtn.addEventListener(
          'click',
          () => this.scrollByDirection('next', true),
          { signal }
        );
      }

      this.track.addEventListener(
        'scroll',
        () => this.scheduleStateUpdate(),
        { passive: true, signal }
      );

      this.track.addEventListener(
        'keydown',
        (event) => this.handleKeydown(event),
        { signal }
      );

      if (typeof ResizeObserver === 'function') {
        this.resizeObserver = new ResizeObserver(() => this.scheduleStateUpdate());
        this.resizeObserver.observe(this.track);
      } else {
        window.addEventListener(
          'resize',
          () => this.scheduleStateUpdate(),
          { passive: true, signal }
        );
      }

      this.updateNavigationState();
    }

    disconnectedCallback() {
      this.cleanup();
    }

    cleanup() {
      if (this.abortController) {
        this.abortController.abort();
        this.abortController = null;
      }
      if (this.resizeObserver) {
        this.resizeObserver.disconnect();
        this.resizeObserver = null;
      }
      if (this.rafId !== null && typeof cancelAnimationFrame === 'function') {
        cancelAnimationFrame(this.rafId);
        this.rafId = null;
      }
    }

    scheduleStateUpdate() {
      if (this.rafId !== null) {
        return;
      }
      const raf = typeof requestAnimationFrame === 'function'
        ? requestAnimationFrame
        : (fn) => setTimeout(fn, 16);

      let completedSynchronously = false;
      this.rafId = raf(() => {
        completedSynchronously = true;
        this.rafId = null;
        this.updateNavigationState();
      });
      if (completedSynchronously) {
        this.rafId = null;
      }
    }

    isRtl() {
      return window.getComputedStyle(this.track).direction === 'rtl';
    }

    prefersReducedMotion() {
      return (
        typeof window.matchMedia === 'function' &&
        window.matchMedia('(prefers-reduced-motion: reduce)').matches
      );
    }

    getScrollStep() {
      const firstItem = this.track.querySelector('.mpl-track__item');
      if (!firstItem) {
        return Math.max(200, this.track.clientWidth * 0.75);
      }
      const itemWidth = firstItem.getBoundingClientRect().width;
      const styles = window.getComputedStyle(this.track);
      const gap = parseFloat(styles.columnGap || styles.gap || '16') || 0;
      const singleStep = itemWidth + gap;

      // Scroll 1 card on mobile/narrow viewports, or 1 card cleanly in general
      return singleStep > 0 ? singleStep : Math.max(200, this.track.clientWidth * 0.75);
    }

    scrollByDirection(direction, announce) {
      const step = this.getScrollStep();
      const rtl = this.isRtl();
      const delta = direction === 'next' ? (rtl ? -step : step) : (rtl ? step : -step);
      const behavior = this.prefersReducedMotion() ? 'auto' : 'smooth';

      if (typeof this.track.scrollBy === 'function') {
        this.track.scrollBy({ left: delta, behavior });
      } else {
        this.track.scrollLeft += delta;
      }

      if (announce) {
        this.announcePosition(direction);
      }

      // Immediately schedule state check in case scroll events are skipped in synthetic environments
      this.scheduleStateUpdate();
    }

    scrollToEdge(edge) {
      const maxScroll = Math.max(0, this.track.scrollWidth - this.track.clientWidth);
      const targetLeft = edge === 'start' ? 0 : (this.isRtl() ? -maxScroll : maxScroll);
      const behavior = this.prefersReducedMotion() ? 'auto' : 'smooth';

      if (typeof this.track.scrollTo === 'function') {
        this.track.scrollTo({ left: targetLeft, behavior });
      } else {
        this.track.scrollLeft = targetLeft;
      }

      this.scheduleStateUpdate();
    }

    handleKeydown(event) {
      if (event.key === 'ArrowRight') {
        event.preventDefault();
        this.scrollByDirection(this.isRtl() ? 'prev' : 'next', true);
      } else if (event.key === 'ArrowLeft') {
        event.preventDefault();
        this.scrollByDirection(this.isRtl() ? 'next' : 'prev', true);
      } else if (event.key === 'Home') {
        event.preventDefault();
        this.scrollToEdge('start');
      } else if (event.key === 'End') {
        event.preventDefault();
        this.scrollToEdge('end');
      }
    }

    updateNavigationState() {
      if (!this.track) return;

      const maxScroll = Math.max(0, this.track.scrollWidth - this.track.clientWidth);
      const current = Math.abs(this.track.scrollLeft);
      const tolerance = 3;

      const hasOverflow = maxScroll > tolerance;
      const isAtStart = !hasOverflow || current <= tolerance;
      const isAtEnd = !hasOverflow || current >= maxScroll - tolerance;

      if (this.controls) {
        this.controls.hidden = !hasOverflow;
      }

      if (this.prevBtn) {
        this.prevBtn.disabled = isAtStart;
        this.prevBtn.setAttribute('aria-disabled', isAtStart ? 'true' : 'false');
      }

      if (this.nextBtn) {
        this.nextBtn.disabled = isAtEnd;
        this.nextBtn.setAttribute('aria-disabled', isAtEnd ? 'true' : 'false');
      }
    }

    announcePosition(direction) {
      if (!this.liveRegion) return;
      const items = this.track.querySelectorAll('.mpl-track__item');
      this.liveRegion.textContent =
        direction === 'next'
          ? `Scrolled forward across ${items.length} items`
          : `Scrolled backward across ${items.length} items`;
    }
  }

  if (!customElements.get('mpl-listing')) {
    customElements.define('mpl-listing', MplListingElement);
  }

  // Shopify Theme Editor lifecycle support
  if (!window.__mplThemeEditorBound) {
    window.__mplThemeEditorBound = true;

    const refreshSection = (root) => {
      if (!root) return;
      const listing = root.querySelector('mpl-listing');
      if (listing && typeof listing.updateNavigationState === 'function') {
        listing.updateNavigationState();
      }
    };

    document.addEventListener('shopify:section:select', (event) => refreshSection(event.target));
    document.addEventListener('shopify:section:reorder', (event) => refreshSection(event.target));
    document.addEventListener('shopify:section:load', (event) => refreshSection(event.target));
  }
})();
