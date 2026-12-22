import type { SVGProps } from 'react'
import type { Provider } from '../api/inventory'

type IconProps = SVGProps<SVGSVGElement> & {
  title?: string
}

export function KubernetesLogo({ title, ...props }: IconProps) {
  return (
    <svg viewBox="0 0 48 48" role={title ? 'img' : undefined} aria-hidden={!title} {...props}>
      {title && <title>{title}</title>}
      <path fill="#326CE5" d="M24 2.8 42.4 13.4v21.2L24 45.2 5.6 34.6V13.4L24 2.8Z" />
      <g fill="none" stroke="#fff" strokeLinecap="round">
        <circle cx="24" cy="24" r="7.1" strokeWidth="3" />
        <path
          d="M24 9.8v7.1M24 31.1v7.1M38.2 24h-7.1M16.9 24H9.8M34 14l-5 5M19 29l-5 5M34 34l-5-5M19 19l-5-5"
          strokeWidth="2.6"
        />
      </g>
    </svg>
  )
}

function EksLogo(props: IconProps) {
  return (
    <svg viewBox="0 0 40 40" {...props}>
      <image href="/icons/amazon-eks.svg" width="40" height="40" />
    </svg>
  )
}

function AksLogo(props: IconProps) {
  return (
    <svg viewBox="0 0 18 18" {...props}>
      <image href="/icons/azure-aks.svg" width="18" height="18" />
    </svg>
  )
}

function GkeLogo(props: IconProps) {
  return (
    <svg viewBox="0 0 24 24" {...props}>
      <image href="/icons/google-gke.svg" width="24" height="24" />
    </svg>
  )
}

export function ProviderLogo({ provider, ...props }: IconProps & { provider: Provider }) {
  const Icon = {
    aws: EksLogo,
    azure: AksLogo,
    gcp: GkeLogo,
  }[provider]

  return <Icon aria-hidden="true" {...props} />
}
