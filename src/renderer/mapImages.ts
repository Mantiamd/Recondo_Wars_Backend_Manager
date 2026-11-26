import oscarEight from './assets/maps/rtbf_oscar_eight.jpg'
import tienGiang from './assets/maps/rtbf_tien_giang.jpg'
import uMinhForest from './assets/maps/rtbf_u_minh_forest.jpg'
import novemberSeven from './assets/maps/rtbf_november_seven.jpg'
import coChien from './assets/maps/rtbf_co_chien.jpg'
import thanhThoi from './assets/maps/rtbf_thanh_thoi.jpg'
import anDinh from './assets/maps/rtbf_an_dinh.jpg'
import nhuanPhuTan from './assets/maps/rtbf_nhuan_phu_tan.jpg'
import dinhThuy from './assets/maps/rtbf_dinh_thuy.jpg'
import hamLuong from './assets/maps/rtbf_ham_luong.jpg'
import moCay from './assets/maps/set_mo_cay.jpg'

// Map sheets for the terrains that ship with the app, resized to 4096 px from the originals in art/maps.
//
// A sheet has a paper margin around the terrain. `frame` says where the terrain's edges sit in the image, as
// fractions of its width and height, so map data can be drawn on top and a click can be turned into a position.
// All the sheets were drawn with the same margin: the frame line is 86 px in from each side of the 4096 px image.
// The figures were checked by testing that river points from the map data land on blue pixels.
export interface MapSheet {
  src: string
  frame: { left: number; top: number; right: number; bottom: number }
}

const STANDARD_FRAME = { left: 86 / 4096, top: 86 / 4096, right: 4009.5 / 4096, bottom: 4009.5 / 4096 }

// Keyed by world name in lower case, as Arma compares world names ignoring case.
const SHEETS: Record<string, MapSheet> = {
  rtbf_oscar_eight: { src: oscarEight, frame: STANDARD_FRAME },
  rtbf_tien_giang: { src: tienGiang, frame: STANDARD_FRAME },
  rtbf_u_minh_forest: { src: uMinhForest, frame: STANDARD_FRAME },
  rtbf_november_seven: { src: novemberSeven, frame: STANDARD_FRAME },
  rtbf_co_chien: { src: coChien, frame: STANDARD_FRAME },
  rtbf_thanh_thoi: { src: thanhThoi, frame: STANDARD_FRAME },
  rtbf_an_dinh: { src: anDinh, frame: STANDARD_FRAME },
  rtbf_nhuan_phu_tan: { src: nhuanPhuTan, frame: STANDARD_FRAME },
  rtbf_dinh_thuy: { src: dinhThuy, frame: STANDARD_FRAME },
  rtbf_ham_luong: { src: hamLuong, frame: STANDARD_FRAME }
}

export function mapSheet(worldName: string): MapSheet | undefined {
  return SHEETS[worldName.toLowerCase()]
}

// A map set's stitched sheet (mapSets.ts): every tile's terrain cut from its own sheet at the frame line and laid
// edge to edge, north at the top, with no paper margin, so the frame is the whole image. A smaller copy than the
// single sheets (1365 px a tile), so a phone can hold the whole set at once; a single map shows more detail.
const SET_SHEETS: Record<string, MapSheet> = {
  mo_cay: { src: moCay, frame: { left: 0, top: 0, right: 1, bottom: 1 } }
}

export function setSheet(setId: string): MapSheet | undefined {
  return SET_SHEETS[setId]
}
