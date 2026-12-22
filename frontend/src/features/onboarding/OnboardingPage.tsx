import type { ReactNode } from 'react'
import { ChevronLeftIcon, ChevronRightIcon } from '../../components/icons'
import { Banner } from '../../components/ui/Banner'
import { Button } from '../../components/ui/Button'
import { Field, Select, TextInput } from '../../components/ui/Field'
import { PageHeader } from '../../components/ui/PageHeader'
import { SplitLayout } from '../../components/ui/SplitLayout'
import { StatusMark } from '../../components/ui/StatusMark'
import { Stepper } from '../../components/ui/Stepper'
import { plural } from '../../lib/format'
import {
  clusterInRegion,
  maxNameLength,
  overrideLost,
  wizardSteps,
  type StepId,
} from './onboarding-wizard'
import { ReleasePlan } from './ReleasePlan'
import { ReviewStep } from './ReviewStep'
import { TargetPicker, targetsErrorId } from './TargetPicker'
import { fieldControlIds, useOnboardingWizard, type OnboardingWizard } from './useOnboardingWizard'
import { ValuesEditor } from './ValuesEditor'
import './onboarding.css'

/**
 * Onboarding in four short steps. Each validates before the next opens, the
 * release plan fills in beside the form, and the draft survives a reload for
 * the rest of the tab's session.
 */
export function OnboardingPage() {
  const wizard = useOnboardingWizard()
  const { current, draft, defaultsQuery, formError, headingRef, selectedClusters } = wizard
  const reviewing = current.id === 'review'

  const form = (
    <form
      className="wizard-form"
      aria-labelledby="wizard-step-title"
      noValidate
      onSubmit={wizard.submit}
    >
      <header className="wizard-step-header">
        <h2 id="wizard-step-title" ref={headingRef} tabIndex={-1}>
          {current.title}
        </h2>
        <p>
          {reviewing
            ? `Creates ${draft.name} in ${draft.environment}, ${draft.region}, on ${plural(selectedClusters.length, 'cluster')}.`
            : current.description}
        </p>
      </header>

      {current.id === 'application' && <ApplicationStep wizard={wizard} />}
      {current.id === 'targets' && <TargetsStep wizard={wizard} />}
      {current.id === 'values' && <ValuesStep wizard={wizard} />}
      {reviewing && <ReviewStep wizard={wizard} />}

      <WizardFooter wizard={wizard} />
    </form>
  )

  return (
    <section className="page page--sheet onboarding-page" aria-labelledby="onboarding-heading">
      <PageHeader id="onboarding-heading" title="Onboard an application" />

      {wizard.restored && (
        <Banner
          tone="info"
          title="Draft restored"
          onDismiss={wizard.dismissRestored}
          onRetry={wizard.startOver}
          retryLabel="Start over"
        >
          {overrideLost(draft)
            ? `Picked up the onboarding you started earlier in this tab, except the values override for ${draft.region}. Overrides are not saved, so enter it again.`
            : 'Picked up the onboarding you started earlier in this tab.'}
        </Banner>
      )}
      {defaultsQuery.error && (
        <Banner
          tone="error"
          title="Chart defaults could not be loaded"
          onRetry={() => void defaultsQuery.reload()}
        >
          {defaultsQuery.error.message}
        </Banner>
      )}
      {formError && (
        <Banner tone="error" title="Onboarding cannot continue">
          {formError}
        </Banner>
      )}

      <div className="wizard-progress">
        <Stepper
          steps={wizardSteps.map(({ id, label }) => ({ id, label }))}
          current={current.id}
          onStepSelect={(id) => wizard.goTo(id as StepId)}
        />
      </div>

      {/* The review lists every resource itself, so the plan steps aside. */}
      {reviewing ? (
        form
      ) : (
        <SplitLayout
          main={form}
          side={
            <ReleasePlan
              nodes={wizard.plan}
              resources={wizard.resources}
              clusterCount={selectedClusters.length}
            />
          }
        />
      )}
    </section>
  )
}

