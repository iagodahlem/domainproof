'use client'

import { useEffect, useState } from 'react'
import { Check as CheckIcon, Copy } from 'lucide-react'
import { DomainVerification } from '@domainproof/react'
import type { Provider, Verification } from '@domainproof/react'
import '@domainproof/react/styles.css'
import { SgButton } from './sg-button'

const GATE_BENEFITS = [
  'See all 9 checks, including email posture and DNS security',
  'Get a verified-owner badge on your report',
  'One DNS record — no code changes to your site',
]

/**
 * Same default/override as `lib/api/frontend.ts`'s `frontendApiBaseUrl` —
 * duplicated rather than imported, since that module lives under
 * `lib/api/*` (fetch-calling code only client components reach through a
 * `lib/query/*` hook) and this is a plain config value, not a fetch.
 */
function frontendApiBaseUrl(): string {
  return process.env.NEXT_PUBLIC_FRONTEND_API_URL ?? 'http://localhost:3001'
}

export interface VerifyGateProps {
  domain: string
  hostedUrl: string | null
  /** `domain`'s own claim, already made server-side — lets the widget render already bound to it, instead of asking to claim it again. `null` until the claim resolves. */
  frontendToken: string | null
  sessionToken: string | null
  onVerified: (verification: Verification) => void
}

export function VerifyGate({
  domain,
  hostedUrl,
  frontendToken,
  sessionToken,
  onVerified,
}: VerifyGateProps) {
  const [copied, setCopied] = useState(false)
  // The claimed domain's DNS provider, read once via the frontend plane's
  // own GET (the same read the hosted page's poll uses) the moment
  // `frontendToken` binds — drives the Cloudflare one-click hint below.
  // Stays `null` until that read resolves, or if it fails or 404s; a
  // missing hint just means no hint, never an error state on its own.
  const [provider, setProvider] = useState<Provider | null>(null)
  // Set by `handleVerified` below the first time *this* widget reports
  // verified — hides the Cloudflare hint without a second poll, since
  // `DomainVerification`'s own `onVerified` already fires on exactly that
  // transition (including immediately, if the claim was already verified
  // when the widget first loaded).
  const [verifiedHere, setVerifiedHere] = useState(false)

  // Reset alongside `frontendToken` itself changing — a fresh scan (a new
  // `domain`) always produces a fresh token before this effect's fetch
  // could resolve for the old one, so keying off `frontendToken` alone
  // covers both a new scan and a reclaim (see status/route.ts).
  useEffect(() => {
    setProvider(null)
    setVerifiedHere(false)
    if (!frontendToken) return
    let cancelled = false
    void (async () => {
      try {
        const response = await fetch(
          `${frontendApiBaseUrl()}/frontend/verifications/${frontendToken}`,
          { headers: { accept: 'application/json' } },
        )
        if (!response.ok || cancelled) return
        const data = (await response.json()) as { provider: Provider }
        if (!cancelled) setProvider(data.provider)
      } catch {
        // The hint is a nice-to-have — a failed lookup just leaves it hidden.
      }
    })()
    return () => {
      cancelled = true
    }
  }, [frontendToken])

  function handleVerified(verification: Verification) {
    setVerifiedHere(true)
    onVerified(verification)
  }

  const showCloudflareHint =
    frontendToken !== null &&
    hostedUrl !== null &&
    provider === 'cloudflare' &&
    !verifiedHere

  async function handleCopy() {
    if (!hostedUrl) return
    try {
      await navigator.clipboard.writeText(hostedUrl)
    } catch {
      return
    }
    setCopied(true)
    setTimeout(() => setCopied(false), 1500)
  }

  return (
    <div className="mt-7 grid grid-cols-1 overflow-hidden rounded-sg-lg border border-sg-line-strong shadow-sg-card">
      <div className="bg-sg-violet-soft p-7">
        <h4 className="mb-3 font-sg-display text-lg leading-snug text-sg-violet-strong italic">
          Own {domain}? Verify to unlock the full report.
        </h4>
        <ul className="mb-5 flex flex-col gap-2.5">
          {GATE_BENEFITS.map((benefit) => (
            <li
              key={benefit}
              className="relative pl-5 font-sg-body text-xs leading-relaxed text-sg-ink"
            >
              <span className="absolute top-1.5 left-0 h-1.5 w-1.5 rounded-full bg-sg-violet" />
              {benefit}
            </li>
          ))}
        </ul>

        <div className="border-t border-sg-violet-line pt-4.5">
          <div className="mb-2.5 font-sg-body text-xs leading-relaxed text-sg-ink-soft">
            Prefer to hand this to whoever manages your DNS?
          </div>
          <div className="flex items-center gap-1.5 rounded-full border border-sg-violet-line bg-sg-paper py-1 pr-1 pl-3.5">
            <span className="min-w-0 flex-1 truncate font-sg-mono text-2xs text-sg-ink-soft">
              {hostedUrl ?? 'Preparing your verification link…'}
            </span>
            <SgButton
              type="button"
              variant="ghost"
              size="sm"
              disabled={!hostedUrl}
              onClick={() => void handleCopy()}
            >
              {copied ? (
                <CheckIcon aria-hidden="true" size={13} />
              ) : (
                <Copy aria-hidden="true" size={13} />
              )}
              {copied ? 'Copied' : 'Copy'}
            </SgButton>
          </div>
        </div>
      </div>

      <div className="relative flex flex-col bg-sg-dp-bg p-7">
        <span className="absolute top-0 right-0 rounded-bl-sg-sm border-b border-l border-white/10 bg-sg-dp-surface px-3 py-1.5 font-sg-mono text-3xs tracking-wide text-sg-dp-text-muted uppercase">
          Embedded &middot; @domainproof/react
        </span>
        {frontendToken ? (
          <>
            <p className="mb-4 font-sg-body text-xs leading-relaxed text-sg-dp-text-muted">
              Live status for the domain we just claimed above — the exact same
              claim, rendered right here by{' '}
              <code className="font-sg-mono">@domainproof/react</code>.
            </p>
            <DomainVerification
              frontendToken={frontendToken}
              baseUrl={frontendApiBaseUrl()}
              theme="dark"
              onVerified={handleVerified}
            />
            {showCloudflareHint ? (
              <p className="mt-4 font-sg-body text-2xs leading-relaxed text-sg-dp-text-muted">
                This domain is on Cloudflare — the hosted page can add the
                record for you with one click.{' '}
                <a
                  href={hostedUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="underline hover:text-white"
                >
                  Add it there
                </a>
              </p>
            ) : null}
          </>
        ) : sessionToken ? (
          <>
            <p className="mb-4 font-sg-body text-xs leading-relaxed text-sg-dp-text-muted">
              Try DomainProof right here. Verifying your own domain over real
              DNS can take a few minutes — to see it complete instantly, use a
              DomainProof sandbox domain (any address ending in{' '}
              <code className="font-sg-mono">.test</code>).
            </p>
            <DomainVerification
              sessionToken={sessionToken}
              baseUrl={frontendApiBaseUrl()}
              theme="dark"
              onVerified={onVerified}
            />
          </>
        ) : (
          <div className="font-sg-body text-xs text-sg-dp-text-muted">
            Preparing the DomainProof verification widget&hellip;
          </div>
        )}
      </div>
    </div>
  )
}
