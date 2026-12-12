import { uid, type ProjectFont } from './model'
import { t } from './i18n'

export const fontExtension = /\.(ttf|otf|woff2?)$/i
const faces = new WeakMap<ProjectFont, FontFace>()

export function makeFont(file: File): ProjectFont {
  return { id: 'FloeCut-' + uid(), name: file.name.replace(fontExtension, ''), file }
}

export async function prepareFont(font: ProjectFont) {
  if (faces.has(font)) return
  if (!fontExtension.test(font.file.name) || !font.file.size)
    throw new Error(t('请选择 TTF、OTF、WOFF 或 WOFF2 字体', 'Choose a TTF, OTF, WOFF or WOFF2 font.'))
  const face = new FontFace(font.id, await font.file.arrayBuffer())
  faces.set(font, await face.load())
}

// Keep decoded faces available for redo without leaving unused fonts registered.
export function syncFonts(next: ProjectFont[] = [], previous: ProjectFont[] = []) {
  for (const font of previous) {
    const face = faces.get(font)
    if (face && !next.includes(font)) document.fonts.delete(face)
  }
  for (const font of next) {
    const face = faces.get(font)
    if (face && !previous.includes(font)) document.fonts.add(face)
  }
}
