import type { ApplicationOnboarding } from '../../api/onboarding'
import { FactList } from '../../components/ui/FactList'
import { Section } from '../../components/ui/Section'
import { valuesFileLink } from './application-detail'

/** What the release is made of: the image, the chart, and the values in Git. */
export function ChartValuesPanel({ record }: { record: ApplicationOnboarding }) {
  const valuesFile = valuesFileLink(record)
  return (
    <div className="chart-values">
      <Section title="Release">
        <FactList
          items={[
            { label: 'Image', value: record.image, mono: true, copy: true },
            { label: 'Namespace', value: record.namespace, mono: true, copy: true },
          ]}
        />
      </Section>
      <Section title="Chart">
        <FactList
          items={[
            {
              label: 'Chart',
              value: `${record.chartName} ${record.chartRevision}`.trim(),
              mono: true,
            },
            { label: 'Chart repository', value: record.chartRepoUrl, mono: true, copy: true },
          ]}
        />
      </Section>
      <Section title="Values">
        <FactList
          items={[
            {
              label: 'Values file',
              value: valuesFile && (
                <a
                  href={valuesFile.url}
                  target="_blank"
                  rel="noreferrer"
                  title={`Open ${valuesFile.path} at ${valuesFile.revision}`}
                >
                  {record.valuesRepositoryName}/{valuesFile.path}
                </a>
              ),
            },
            { label: 'Values revision', value: record.valuesRevision, mono: true },
            { label: 'Values commit', value: record.valuesCommitSha, mono: true, copy: true },
            { label: 'Values digest', value: record.valuesDigest, mono: true, copy: true },
          ]}
        />
      </Section>
    </div>
  )
}
