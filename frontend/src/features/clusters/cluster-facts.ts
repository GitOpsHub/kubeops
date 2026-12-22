import type { Cluster, ClusterDetails } from '../../api/inventory'

type NetworkFact = {
  label: string
  value: string | string[] | boolean | undefined
}

export const accessLabels: Record<Cluster['endpointAccess'], string> = {
  public: 'Public',
  private: 'Private',
  both: 'Public and private',
  unknown: '',
}

function displayed(value: NetworkFact['value']) {
  if (typeof value === 'boolean') return value ? 'Enabled' : 'Disabled'
  return Array.isArray(value) ? value.join(', ') : (value ?? '').trim()
}

function networkFacts(details: ClusterDetails): NetworkFact[] {
  if (details.networking.aws) {
    const network = details.networking.aws
    return [
      { label: 'VPC', value: network.vpcId },
      { label: 'Subnets', value: network.subnetIds },
      { label: 'Cluster security group', value: network.clusterSecurityGroupId },
      { label: 'Additional security groups', value: network.additionalSecurityGroupIds },
      { label: 'Public access CIDRs', value: network.publicAccessCidrs },
      { label: 'IP family', value: network.ipFamily },
      { label: 'Service IPv4 CIDR', value: network.serviceIpv4Cidr },
      { label: 'Service IPv6 CIDR', value: network.serviceIpv6Cidr },
    ]
  }
  if (details.networking.gcp) {
    const network = details.networking.gcp
    return [
      { label: 'Network', value: network.network },
      { label: 'Subnetwork', value: network.subnetwork },
      { label: 'Pod CIDRs', value: network.podCidrs },
      { label: 'Service CIDRs', value: network.serviceCidrs },
      { label: 'Control plane CIDR', value: network.controlPlaneIpv4Cidr },
      { label: 'Private nodes', value: network.privateNodes },
      { label: 'Private endpoint', value: network.privateEndpoint },
      { label: 'Datapath', value: network.datapathProvider },
      { label: 'Network policy', value: network.networkPolicyEnabled },
    ]
  }
  if (details.networking.azure) {
    const network = details.networking.azure
    return [
      { label: 'Node subnets', value: network.subnetIds },
      { label: 'Pod subnets', value: network.podSubnetIds },
      { label: 'Network plugin', value: network.networkPlugin },
      { label: 'Network mode', value: network.networkMode },
      { label: 'Network policy', value: network.networkPolicy },
      { label: 'Network dataplane', value: network.networkDataplane },
      { label: 'Pod CIDRs', value: network.podCidrs },
      { label: 'Service CIDRs', value: network.serviceCidrs },
      { label: 'DNS service IP', value: network.dnsServiceIp },
      { label: 'Outbound type', value: network.outboundType },
      { label: 'Load balancer SKU', value: network.loadBalancerSku },
      { label: 'Private DNS zone', value: network.privateDnsZone },
    ]
  }
  return []
}

/** The networking the provider reported, and how much of it was left out. */
export function reportedNetworking(details: ClusterDetails) {
  const facts = networkFacts(details).map(({ label, value }) => ({
    label,
    value: displayed(value),
    // Identifiers are for pasting elsewhere; Enabled and Disabled are words.
    isId: typeof value !== 'boolean',
  }))
  const reported = facts.filter((fact) => fact.value !== '')
  return { reported, missing: facts.length - reported.length }
}

/** Provider metadata as text, one fact per key. */
export function metadataFacts(metadata: Record<string, unknown> | null | undefined) {
  return Object.entries(metadata ?? {}).map(([label, value]) => ({
    label,
    value:
      value === null || value === undefined
        ? ''
        : typeof value === 'object'
          ? JSON.stringify(value)
          : String(value),
  }))
}
