type PanelBounds = { id: string; top: number; bottom: number };

export function currentSettingsPanel(panels: PanelBounds[], viewportHeight: number, atBottom: boolean, hash: string) {
  const visible = panels.filter(({ top, bottom }) => top < viewportHeight && bottom > 0);
  if (atBottom) {
    const target = visible.find(({ id }) => `#${id}` === hash);
    return (target ?? visible.at(-1))?.id;
  }
  return (visible.find(({ bottom }) => bottom > 20) ?? visible.at(-1))?.id;
}

export function observeSettingsPanels(container: HTMLElement, setCurrent: (id: string) => void) {
  const panels = Array.from(container.querySelectorAll<HTMLElement>("section[id]"));
  const visible = new Set<Element>();
  const update = () => {
    const bounds = panels.filter((panel) => visible.has(panel)).map((panel) => {
      const { top, bottom } = panel.getBoundingClientRect();
      return { id: panel.id, top, bottom };
    });
    const viewport = document.documentElement;
    const atBottom = window.scrollY + viewport.clientHeight >= viewport.scrollHeight - 1;
    const id = currentSettingsPanel(bounds, viewport.clientHeight, atBottom, location.hash);
    if (id) setCurrent(id);
  };
  const observer = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting } of entries) {
      if (isIntersecting) visible.add(target);
      else visible.delete(target);
    }
    update();
  });
  panels.forEach((panel) => observer.observe(panel));
  // The sticky offset and the last scroll position can change without a panel entering or leaving the viewport.
  window.addEventListener("scroll", update, { passive: true });
  window.addEventListener("hashchange", update);
  return () => {
    observer.disconnect();
    window.removeEventListener("scroll", update);
    window.removeEventListener("hashchange", update);
  };
}
