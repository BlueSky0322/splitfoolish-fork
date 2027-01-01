import { type RefObject, useLayoutEffect } from 'react';

/**
 * Keeps an element no taller than the room between its top and the bottom of the window,
 * as the page scrolls or resizes, so a tall one scrolls by itself and its end is always
 * in reach. `margin` is left under it, in pixels.
 */
export function useRoomBelow(ref: RefObject<HTMLElement>, margin: number, active = true) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!active || el == null) return;
    let frame = 0;
    const fit = () => {
      frame = 0;
      const room = window.innerHeight - el.getBoundingClientRect().top - margin;
      el.style.maxHeight = `${Math.max(MIN_PX, Math.round(room))}px`;
    };
    const soon = () => {
      frame ||= requestAnimationFrame(fit);
    };
    fit();
    // Whatever scrolls the page (capture: scrolling doesn't bubble), and what's above
    // the element changing height
    window.addEventListener('scroll', soon, { capture: true, passive: true });
    window.addEventListener('resize', soon);
    const above = new ResizeObserver(soon);
    if (el.parentElement?.parentElement) above.observe(el.parentElement.parentElement);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', soon, { capture: true });
      window.removeEventListener('resize', soon);
      above.disconnect();
      el.style.maxHeight = '';
    };
  }, [ref, margin, active]);
}

/** On a very short window it runs past the bottom, rather than shrinking to a sliver */
const MIN_PX = 240;
