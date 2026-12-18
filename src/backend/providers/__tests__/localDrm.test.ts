import { localDrm } from '../localDrm'

describe('DRM disclosures for a matched store edition', () => {
  it('keeps the publisher notice from Steam appdetails as plain text', () => {
    expect(
      localDrm({
        source: 'steam',
        drmNotice: '<strong>Denuvo</strong><br />Anti-Tampering'
      })
    ).toEqual({ status: 'reported', notice: 'Denuvo Anti-Tampering' })
  })

  it('bounds publisher text and discards executable markup', () => {
    const name = 'X'.repeat(300)
    expect(
      localDrm({
        source: 'steam',
        drmNotice: '<script>alert(1)</script>' + name
      })
    ).toEqual({ status: 'reported', notice: name.slice(0, 240) })
  })

  it.each([
    undefined,
    '',
    ' \n ',
    '<br>&nbsp;',
    '–',
    'N/A',
    'None',
    'No third-party DRM',
    'No additional DRM required',
    'DRM-free in some regions'
  ])(
    'does not infer DRM-free from an inconclusive Steam notice %p',
    (value) => {
      expect(localDrm({ source: 'steam', drmNotice: value })).toEqual({
        status: 'unknown'
      })
    }
  )

  it('distinguishes an explicit declaration from an absent one', () => {
    expect(localDrm({ source: 'steam', drmNotice: 'DRM-free' })).toEqual({
      status: 'drm-free'
    })
  })

  it('limits GOG’s store policy to the GOG edition of a game', () => {
    expect(localDrm({ source: 'gog' })).toEqual({ status: 'drm-free' })
    expect(localDrm({ source: 'steam' })).toEqual({ status: 'unknown' })
  })
})
