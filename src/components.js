// Code layers draw with modules: components/… in the project folder, or studio:… built in.
// Modules are loaded before drawing so compose() stays synchronous; a version number busts
// the import cache when component files change on disk.
const modules = new Map()
let version = 0
export const componentURL = (src) =>
  src.startsWith('studio:') ? '/src/components/' + src.slice(7) + '.js' : '/' + src.split('/').map(encodeURIComponent).join('/')
export async function loadComponents(project, reload = false) {
  if (reload) {
    version++
    modules.clear()
  }
  const wanted = new Set(project.scenes.flatMap((s) => s.layers.filter((l) => l.type === 'code').map((l) => l.src)))
  await Promise.all(
    [...wanted]
      .filter((src) => !modules.has(src))
      .map(async (src) => {
        try {
          modules.set(src, { mod: await import(componentURL(src) + '?v=' + version) })
        } catch (e) {
          modules.set(src, { error: '加载失败：' + e.message })
        }
      }),
  )
}
export const component = (src) => modules.get(src)
