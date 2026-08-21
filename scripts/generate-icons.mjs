// Committed so the icons can be regenerated rather than being two opaque
// binaries nobody can reproduce. Run: node scripts/generate-icons.mjs
import { writeFile } from 'node:fs/promises'
import sharp from 'sharp'

/**
 * The tug-of-war, which is the Arena's whole idea in one mark: two players
 * pulling on one rope, cyan on the left and lime on the right.
 *
 * The colours are the design system's real accents, converted from the oklch
 * values in src/app/globals.css (--arena-cyan, --arena-lime, --arena-empty) so
 * the home-screen icon and the app agree. If those change, regenerate.
 *
 * Everything sits inside the middle ~70% because some Android launchers crop a
 * maskable icon to a circle. Nothing meaningful is near a corner.
 */
const CYAN = '#0aeeee'
const LIME = '#a2f406'
const ROPE = '#2e2e2e'
const BACKGROUND = '#0a0a0a'

const SVG = `<svg xmlns="http://www.w3.org/2000/svg" width="512" height="512" viewBox="0 0 512 512">
  <rect width="512" height="512" fill="${BACKGROUND}"/>
  <rect x="132" y="248" width="248" height="16" rx="8" fill="${ROPE}"/>
  <rect x="132" y="176" width="60" height="160" rx="30" fill="${CYAN}"/>
  <rect x="320" y="176" width="60" height="160" rx="30" fill="${LIME}"/>
  <circle cx="256" cy="256" r="26" fill="${BACKGROUND}" stroke="${ROPE}" stroke-width="14"/>
</svg>`

for (const size of [192, 512]) {
    const png = await sharp(Buffer.from(SVG)).resize(size, size).png().toBuffer()
    await writeFile(new URL(`../public/icon-${size}.png`, import.meta.url), png)
    console.log(`wrote public/icon-${size}.png`)
}
