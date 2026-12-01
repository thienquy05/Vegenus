// A theme's scene preset (`themes/<id>/scene.json`, 3D approach §4.4) names colour tokens, never colours. They are read
// where the scene is drawn: custom properties inherit, so an element inside a preview container gets that container's
// theme, not the dashboard's (test 7).
export type SceneTokens = { palette: string[]; fog: { token: string } };
export function sceneColors(el: Element, scene: SceneTokens) {
  const style = getComputedStyle(el);
  const read = (token: string) => style.getPropertyValue(token).trim();
  return { palette: scene.palette.map(read), fog: read(scene.fog.token) };
}