function ApplicationStep({ wizard }: { wizard: OnboardingWizard }) {
  const { draft, errors, update, clusters, clustersQuery } = wizard
  const { name, environment, region } = draft
  const nameLimit = maxNameLength(environment, region)
  const available = clusters.filter((cluster) => clusterInRegion(cluster, region)).length

  return (
    <div className="wizard-fields">
      <Field
        id={fieldControlIds.name}
        label="Application name"
        error={errors.name}
        hint={`Lowercase letters, digits and hyphens, up to ${nameLimit} characters.`}
      >
        <TextInput
          className="mono"
          type="text"
          value={name}
          maxLength={nameLimit}
          placeholder="payments-api"
          autoComplete="off"
          spellCheck={false}
          onChange={(event) => update({ name: event.target.value }, ['name'])}
        />
      </Field>
      <Field id={fieldControlIds.environment} label="Environment" error={errors.environment}>
        <Select
          value={environment}
          onChange={(event) => update({ environment: event.target.value }, ['environment', 'name'])}
        >
          {wizard.environments.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </Select>
      </Field>
      <Field
        id={fieldControlIds.region}
        label="Region"
        error={errors.region}
        // Said only once the inventory is in: a count still loading is not 0.
        hint={clustersQuery.data && `${plural(available, 'cluster')} in ${region}`}
      >
        <Select
          value={region}
          onChange={(event) => update({ region: event.target.value }, ['region', 'name'])}
        >
          {wizard.regions.map((item) => (
            <option key={item} value={item}>
              {item}
            </option>
          ))}
        </Select>
      </Field>
    </div>
  )
}

function TargetsStep({ wizard }: { wizard: OnboardingWizard }) {
  const { draft, errors, update, clustersQuery } = wizard
  return (
    <>
      <span id={fieldControlIds.clusters} tabIndex={-1} className="sr-only">
        Target clusters
      </span>
      <TargetPicker
        clusters={wizard.clusters}
        loading={clustersQuery.loading}
        loadError={clustersQuery.error?.message ?? ''}
        onRetry={() => void clustersQuery.reload()}
        region={draft.region}
        selectedIds={draft.clusterIds}
        onSelectionChange={(clusterIds) => update({ clusterIds }, ['clusters'])}
        showAll={draft.showAllClusters}
        onShowAllChange={(showAllClusters) => update({ showAllClusters })}
        error={errors.clusters}
      />
    </>
  )
}

function ValuesStep({ wizard }: { wizard: OnboardingWizard }) {
  const { draft, errors, defaults, defaultsQuery, valuesYaml } = wizard
  const lost = overrideLost(draft)
  const { region } = draft
  return (
    <div className="wizard-values">
      <p className="secrets-note">
        <StatusMark tone="warn" />
        <span>
          Keep passwords, tokens and certificates out of values; reference an existing secret
          instead. Values overrides are not saved in drafts.
        </span>
      </p>
      <ValuesEditor
        id={fieldControlIds.values}
        label={`${region} values override`}
        value={draft.regionValues[region] ?? ''}
        error={errors.values}
        placeholder={`# Keys here override the chart defaults in ${region}\nreplicaCount: 3\n`}
        emptyHint={
          lost
            ? 'Your override was not saved with the draft. Enter it again, or use the chart defaults.'
            : undefined
        }
        onChange={wizard.setOverride}
      />
      {lost && (
        <Button className="use-defaults" onClick={() => wizard.setOverride('')}>
          Use the chart defaults
        </Button>
      )}
      <details className="chart-defaults">
        <summary>
          Chart defaults
          {defaults && (
            <span className="mono subtle">
              {' '}
              {defaults.chartName}@{defaults.chartRevision}
            </span>
          )}
        </summary>
        {valuesYaml ? (
          <pre className="chart-defaults-code" tabIndex={0} aria-label="Chart defaults">
            {valuesYaml}
          </pre>
        ) : (
          <p className="muted">
            {defaultsQuery.loading
              ? 'Loading the chart defaults…'
              : 'The chart defaults could not be loaded.'}
          </p>
        )}
      </details>
    </div>
  )
}

function WizardFooter({ wizard }: { wizard: OnboardingWizard }) {
  const { current, draft, errors, submitting, clustersQuery, valuesYaml } = wizard
  const selected = draft.clusterIds.length

  let action: ReactNode
  if (current.id === 'review') {
    action = (
      <Button
        variant="primary"
        type="submit"
        loading={submitting}
        disabled={clustersQuery.loading || !valuesYaml}
      >
        {submitting ? 'Onboarding…' : `Onboard to ${plural(selected, 'cluster')}`}
      </Button>
    )
  } else {
    action = (
      <Button
        variant="primary"
        type="submit"
        aria-describedby={current.id === 'targets' && errors.clusters ? targetsErrorId : undefined}
      >
        Next
        <ChevronRightIcon aria-hidden="true" />
      </Button>
    )
  }

  return (
    <footer className="wizard-footer">
      {!wizard.isFirstStep && (
        <Button icon={<ChevronLeftIcon />} onClick={wizard.back} disabled={submitting}>
          Back
        </Button>
      )}
      <div className="wizard-footer-end">
        {current.id === 'targets' &&
          (errors.clusters ? (
            <p className="field-error target-error" id={targetsErrorId} role="alert">
              <StatusMark tone="err" />
              {errors.clusters}
            </p>
          ) : (
            <span className="muted num">{selected} selected</span>
          ))}
        {action}
      </div>
    </footer>
  )
}
