import oscarEight from './assets/maps/rtbf_oscar_eight.jpg'
import tienGiang from './assets/maps/rtbf_tien_giang.jpg'

// Map sheets for the terrains that ship with the app, resized to 4096 px from the originals in art/maps. Keyed by
// world name in lower case, as Arma compares world names ignoring case.
const MAP_IMAGES: Record<string, string> = {
  rtbf_oscar_eight: oscarEight,
  rtbf_tien_giang: tienGiang
}

export function mapImage(worldName: string): string | undefined {
  return MAP_IMAGES[worldName.toLowerCase()]
}
