import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { Provider, Verification } from '@domainproof/react'
import { VerifyGate } from './verify-gate'

// The real compiled widget (and its stylesheet) pulls in claim/check hooks
// this suite has no reason to exercise — stub it down to a trigger button
// so tests can drive `onVerified` directly, the same scoping choice
// sitegrade-app.test.tsx makes for the whole gate.
vi.mock('@domainproof/react', () => ({
  DomainVerification: ({
    onVerified,
  }: {
    onVerified?: (verification: Verification) => void
  }) => (
    <button
      type="button"
      onClick={() =>
        onVerified?.({
          domain: 'acme.test',
          mode: 'live',
          status: 'verified',
          projectName: 'Sitegrade demo',
          provider: 'cloudflare',
          records: [],
          check: null,
          updatedAt: '2026-01-01T00:00:00.000Z',
        })
      }
    >
      mock-verify-trigger
    </button>
  ),
}))
vi.mock('@domainproof/react/styles.css', () => ({}))

const HOSTED_URL = 'https://domainproof.dev/verify/ft_1'

/** Stubs the one fetch VerifyGate itself makes — the frontend plane's provider read. */
function mockProviderFetch(provider: Provider) {
  return vi.spyOn(globalThis, 'fetch').mockImplementation((input) => {
    const url = String(input)
    if (url.includes('/frontend/verifications/')) {
      return Promise.resolve(
        new Response(JSON.stringify({ provider }), {
          status: 200,
          headers: { 'content-type': 'application/json' },
        }),
      )
    }
    return Promise.reject(new Error(`Unhandled fetch in test: ${url}`))
  })
}

afterEach(() => {
  vi.restoreAllMocks()
})

describe('VerifyGate switch-domain affordance', () => {
  it('never renders a way to verify a domain other than the one scanned', () => {
    mockProviderFetch('unknown')
    render(
      <VerifyGate
        domain="acme.test"
        hostedUrl={HOSTED_URL}
        frontendToken="ft_1"
        sessionToken="st_1"
        onVerified={() => {}}
      />,
    )

    expect(screen.queryByText(/verify a different domain/i)).toBeNull()
    expect(screen.queryByText(/back to acme\.test/i)).toBeNull()
  })

  it('renders the sessionToken-only fallback with no toggle when no claim was ever bound', () => {
    render(
      <VerifyGate
        domain="acme.test"
        hostedUrl={HOSTED_URL}
        frontendToken={null}
        sessionToken="st_1"
        onVerified={() => {}}
      />,
    )

    expect(screen.getByText(/try domainproof right here/i)).toBeTruthy()
    expect(screen.queryByText(/verify a different domain/i)).toBeNull()
  })
})

describe('VerifyGate Cloudflare hint', () => {
  it('shows the hosted-page hint once the bound claim reads back as Cloudflare', async () => {
    mockProviderFetch('cloudflare')
    render(
      <VerifyGate
        domain="acme.test"
        hostedUrl={HOSTED_URL}
        frontendToken="ft_1"
        sessionToken={null}
        onVerified={() => {}}
      />,
    )

    const hint = await screen.findByText(/hosted page can add the record/i)
    expect(hint).toBeTruthy()
    const link = screen.getByRole('link', { name: /add it there/i })
    expect(link.getAttribute('href')).toBe(HOSTED_URL)
  })

  it('stays hidden for a non-Cloudflare provider', async () => {
    const fetchMock = mockProviderFetch('vercel')
    render(
      <VerifyGate
        domain="acme.test"
        hostedUrl={HOSTED_URL}
        frontendToken="ft_1"
        sessionToken={null}
        onVerified={() => {}}
      />,
    )

    await waitFor(() => expect(fetchMock).toHaveBeenCalled())
    expect(screen.queryByText(/hosted page can add the record/i)).toBeNull()
  })

  it('hides again once the widget reports this claim verified', async () => {
    mockProviderFetch('cloudflare')
    render(
      <VerifyGate
        domain="acme.test"
        hostedUrl={HOSTED_URL}
        frontendToken="ft_1"
        sessionToken={null}
        onVerified={() => {}}
      />,
    )

    await screen.findByText(/hosted page can add the record/i)
    fireEvent.click(screen.getByRole('button', { name: 'mock-verify-trigger' }))

    await waitFor(() =>
      expect(screen.queryByText(/hosted page can add the record/i)).toBeNull(),
    )
  })
})
