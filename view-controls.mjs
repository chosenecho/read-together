/** Shared view and zoom math for browser and Node consumers. */
export const DOCUMENT_ZOOM = Object.freeze({
  minimum: 0.25,
  maximum: 4,
  step: 0.25,
  presets: Object.freeze([0.25, 0.5, 1, 1.5, 2]),
})

const clampZoom = (value) => Math.min(DOCUMENT_ZOOM.maximum, Math.max(DOCUMENT_ZOOM.minimum, value))

export function resolveView(input) {
  if (input === null || typeof input !== 'object' || Array.isArray(input)) {
    throw new TypeError('视图必须是 {fit} 或 {zoom} 对象')
  }
  const hasFit = Object.prototype.hasOwnProperty.call(input, 'fit')
  const hasZoom = Object.prototype.hasOwnProperty.call(input, 'zoom')
  if (hasFit === hasZoom) throw new TypeError('视图必须且只能包含 fit 或 zoom')
  if (hasFit) {
    if (input.fit !== 'width' && input.fit !== 'page') throw new RangeError('fit 必须是 width 或 page')
    return { fit: input.fit, zoom: 1 }
  }
  if (typeof input.zoom !== 'number' || !Number.isFinite(input.zoom)) throw new TypeError('zoom 必须是有限数字')
  if (input.zoom < DOCUMENT_ZOOM.minimum || input.zoom > DOCUMENT_ZOOM.maximum) {
    throw new RangeError(`zoom 必须在 ${DOCUMENT_ZOOM.minimum} 到 ${DOCUMENT_ZOOM.maximum} 之间`)
  }
  return { fit: 'actual', zoom: input.zoom }
}

export function steppedZoom(current, direction) {
  if (direction !== -1 && direction !== 1) throw new RangeError('direction 必须是 -1 或 1')
  if (typeof current !== 'number' || !Number.isFinite(current)) throw new TypeError('current 必须是有限数字')
  // Step from the displayed percentage. A wheel gesture that reads 100%
  // may have landed at 99.98%, which otherwise consumes the first zoom-in.
  current = Math.round(current * 100) / 100
  const step = direction === -1
    ? Math.ceil(current / DOCUMENT_ZOOM.step) - 1
    : Math.floor(current / DOCUMENT_ZOOM.step) + 1
  return clampZoom(step * DOCUMENT_ZOOM.step)
}

export function wheelZoom(current, deltaY, deltaMode = 0, viewportHeight = 1) {
  if (![current, deltaY, viewportHeight].every(value => typeof value === 'number' && Number.isFinite(value))) {
    throw new TypeError('current、deltaY 和 viewportHeight 必须是有限数字')
  }
  if (deltaMode !== 0 && deltaMode !== 1 && deltaMode !== 2) throw new RangeError('deltaMode 必须是 0、1 或 2')
  if (viewportHeight <= 0) throw new RangeError('viewportHeight 必须大于 0')
  const delta = deltaMode === 1 ? deltaY * 16 : deltaMode === 2 ? deltaY * viewportHeight : deltaY
  return clampZoom(current * Math.exp(-delta / 300))
}

const numberOrZero = value => typeof value === 'number' && Number.isFinite(value) ? value : 0
const rectOf = element => typeof element.getBoundingClientRect === 'function' ? element.getBoundingClientRect() : { left: 0, top: 0 }
const pageOffset = (viewport, page, axis, viewportRect) => {
  const pageRect = rectOf(page)
  const scroll = axis === 'x' ? numberOrZero(viewport.scrollLeft) : numberOrZero(viewport.scrollTop)
  const viewportEdge = axis === 'x' ? viewportRect.left : viewportRect.top
  const pageEdge = axis === 'x' ? pageRect.left : pageRect.top
  return pageEdge - viewportEdge + scroll
}

export function captureZoomAnchor(viewport, page, clientX, clientY) {
  if (!viewport || !page) throw new TypeError('viewport 和 page 是必需的')
  if (![clientX, clientY].every(value => typeof value === 'number' && Number.isFinite(value))) throw new TypeError('指针坐标必须是有限数字')
  const rect = rectOf(viewport)
  const left = clientX - numberOrZero(rect.left)
  const top = clientY - numberOrZero(rect.top)
  const pageLeft = pageOffset(viewport, page, 'x', rect)
  const pageTop = pageOffset(viewport, page, 'y', rect)
  const width = numberOrZero(page.offsetWidth) || numberOrZero(page.clientWidth) || numberOrZero(pageRectWidth(page))
  const height = numberOrZero(page.offsetHeight) || numberOrZero(page.clientHeight) || numberOrZero(pageRectHeight(page))
  return {
    pageX: width > 0 ? (numberOrZero(viewport.scrollLeft) + left - pageLeft) / width : 0,
    pageY: height > 0 ? (numberOrZero(viewport.scrollTop) + top - pageTop) / height : 0,
    left,
    top,
  }
}

const pageRectWidth = page => { const value = rectOf(page).width; return Number.isFinite(value) ? value : 0 }
const pageRectHeight = page => { const value = rectOf(page).height; return Number.isFinite(value) ? value : 0 }

export function restoreZoomAnchor(viewport, page, anchor) {
  if (!viewport || !page || !anchor || !Number.isFinite(anchor.pageX) || !Number.isFinite(anchor.pageY)) throw new TypeError('无效的缩放锚点')
  const viewportRect = rectOf(viewport)
  const width = numberOrZero(page.offsetWidth) || numberOrZero(page.clientWidth) || numberOrZero(pageRectWidth(page))
  const height = numberOrZero(page.offsetHeight) || numberOrZero(page.clientHeight) || numberOrZero(pageRectHeight(page))
  const left = Number.isFinite(anchor.left) ? anchor.left : 0
  const top = Number.isFinite(anchor.top) ? anchor.top : 0
  viewport.scrollLeft = pageOffset(viewport, page, 'x', viewportRect) + anchor.pageX * width - left
  viewport.scrollTop = pageOffset(viewport, page, 'y', viewportRect) + anchor.pageY * height - top
  return viewport
}
