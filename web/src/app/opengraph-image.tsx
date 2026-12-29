import { ImageResponse } from 'next/og'

import { BrandSymbol } from '@/components/brand-mark'
import { SITE_URL, SOCIAL_IMAGE } from '@/lib/site-metadata'

export const alt = SOCIAL_IMAGE.alt
export const size = { width: SOCIAL_IMAGE.width, height: SOCIAL_IMAGE.height }
export const contentType = 'image/png'

const ink = '#111520'
const lime = '#d4ff72'

// Hand-lettered on a 100-unit grid: the OG renderer has no bundled Chinese font.
const strokes = {
  不: 'M6 15H94M58 16Q43 49 5 69M50 34V96M61 43Q79 54 95 70',
  止: 'M4 88H96M23 29V88M51 5V88M51 40H90',
  涨: 'M8 9L22 20M5 34L19 44M9 93L21 61M28 14H46V34H32L30 54H47L45 82Q45 90 38 90H28M62 5V89L78 82M93 12Q83 28 67 35M51 47H96M74 48Q79 76 96 91',
  了: 'M11 15H85L50 46V81Q50 90 41 90H25',
  多: 'M45 5Q31 22 9 30M35 15H79Q56 44 6 52M29 26L43 37M61 40Q48 58 19 68M50 53H89Q68 90 12 92M39 66L55 80',
  少: 'M50 5V62M26 20Q20 42 6 58M71 20Q85 35 94 53M78 52Q57 87 12 91',
  '，': 'M15 72V82L6 97',
  更: 'M5 12H95M13 43H87M13 60V27H87V60ZM50 13V53Q50 86 6 92M21 67Q44 89 94 91',
  要: 'M5 12H95M14 45V27H86V45ZM38 13V45M62 13V45M4 60H96M47 47L29 72Q58 77 91 93M74 61Q60 90 9 92',
  知: 'M22 5Q17 25 7 37M18 20H50M4 49H52M31 20V43Q31 76 7 92M28 59L50 84M62 91V18H89V91M62 83H89',
  道: 'M9 9L24 25M5 43H21V79L6 92M21 79Q31 90 50 90H96M43 5L51 19M81 5L72 19M30 20H96M62 21L57 34M40 75V34H86V75ZM40 48H86M40 61H86',
  为: 'M17 8L31 25M6 36H87L84 79Q83 90 73 90H57M51 5Q48 68 7 92M51 52L68 70',
  什: 'M35 5Q25 32 5 51M23 30V96M36 42H96M65 5V96',
  么: 'M49 6Q37 30 9 49M73 28Q51 62 17 86L83 81M66 59L91 94',
  '。': 'M30 81A12 12 0 1 1 6 81A12 12 0 1 1 30 81Z',
}

function Lettering({ text, height }: { text: string; height: number }) {
  const letters = Array.from(text)
  const width = letters.length * 100
  return (
    <svg width={width * height / 100} height={height} viewBox={`0 0 ${width} 100`} fill="none" stroke={ink} strokeWidth="11" strokeLinejoin="round">
      {letters.map((letter, index) => (
        <path key={index} transform={`translate(${index * 100} 0)`} d={strokes[letter as keyof typeof strokes]} />
      ))}
    </svg>
  )
}

function CrossingLines() {
  return (
    <svg width="370" height="320" viewBox="0 0 370 320" fill="none" stroke={ink} strokeWidth="2.2" strokeLinecap="round">
      {Array.from({ length: 13 }, (_, i) => {
        const spread = (i - 6) * 4
        return (
          <path key={i} d={`
            M3 ${42 + spread} C185 ${42 + spread} 185 ${278 - spread} 367 ${278 - spread}
            M3 ${160 + spread} C185 ${160 + spread} 185 ${160 - spread} 367 ${160 - spread}
            M3 ${278 + spread} C185 ${278 + spread} 185 ${42 - spread} 367 ${42 - spread}
          `} />
        )
      })}
    </svg>
  )
}

export default function OpenGraphImage() {
  return new ImageResponse(
    <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', justifyContent: 'space-between', background: lime, color: ink, padding: '52px 64px' }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 16 }}>
        <BrandSymbol size={60} inverse />
        <Lettering text="涨了多少" height={40} />
        <span style={{ marginLeft: 'auto', fontSize: 38, fontWeight: 700, letterSpacing: -1 }}>FundLive</span>
      </div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 24 }}>
          <Lettering text="不止涨了多少，" height={84} />
          <Lettering text="更要知道为什么。" height={84} />
        </div>
        <CrossingLines />
      </div>
      <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: `2px solid ${ink}`, paddingTop: 22, fontSize: 26 }}>
        <span>Fund estimates · Disclosures · Research</span>
        <span>{new URL(SITE_URL).host}</span>
      </div>
    </div>,
    size,
  )
}
