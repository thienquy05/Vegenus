// A theme's scene preset (`themes/<id>/scene.json`, 3D approach §4.4) names colour tokens, never colours. They are read
// where the scene is drawn: custom properties inherit, so an element inside a preview container gets that container's
// theme, not the dashboard's (test 7).
// A token's value as three.js can use it (T4.3): three.js reads neither alpha nor color-mix(), so the browser's own 2D
// canvas normalises any CSS colour to "#rrggbb" or "rgba(r, g, b, a)"; the alpha becomes the material's opacity.
let canvas: CanvasRenderingContext2D | null = null;
export function paint(css: string): { color: string; opacity: number } {
  canvas ??= document.createElement("canvas").getContext("2d")!;
  canvas.fillStyle = "#000";
  canvas.fillStyle = css;
  const value = String(canvas.fillStyle);
  if (value.startsWith("#")) return { color: value, opacity: 1 };
  const [r, g, b, alpha = 1] = (value.match(/[\d.]+/g) ?? ["0", "0", "0"]).map(Number);
  return { color: `rgb(${r}, ${g}, ${b})`, opacity: alpha };
}

export type SceneTokens = { palette: string[]; fog: { token: string } };
export function sceneColors(el: Element, scene: SceneTokens) {
  const style = getComputedStyle(el);
  const read = (token: string) => style.getPropertyValue(token).trim();
  return { palette: scene.palette.map(read), fog: read(scene.fog.token) };
}
