import type { ProviderId } from 'common/types/ember'

// Original landscape illustrations used only by the in-memory demo accounts.
type Palette = [string, string, string, string]
const neutral: Palette = ['#213048', '#c7dbec', '#577493', '#172134']
const palettes: Partial<Record<ProviderId, Palette>> = {
  epic: ['#553066', '#ff8554', '#a93263', '#32163d'],
  gog: ['#2c286a', '#c098ff', '#7147aa', '#26214f'],
  steam: ['#12365e', '#4edccc', '#1b7992', '#142443'],
  amazon: ['#c95539', '#ffe98c', '#e88a39', '#622e40'],
  itchio: ['#972549', '#fac1ae', '#cb4450', '#501941'],
  humble: ['#443580', '#ff8791', '#833e77', '#312350'],
  local: neutral
}

export function avatarUrl(provider: ProviderId) {
  const [sky, horizon, ridge, trees] = palettes[provider] ?? neutral
  const illustration = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 80 80">
    <defs>
      <linearGradient id="dusk" x1="0" y1="0" x2="0" y2="1">
        <stop stop-color="${sky}"/><stop offset="0.66" stop-color="${horizon}"/>
      </linearGradient>
    </defs>
    <path fill="url(#dusk)" d="M0 0h80v80H0z"/>
    <g fill="#fff5cf">
      <circle cx="45" cy="35" r="15"/>
      <path d="m24 14 1 4 4 1-4 1-1 4-1-4-4-1 4-1Zm34-7 .6 2.4L61 10l-2.4.6L58 13l-.6-2.4L55 10l2.4-.6Z"/>
      <circle cx="13" cy="29" r="1"/><circle cx="38" cy="11" r="1"/>
    </g>
    <path fill="${ridge}" d="m0 54 20-13 8 4 8-5 14 8 19-9 11 6v35H0Z"/>
    <path fill="${trees}" d="M0 45l11 3 22 12 10-5 7 2 10-5 20-3v31H0z"/>
    <path id="pine" fill="${trees}" d="m59 28 5 12-2-1 5 9-3-1 6 10H48l6-10-3 1 5-9-2 1Z"/>
    <use href="#pine" transform="translate(31 17) scale(.65)"/>
    <use href="#pine" transform="translate(-29 15) scale(.7)"/>
    <use href="#pine" transform="translate(.5 30) scale(.4)"/>
  </svg>`
  return 'data:image/svg+xml,' + encodeURIComponent(illustration)
}
