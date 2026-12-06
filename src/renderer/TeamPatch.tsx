import { useEffect, useState } from 'react'
import { PATCH_LIMIT, PATCH_SIZE, PICTURE_HEIGHT, PICTURE_LIMIT, PICTURE_WIDTH } from '../shared/roster'

// A team's patch (docs/ROSTER_PROPOSAL.md): shown beside the team's name. The picture is the roster's, sent by the
// main process as a small PNG data URL.
export function TeamPatch({ src, size = 22, name }: { src: string | undefined; size?: number; name?: string }) {
  if (!src) return null
  return <img className="team-patch" src={src} alt={name ? `${name} patch` : ''} width={size} height={size} />
}

// A campaign's team patches, by the campaign's team id; looked up again when the campaign or `again` changes.
export function usePatches(campaignId: string | undefined, again?: unknown): Record<number, string> {
  const [patches, setPatches] = useState<Record<number, string>>({})
  useEffect(() => {
    if (!campaignId) return setPatches({})
    void window.rwbm.teamPatches(campaignId).then(setPatches)
  }, [campaignId, again])
  return patches
}

// Turns an uploaded picture into a patch: fitted within PATCH_SIZE pixels, keeping its shape and transparency, as a
// PNG data URL; smaller again if the result is still too large to keep.
export async function makePatch(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file)
  for (const size of [PATCH_SIZE, 192, 128]) {
    const scale = Math.min(1, size / Math.max(bitmap.width, bitmap.height))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(bitmap.width * scale))
    canvas.height = Math.max(1, Math.round(bitmap.height * scale))
    const context = canvas.getContext('2d')
    if (!context) break
    context.imageSmoothingQuality = 'high'
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height)
    const url = canvas.toDataURL('image/png')
    if (url.length <= PATCH_LIMIT) return url
  }
  throw new Error('That picture is too detailed to keep as a patch. Try a simpler one.')
}

// Turns an uploaded picture into a player's picture (docs/PLAYER_PAGES_PROPOSAL.md): the middle of it cut to a
// portrait shape and shrunk to PICTURE_WIDTH by PICTURE_HEIGHT, as a JPEG data URL; plainer again if still too large.
export async function makePicture(file: File): Promise<string> {
  const bitmap = await createImageBitmap(file)
  const shape = PICTURE_WIDTH / PICTURE_HEIGHT
  const width = Math.min(bitmap.width, bitmap.height * shape)
  const height = width / shape
  const canvas = document.createElement('canvas')
  canvas.width = PICTURE_WIDTH
  canvas.height = PICTURE_HEIGHT
  const context = canvas.getContext('2d')
  if (!context) throw new Error('That picture could not be read.')
  context.imageSmoothingQuality = 'high'
  context.fillStyle = '#ffffff'
  context.fillRect(0, 0, PICTURE_WIDTH, PICTURE_HEIGHT)
  // Faces sit high in most photos: the cut is taken a little above the middle.
  context.drawImage(bitmap, (bitmap.width - width) / 2, Math.max(0, (bitmap.height - height) / 3), width, height, 0, 0, PICTURE_WIDTH, PICTURE_HEIGHT)
  for (const quality of [0.85, 0.7, 0.55, 0.4]) {
    const url = canvas.toDataURL('image/jpeg', quality)
    if (url.length <= PICTURE_LIMIT) return url
  }
  throw new Error('That picture is too detailed to keep. Try a simpler one.')
}
