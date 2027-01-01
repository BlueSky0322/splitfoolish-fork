import { type RefObject, useLayoutEffect } from 'react';

/**
 * Keeps an element no taller than the room between its top and the bottom of the window,
 * as the page scrolls or resizes, so a tall one scrolls by itself and its end is always
 * in reach. `data-above` and `data-below` say it holds more that way, for its edge to fade.
 */
export function useRoomBelow(ref: RefObject<HTMLElement>, active = true) {
  useLayoutEffect(() => {
    const el = ref.current;
    if (!active || el == null) return;
    let frame = 0;
    const fit = () => {
      frame = 0;
      const room = window.innerHeight - el.getBoundingClientRect().top;
      el.style.maxHeight = `${Math.max(MIN_PX, Math.round(room))}px`;
      el.toggleAttribute('data-above', el.scrollTop > 1);
      el.toggleAttribute('data-below', el.scrollTop + el.clientHeight < el.scrollHeight - 1);
    };
    const soon = () => {
      frame ||= requestAnimationFrame(fit);
    };
    fit();
    // Whatever scrolls, the page or the element (capture: scrolling doesn't bubble), and
    // what's above the element, or in it, changing height
    window.addEventListener('scroll', soon, { capture: true, passive: true });
    window.addEventListener('resize', soon);
    const sizes = new ResizeObserver(soon);
    if (el.parentElement?.parentElement) sizes.observe(el.parentElement.parentElement);
    for (const part of el.children) sizes.observe(part);
    return () => {
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', soon, { capture: true });
      window.removeEventListener('resize', soon);
      sizes.disconnect();
      el.style.maxHeight = '';
    };
  }, [ref, active]);
}

/** On a very short window it runs past the bottom, rather than shrinking to a sliver */
const MIN_PX = 240;
